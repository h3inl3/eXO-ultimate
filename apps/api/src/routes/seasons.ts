import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  error, line, lineSet, season, seasonCreate, seasonRosterEntry, seasonRosterSet, seasonRules, seasonUpdate,
  type Division, type Role, type SeasonRules,
} from '@exo/shared';
import { idParam, json } from '../openapi.ts';
import { db } from '../db/client.ts';
import { gameEvents, games, lines, players, seasonRoster, seasons, teams } from '../db/schema.ts';
import { HttpError, requireRole } from '../auth.ts';

const tags = ['seasons'];
const teamParam = json(z.object({ teamId: z.uuid() }));

/** The season, after checking the caller has at least `min` on its team. */
export async function loadSeason(req: FastifyRequest, id: string, min: Role) {
  const [row] = await db
    .select({ season: seasons, division: teams.division })
    .from(seasons)
    .innerJoin(teams, eq(teams.id, seasons.teamId))
    .where(eq(seasons.id, id));
  if (!row) throw new HttpError(404, 'season not found');
  await requireRole(req, row.season.teamId, min);
  return { ...row.season, division: row.division };
}

function checkSeason(division: Division, s: { startsOn: string; endsOn?: string | null; rules: SeasonRules }) {
  if (s.endsOn && s.endsOn < s.startsOn) throw new HttpError(400, 'the season ends before it starts');
  if (s.rules.halfAt > s.rules.gameTo) throw new HttpError(400, 'half is after the end of the game');
  if (division !== 'mixed' && s.rules.ratioRule.kind !== 'none') {
    throw new HttpError(400, 'gender ratio rules are for mixed teams');
  }
}

export async function requireTeamPlayers(teamId: string, ids: (string | undefined)[]) {
  const wanted = [...new Set(ids.filter((id): id is string => !!id))];
  if (!wanted.length) return;
  const own = await db.select({ id: players.id }).from(players).where(and(eq(players.teamId, teamId), inArray(players.id, wanted)));
  if (own.length !== wanted.length) throw new HttpError(404, 'player not found on this team');
}

const linesOf = (seasonId: string) =>
  db
    .select({ id: lines.id, name: lines.name, kind: lines.kind, playerIds: lines.playerIds })
    .from(lines)
    .where(eq(lines.seasonId, seasonId))
    .orderBy(lines.kind, lines.name);

const rosterOf = (seasonId: string) =>
  db
    .select({ playerId: seasonRoster.playerId, jerseyNumber: seasonRoster.jerseyNumber })
    .from(seasonRoster)
    .where(eq(seasonRoster.seasonId, seasonId));

export async function seasonRoutes(app: FastifyInstance) {
  app.get<{ Params: { teamId: string } }>('/v1/teams/:teamId/seasons', {
    schema: { tags, params: teamParam, response: { 200: json(z.array(season), 'output'), 404: json(error) } },
  }, async (req) => {
    await requireRole(req, req.params.teamId, 'player');
    return db.select().from(seasons).where(eq(seasons.teamId, req.params.teamId)).orderBy(desc(seasons.startsOn));
  });

  app.post<{ Params: { teamId: string } }>('/v1/teams/:teamId/seasons', {
    schema: { tags, params: teamParam, body: json(seasonCreate), response: { 201: json(season, 'output'), 404: json(error) } },
  }, async (req, reply) => {
    const { teamId } = req.params;
    await requireRole(req, teamId, 'coach');
    const body = seasonCreate.parse(req.body);
    const [t] = await db.select({ division: teams.division }).from(teams).where(eq(teams.id, teamId));
    checkSeason(t!.division, body);
    const [s] = await db.insert(seasons).values({ ...body, teamId }).returning();
    return reply.code(201).send(s);
  });

  app.patch<{ Params: { id: string } }>('/v1/seasons/:id', {
    schema: { tags, params: idParam, body: json(seasonUpdate), response: { 200: json(season, 'output'), 404: json(error), 409: json(error) } },
  }, async (req) => {
    const current = await loadSeason(req, req.params.id, 'coach');
    const body = seasonUpdate.parse(req.body);
    if (Object.keys(body).length === 0) throw new HttpError(400, 'nothing to update');
    checkSeason(current.division, { ...current, ...body });
    // Scores and stats are recomputed from events using the season's rules, so they freeze once play is recorded.
    // Compared by value: clients send the whole form back, rules included.
    if (body.rules && !isDeepStrictEqual(body.rules, seasonRules.parse(current.rules))) {
      const [scored] = await db
        .select({ id: gameEvents.id })
        .from(gameEvents)
        .innerJoin(games, eq(games.id, gameEvents.gameId))
        .where(eq(games.seasonId, current.id))
        .limit(1);
      if (scored) throw new HttpError(409, 'rules are locked once a game in the season has been scored');
    }
    const [s] = await db.update(seasons).set(body).where(eq(seasons.id, current.id)).returning();
    return s;
  });

  app.get<{ Params: { id: string } }>('/v1/seasons/:id/roster', {
    schema: { tags, params: idParam, response: { 200: json(z.array(seasonRosterEntry), 'output'), 404: json(error) } },
  }, async (req) => rosterOf((await loadSeason(req, req.params.id, 'player')).id));

  // Replaces the whole season roster.
  app.put<{ Params: { id: string } }>('/v1/seasons/:id/roster', {
    schema: {
      tags, params: idParam, body: json(seasonRosterSet),
      response: { 200: json(z.array(seasonRosterEntry), 'output'), 404: json(error) },
    },
  }, async (req) => {
    const current = await loadSeason(req, req.params.id, 'coach');
    const { players: rows } = seasonRosterSet.parse(req.body);
    await requireTeamPlayers(current.teamId, rows.map((r) => r.playerId));
    await db.transaction(async (tx) => {
      // Locks the season so two saves can't interleave.
      await tx.select({ id: seasons.id }).from(seasons).where(eq(seasons.id, current.id)).for('update');
      await tx.delete(seasonRoster).where(eq(seasonRoster.seasonId, current.id));
      if (rows.length) await tx.insert(seasonRoster).values(rows.map((r) => ({ ...r, seasonId: current.id })));
    });
    return rosterOf(current.id);
  });

  app.get<{ Params: { id: string } }>('/v1/seasons/:id/lines', {
    schema: { tags, params: idParam, response: { 200: json(z.array(line), 'output'), 404: json(error) } },
  }, async (req) => linesOf((await loadSeason(req, req.params.id, 'player')).id));

  // Replaces all of the season's preset lines.
  app.put<{ Params: { id: string } }>('/v1/seasons/:id/lines', {
    schema: { tags, params: idParam, body: json(lineSet), response: { 200: json(z.array(line), 'output'), 404: json(error) } },
  }, async (req) => {
    const current = await loadSeason(req, req.params.id, 'coach');
    const { lines: rows } = lineSet.parse(req.body);
    await requireTeamPlayers(current.teamId, rows.flatMap((r) => r.playerIds));
    await db.transaction(async (tx) => {
      // Locks the season so two saves can't interleave.
      await tx.select({ id: seasons.id }).from(seasons).where(eq(seasons.id, current.id)).for('update');
      await tx.delete(lines).where(eq(lines.seasonId, current.id));
      if (rows.length) await tx.insert(lines).values(rows.map((r) => ({ ...r, seasonId: current.id })));
    });
    return linesOf(current.id);
  });
}
