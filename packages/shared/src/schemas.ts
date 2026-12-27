/** Zod schemas for API payloads, shared by the API (validation) and clients (forms). */
import { z } from 'zod';
import { PLAY_LIMITS } from './plays/diagram.ts';
import { DIVISIONS, EVENT_TYPES, GENDER_MATCHES, POSITIONS, ROLES } from './domain.ts';

export const id = z.uuid();

export const teamCreate = z.object({
  name: z.string().trim().min(1).max(80),
  division: z.enum(DIVISIONS),
});
export type TeamCreate = z.infer<typeof teamCreate>;

export const teamUpdate = teamCreate.partial();

export const memberRole = z.enum(ROLES);
/** Adds a user who has already signed in at least once. */
export const memberAdd = z.object({ email: z.email(), role: memberRole });
export const memberUpdate = z.object({ role: memberRole });

// Defaults live on create only: .partial() keeps them, so an update would reset omitted fields.
const playerFields = z.object({
  name: z.string().trim().min(1).max(80),
  number: z.int().min(0).max(99).optional(),
  genderMatch: z.enum(GENDER_MATCHES).nullable(),
  positions: z.array(z.enum(POSITIONS)),
  email: z.email().optional(),
});
export const playerCreate = playerFields.extend({
  genderMatch: playerFields.shape.genderMatch.default(null),
  positions: playerFields.shape.positions.default([]),
});
export const playerUpdate = playerFields.partial().extend({ active: z.boolean().optional() });
export type PlayerCreate = z.infer<typeof playerCreate>;

const ratioRule = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }),
  z.object({ kind: z.literal('abba'), first: z.enum(GENDER_MATCHES) }),
  z.object({ kind: z.literal('offense_choice') }),
]);

export const seasonRules = z.object({
  gameTo: z.int().min(1).max(50).default(15),
  halfAt: z.int().min(1).max(25).default(8),
  softCapMinutes: z.int().positive().optional(),
  hardCapMinutes: z.int().positive().optional(),
  timeoutsPerHalf: z.int().min(0).max(5).default(2),
  playersOnField: z.int().min(4).max(7).default(7),
  ratioRule: ratioRule.default({ kind: 'none' }),
});

const seasonName = z.string().trim().min(1).max(80);

export const seasonCreate = z.object({
  name: seasonName,
  startsOn: z.iso.date(),
  endsOn: z.iso.date().optional(),
  rules: seasonRules.default(seasonRules.parse({})),
});
// Not seasonCreate.partial(): that keeps the defaults, so omitting `rules` would reset them.
/** `rules`, when sent, replaces the whole object. */
export const seasonUpdate = z.object({
  name: seasonName.optional(),
  startsOn: z.iso.date().optional(),
  endsOn: z.iso.date().nullable().optional(),
  rules: seasonRules.optional(),
});

export const seasonRosterSet = z.object({
  players: z
    .array(z.object({ playerId: id, jerseyNumber: z.int().min(0).max(99).nullable().default(null) }))
    .max(100)
    .refine((rows) => new Set(rows.map((r) => r.playerId)).size === rows.length, 'a player is listed twice'),
});

export const gameCreate = z.object({
  opponent: z.string().trim().min(1).max(80),
  startsAt: z.iso.datetime({ offset: true }),
  location: z.string().max(200).optional(),
});
export type GameCreate = z.infer<typeof gameCreate>;
/** `live` and `final` are set only by scoring, never by an edit. */
export const gameUpdate = gameCreate.partial().extend({
  location: z.string().max(200).nullable().optional(),
  status: z.enum(['scheduled', 'cancelled']).optional(),
});
export const gameImport = z.object({ games: z.array(gameCreate).min(1).max(200) });

export const gameEvent = z.object({
  id,
  gameId: id,
  seq: z.int().nonnegative(),
  type: z.enum(EVENT_TYPES),
  actor: id.optional(),
  receiver: id.optional(),
  data: z
    .object({
      startOn: z.enum(['O', 'D']).optional(),
      line: z.array(id).optional(),
      pullResult: z.enum(['in', 'out', 'brick']).optional(),
      team: z.enum(['us', 'them']).optional(),
    })
    .optional(),
  clientTs: z.iso.datetime({ offset: true }),
  deviceId: z.string().min(1).max(100),
});

/** `removed` are ids undone since the last upload; send both together. */
export const eventBatch = z.object({ events: z.array(gameEvent).max(500), removed: z.array(id).max(500).default([]) });

const lineFields = z.object({
  name: z.string().trim().min(1).max(40),
  kind: z.enum(['O', 'D']),
  playerIds: z.array(id).max(30).refine((ids) => new Set(ids).size === ids.length, 'a player is listed twice'),
});
export const lineSet = z.object({ lines: z.array(lineFields).max(30) });
export const line = lineFields.extend({ id });

const coord = z.number().min(0).max(1);
const tokenId = z.string().min(1).max(20);
// The caps keep the largest legal diagram under the API's 1 MB body limit.
const playFrame = z
  .object({
    tokens: z
      .array(z.object({ id: tokenId, side: z.enum(['O', 'D']), label: z.string().max(4), x: coord, y: coord }))
      .max(PLAY_LIMITS.tokens)
      .refine((ts) => new Set(ts.map((t) => t.id)).size === ts.length, 'two tokens share an id'),
    disc: z.object({ x: coord, y: coord, holder: tokenId.optional() }),
    paths: z
      .array(z.object({ token: tokenId, kind: z.enum(['cut', 'throw', 'mark']), points: z.array(z.tuple([coord, coord])).min(2).max(PLAY_LIMITS.points) }))
      .max(PLAY_LIMITS.paths),
    note: z.string().max(500).optional(),
  })
  .refine(
    ({ tokens, disc, paths }) => {
      const ids = new Set(tokens.map((t) => t.id));
      return (disc.holder === undefined || ids.has(disc.holder)) && paths.every((p) => ids.has(p.token));
    },
    'the disc holder or a path refers to a token that is not in the frame',
  );
export const playDiagram = z.object({
  field: z.object({ orientation: z.enum(['vertical', 'horizontal']), view: z.enum(['full', 'half', 'endzone']) }),
  frames: z.array(playFrame).min(1).max(PLAY_LIMITS.frames),
});

const playFields = z.object({
  name: z.string().trim().min(1).max(80),
  kind: z.enum(['O', 'D', 'pull', 'endzone']),
  tags: z.array(z.string().trim().min(1).max(30)).max(20),
  diagram: playDiagram,
});
export const playCreate = playFields.extend({ tags: playFields.shape.tags.default([]) });
/** `version` is the one the edit started from; the save is refused if the play has changed since. */
export const playUpdate = playFields.partial().extend({ version: z.int().positive() });

// Response shapes. Used for the OpenAPI spec, so generated clients are typed.
export const team = teamCreate.extend({ id, createdAt: z.iso.datetime({ offset: true }) });
export const teamWithRole = teamCreate.extend({ id, role: memberRole });
export const player = z.object({
  id,
  teamId: id,
  userId: id.nullable(),
  name: z.string(),
  number: z.int().nullable(),
  genderMatch: z.enum(GENDER_MATCHES).nullable(),
  positions: z.array(z.enum(POSITIONS)),
  email: z.string().nullable(),
  active: z.boolean(),
  createdAt: z.iso.datetime({ offset: true }),
});
/** `email` is null unless the caller is a coach or owner. */
export const member = z.object({ userId: id, email: z.string().nullable(), name: z.string().nullable(), role: memberRole });
export const me = z.object({ id, email: z.string(), name: z.string().nullable() });
export const invite = z.object({ code: z.string(), expiresAt: z.iso.datetime({ offset: true }) });
export const inviteAccept = z.object({ code: z.string().trim().min(1).max(64) });
export const inviteAccepted = z.object({ teamId: id, playerId: id });
export const season = z.object({
  id,
  teamId: id,
  name: z.string(),
  startsOn: z.iso.date(),
  endsOn: z.iso.date().nullable(),
  rules: seasonRules,
});
export const seasonRosterEntry = z.object({ playerId: id, jerseyNumber: z.int().nullable() });
export const game = z.object({
  id,
  seasonId: id,
  opponent: z.string(),
  startsAt: z.iso.datetime({ offset: true }),
  location: z.string().nullable(),
  status: z.enum(['scheduled', 'live', 'final', 'cancelled']),
  finalUs: z.int().nullable(),
  finalThem: z.int().nullable(),
});
const counts = {
  pointsPlayed: z.int(), oPoints: z.int(), dPoints: z.int(), goals: z.int(), assists: z.int(), hockeyAssists: z.int(),
  throws: z.int(), completions: z.int(), catches: z.int(), drops: z.int(), throwaways: z.int(), stalls: z.int(), ds: z.int(),
  callahans: z.int(), pulls: z.int(), pullsOut: z.int(), plusMinus: z.int(),
};
export const playerLine = z.object({ playerId: id, ...counts });
export const teamLine = z.object({
  holds: z.int(), holdChances: z.int(), breaks: z.int(), breakChances: z.int(), turnovers: z.int(), forcedTurnovers: z.int(),
});
/** `players` is keyed by player id. */
export const gameSummary = z.object({
  game,
  stats: z.object({ final: z.object({ us: z.int(), them: z.int() }), players: z.record(z.string(), playerLine), team: teamLine }),
});
const seasonLine = playerLine.extend({ games: z.int() });
export const seasonStats = z.object({ games: z.int(), players: z.record(z.string(), seasonLine), team: teamLine });
/** One entry per season the player has played in, newest first. */
export const playerStats = z.array(z.object({ seasonId: id, seasonName: z.string(), line: seasonLine }));
/** A play in the playbook list, without its diagram. */
export const playListItem = playFields.omit({ diagram: true }).extend({
  id,
  teamId: id,
  version: z.int(),
  updatedAt: z.iso.datetime({ offset: true }),
});
export const play = playListItem.extend({ diagram: playDiagram });
export const gameImported = z.object({ created: z.int(), skipped: z.int() });
export const error = z.object({ error: z.string() });
export const meta = z.object({ minClientVersion: z.string() });
