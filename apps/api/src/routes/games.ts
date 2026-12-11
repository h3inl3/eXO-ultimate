import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, asc, desc, eq, getTableColumns, inArray } from 'drizzle-orm';
import { z } from 'zod';
import {
  computeGameStats, error, eventBatch, game, gameCreate, gameEvent, gameImport, gameImported, gameSummary, gameUpdate,
  playerStats, replay, seasonStats, sumStats,
  type GameCreate, type GameEvent, type SeasonRules,
} from '@exo/shared';
import { idParam, json } from '../openapi.ts';
import { db } from '../db/client.ts';
import { gameEvents, games, seasons } from '../db/schema.ts';
import { HttpError, requireRole } from '../auth.ts';
import { loadSeason, requireTeamPlayers } from './seasons.ts';
import { loadPlayer } from './players.ts';

async function loadGame(id: string) {
  const [row] = await db
    .select({ game: games, teamId: seasons.teamId, rules: seasons.rules })
    .from(games)
    .innerJoin(seasons, eq(seasons.id, games.seasonId))
    .where(eq(games.id, id));
  if (!row) throw new HttpError(404, 'game not found');
  return row;
}

async function loadEvents(gameId: string, from: Pick<typeof db, 'select'> = db): Promise<GameEvent[]> {
  const rows = await from.select().from(gameEvents).where(eq(gameEvents.gameId, gameId)).orderBy(asc(gameEvents.seq));
  return rows.map(toEvent);
}

function toEvent(r: typeof gameEvents.$inferSelect): GameEvent {
  return {
    id: r.id,
    gameId: r.gameId,
    seq: r.seq,
    type: r.type,
    actor: r.actor ?? undefined,
    receiver: r.receiver ?? undefined,
    data: r.data ?? undefined,
    clientTs: r.clientTs.toISOString(),
    deviceId: r.deviceId,
  };
}

/** Totals over every scored game, unfinished ones included. Computed per request, so corrections show at once. */
async function totals(season: { id: string; rules: SeasonRules }) {
  const rows = await db
    .select(getTableColumns(gameEvents))
    .from(gameEvents)
    .innerJoin(games, eq(games.id, gameEvents.gameId))
    .where(and(eq(games.seasonId, season.id), inArray(games.status, ['live', 'final'])))
    .orderBy(asc(gameEvents.seq));
  const byGame = new Map<string, GameEvent[]>();
  for (const r of rows) {
    if (!byGame.has(r.gameId)) byGame.set(r.gameId, []);
    byGame.get(r.gameId)!.push(toEvent(r));
  }
  return sumStats([...byGame.values()].map((events) => computeGameStats(events, season.rules)));
}

function deviceId(req: FastifyRequest): string {
  const d = req.headers['x-device-id'];
  if (typeof d !== 'string' || !d) throw new HttpError(400, 'x-device-id header required');
  return d;
}

// Everything but the scorekeeper's device id, which only the claim needs.
const { scorekeeperDevice: _, ratioOverride: __, createdAt: ___, ...publicGame } = getTableColumns(games);
const toRow = (seasonId: string, g: GameCreate) => ({ ...g, seasonId, startsAt: new Date(g.startsAt) });

const tags = ['games'];
const deviceHeader = json(z.object({ 'x-device-id': z.string().min(1) }));
// shortcut: the batch `state` body is untyped in the spec; add a schema when a client reads it.
const anyObject = { type: 'object', additionalProperties: true };

export async function gameRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string } }>('/v1/seasons/:id/games', {
    schema: { tags, params: idParam, response: { 200: json(z.array(game), 'output'), 404: json(error) } },
  }, async (req) => {
    const season = await loadSeason(req, req.params.id, 'player');
    return db.select(publicGame).from(games).where(eq(games.seasonId, season.id)).orderBy(asc(games.startsAt));
  });

  app.post<{ Params: { id: string } }>('/v1/seasons/:id/games', {
    schema: { tags, params: idParam, body: json(gameCreate), response: { 201: json(game, 'output'), 404: json(error) } },
  }, async (req, reply) => {
    const season = await loadSeason(req, req.params.id, 'coach');
    const [g] = await db.insert(games).values(toRow(season.id, gameCreate.parse(req.body))).returning(publicGame);
    return reply.code(201).send(g);
  });

  // Games already on the schedule (same opponent and time) are skipped, so re-importing a file is safe.
  app.post<{ Params: { id: string } }>('/v1/seasons/:id/games/import', {
    schema: { tags, params: idParam, body: json(gameImport), response: { 200: json(gameImported, 'output'), 404: json(error) } },
  }, async (req) => {
    const season = await loadSeason(req, req.params.id, 'coach');
    const body = gameImport.parse(req.body);
    const key = (opponent: string, at: Date) => `${at.getTime()} ${opponent.toLowerCase()}`;
    return db.transaction(async (tx) => {
      // Locks the season so a double submit can't import the file twice.
      await tx.select({ id: seasons.id }).from(seasons).where(eq(seasons.id, season.id)).for('update');
      const existing = await tx.select(publicGame).from(games).where(eq(games.seasonId, season.id));
      const seen = new Set(existing.map((g) => key(g.opponent, g.startsAt)));
      const fresh = body.games.map((g) => toRow(season.id, g)).filter((g) => {
        const k = key(g.opponent, g.startsAt);
        return !seen.has(k) && !!seen.add(k);
      });
      if (fresh.length) await tx.insert(games).values(fresh);
      return { created: fresh.length, skipped: body.games.length - fresh.length };
    });
  });

  app.patch<{ Params: { id: string } }>('/v1/games/:id', {
    schema: { tags, params: idParam, body: json(gameUpdate), response: { 200: json(game, 'output'), 404: json(error), 409: json(error) } },
  }, async (req) => {
    const { game: current, teamId } = await loadGame(req.params.id);
    await requireRole(req, teamId, 'coach');
    const { startsAt, ...body } = gameUpdate.parse(req.body);
    const changes = { ...body, ...(startsAt && { startsAt: new Date(startsAt) }) };
    if (Object.keys(changes).length === 0) throw new HttpError(400, 'nothing to update');
    if (changes.status && current.status !== 'scheduled' && current.status !== 'cancelled') {
      throw new HttpError(409, `the game is ${current.status}`);
    }
    const [g] = await db.update(games).set(changes).where(eq(games.id, current.id)).returning(publicGame);
    return g;
  });

  // Only games nobody has scored: deleting would take the events and stats with it.
  app.delete<{ Params: { id: string } }>('/v1/games/:id', {
    schema: { tags, params: idParam, response: { 204: { type: 'null' }, 404: json(error), 409: json(error) } },
  }, async (req, reply) => {
    const { game: current, teamId } = await loadGame(req.params.id);
    await requireRole(req, teamId, 'coach');
    const events = await loadEvents(current.id);
    if (events.length || current.status === 'live' || current.status === 'final') {
      throw new HttpError(409, 'the game has been scored; cancel it instead of deleting');
    }
    await db.delete(games).where(eq(games.id, current.id));
    return reply.code(204).send();
  });

  // Single-scorekeeper claim. `force` lets a coach take over from a lost/dead device.
  app.post<{ Params: { id: string }; Body: { force?: boolean } }>('/v1/games/:id/claim', {
    schema: {
      tags,
      params: idParam,
      headers: deviceHeader,
      body: json(z.object({ force: z.boolean().optional() })),
      response: { 200: json(z.object({ claimed: z.literal(true), deviceId: z.string() })), 409: json(error) },
    },
  }, async (req) => {
    const { game, teamId } = await loadGame(req.params.id);
    const role = await requireRole(req, teamId, 'stat_keeper');
    const device = deviceId(req);
    const takeover = req.body?.force === true && (role === 'coach' || role === 'owner');
    return db.transaction(async (tx) => {
      // Locked, so two devices claiming at once can't both succeed.
      const [current] = await tx.select().from(games).where(eq(games.id, game.id)).for('update');
      if (current!.status === 'cancelled') throw new HttpError(409, 'the game is cancelled');
      if (current!.scorekeeperDevice && current!.scorekeeperDevice !== device && !takeover) {
        throw new HttpError(409, 'game is claimed by another device');
      }
      await tx.update(games).set({ scorekeeperDevice: device, status: current!.status === 'final' ? 'final' : 'live' }).where(eq(games.id, game.id));
      return { claimed: true, deviceId: device };
    });
  });

  // Upload from the scorekeeper device: `removed` undoes events, `events` appends. Re-sending is safe.
  app.post<{ Params: { id: string } }>('/v1/games/:id/events/batch', {
    schema: {
      tags,
      params: idParam,
      headers: deviceHeader,
      body: json(eventBatch),
      response: {
        200: { type: 'object', required: ['accepted', 'duplicate', 'state'], properties: { accepted: { type: 'integer' }, duplicate: { type: 'integer' }, state: anyObject } },
        400: json(error),
        409: json(error),
      },
    },
  }, async (req) => {
    const { game, teamId, rules } = await loadGame(req.params.id);
    await requireRole(req, teamId, 'stat_keeper');
    const device = deviceId(req);
    const { events, removed } = eventBatch.parse(req.body);
    if (events.some((e) => e.gameId !== game.id)) throw new HttpError(400, 'event belongs to another game');
    await requireTeamPlayers(teamId, events.flatMap((e) => [e.actor, e.receiver, ...(e.data?.line ?? [])]));

    return db.transaction(async (tx) => {
      // Locked, so a retry can't interleave with the original, nor a takeover with an upload.
      const [current] = await tx.select().from(games).where(eq(games.id, game.id)).for('update');
      if (current!.scorekeeperDevice !== device) throw new HttpError(409, 'claim the game first');

      const undone = new Set(removed);
      const kept = (await loadEvents(game.id, tx)).filter((e) => !undone.has(e.id));
      const known = new Set(kept.map((e) => e.id));
      const fresh = events.filter((e) => !known.has(e.id));
      const log = [...kept, ...fresh].sort((a, b) => a.seq - b.seq);
      // seq is 0, 1, 2… with no gaps or repeats, so only the tail can be removed or appended.
      if (log.some((e, i) => e.seq !== i)) throw new HttpError(409, 'events are out of step with the server; reload the game');
      // Validate the whole stream so the server never stores an impossible game.
      const state = replay(log, rules as SeasonRules);

      if (removed.length) await tx.delete(gameEvents).where(and(eq(gameEvents.gameId, game.id), inArray(gameEvents.id, removed)));
      if (fresh.length) await tx.insert(gameEvents).values(fresh.map((e) => ({ ...e, clientTs: new Date(e.clientTs) })));
      if (state.phase === 'final') {
        await tx.update(games).set({ status: 'final', finalUs: state.us, finalThem: state.them }).where(eq(games.id, game.id));
      } else if (current!.status === 'final') {
        await tx.update(games).set({ status: 'live', finalUs: null, finalThem: null }).where(eq(games.id, game.id));
      }
      return { accepted: fresh.length, duplicate: events.length - fresh.length, state };
    });
  });

  app.get<{ Params: { id: string } }>('/v1/games/:id/events', {
    schema: { tags, params: idParam, response: { 200: json(z.array(gameEvent), 'output') } },
  }, async (req) => {
    const { teamId } = await loadGame(req.params.id);
    await requireRole(req, teamId, 'player');
    return loadEvents(req.params.id);
  });

  app.get<{ Params: { id: string } }>('/v1/games/:id/summary', {
    schema: { tags, params: idParam, response: { 200: json(gameSummary, 'output'), 404: json(error) } },
  }, async (req) => {
    const { teamId, rules } = await loadGame(req.params.id);
    await requireRole(req, teamId, 'player');
    // publicGame: responses are sent as-is, so the schema above does not strip the scorekeeper's device.
    const [g] = await db.select(publicGame).from(games).where(eq(games.id, req.params.id));
    return { game: g, stats: computeGameStats(await loadEvents(req.params.id), rules as SeasonRules) };
  });

  app.get<{ Params: { id: string } }>('/v1/seasons/:id/stats', {
    schema: { tags: ['stats'], params: idParam, response: { 200: json(seasonStats, 'output'), 404: json(error) } },
  }, async (req) => totals(await loadSeason(req, req.params.id, 'player')));

  app.get<{ Params: { id: string } }>('/v1/players/:id/stats', {
    schema: { tags: ['stats'], params: idParam, response: { 200: json(playerStats, 'output'), 404: json(error) } },
  }, async (req) => {
    const player = await loadPlayer(req.params.id);
    await requireRole(req, player.teamId, 'player');
    const own = await db.select().from(seasons).where(eq(seasons.teamId, player.teamId)).orderBy(desc(seasons.startsOn));
    // shortcut: replays every season of the team; narrow to the player's games if teams collect many seasons.
    const rows = await Promise.all(own.map(async (s) => ({ seasonId: s.id, seasonName: s.name, line: (await totals(s)).players[player.id] })));
    return rows.filter((r) => r.line);
  });
}
