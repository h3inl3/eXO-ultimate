'use server';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type { GameCreate, PlayDiagram, SeasonRules } from '@exo/shared';
import { COOKIE, api, config, logoutUrl } from '../lib/session';

/** What a form shows after submitting. */
export type Result = { error?: string; message?: string; link?: string } | null;

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const opt = (f: FormData, k: string) => str(f, k) || undefined;

async function client() {
  const c = await api();
  if (!c) redirect('/auth/login');
  return c;
}

/** Turns an API response into a form result and refreshes the page's data on success. */
function done(res: { error?: unknown }, message?: string): Result {
  if (res.error) {
    const e = res.error as { error?: string };
    return { error: e.error === 'validation' ? 'Check the fields and try again.' : (e.error ?? 'Something went wrong.') };
  }
  revalidatePath('/', 'layout');
  return message ? { message } : null;
}

/** Form fields shared by add and edit. Blank number/email are left unchanged on edit. */
function playerFields(f: FormData) {
  const number = opt(f, 'number');
  return {
    name: str(f, 'name'),
    number: number === undefined ? undefined : Number(number),
    genderMatch: (opt(f, 'genderMatch') ?? null) as 'MMP' | 'FMP' | null,
    positions: f.getAll('positions').map(String) as Array<'handler' | 'cutter' | 'hybrid'>,
    email: opt(f, 'email'),
  };
}

export async function createTeam(_: Result, f: FormData): Promise<Result> {
  const res = await (await client()).POST('/v1/teams', {
    body: { name: str(f, 'name'), division: str(f, 'division') as 'mixed' | 'women' | 'open' },
  });
  if (res.data) (await cookies()).set(COOKIE.team, res.data.id, { path: '/', sameSite: 'lax' });
  return done(res);
}

export async function switchTeam(f: FormData) {
  (await cookies()).set(COOKIE.team, str(f, 'teamId'), { path: '/', sameSite: 'lax' });
  revalidatePath('/', 'layout');
}

export async function addPlayer(_: Result, f: FormData): Promise<Result> {
  const res = await (await client()).POST('/v1/teams/{teamId}/players', {
    params: { path: { teamId: str(f, 'teamId') } },
    body: playerFields(f),
  });
  return done(res, `Added ${str(f, 'name')}.`);
}

export async function updatePlayer(_: Result, f: FormData): Promise<Result> {
  const res = await (await client()).PATCH('/v1/players/{id}', {
    params: { path: { id: str(f, 'id') } },
    body: { ...playerFields(f), active: f.get('active') === 'on' },
  });
  return done(res, 'Saved.');
}

export async function removePlayer(_: Result, f: FormData): Promise<Result> {
  const res = await (await client()).DELETE('/v1/players/{id}', { params: { path: { id: str(f, 'id') } } });
  // Players with recorded stats are only deactivated, so their stats survive.
  return done(res, res.data?.deleted === 'soft' ? 'They have game stats, so they were deactivated instead.' : 'Deleted.');
}

export async function invitePlayer(_: Result, f: FormData): Promise<Result> {
  const res = await (await client()).POST('/v1/players/{id}/invite', { params: { path: { id: str(f, 'id') } } });
  if (!res.data) return done(res);
  // The code goes in the fragment, which browsers never send to a server, so it stays out of logs.
  const until = new Date(res.data.expiresAt).toLocaleDateString();
  return { link: `${config().app}/join#${res.data.code}`, message: `Send this link. It works once, until ${until}.` };
}

export async function acceptInvite(code: string): Promise<Result> {
  const res = await (await client()).POST('/v1/invites/accept', { body: { code } });
  if (res.data) (await cookies()).set(COOKIE.team, res.data.teamId, { path: '/', sameSite: 'lax' });
  return done(res, "You're on the team.");
}

export async function addMember(_: Result, f: FormData): Promise<Result> {
  const res = await (await client()).POST('/v1/teams/{id}/members', {
    params: { path: { id: str(f, 'teamId') } },
    body: { email: str(f, 'email'), role: str(f, 'role') as 'owner' | 'coach' | 'stat_keeper' | 'player' },
  });
  return done(res, `Added ${str(f, 'email')}.`);
}

export async function setMemberRole(_: Result, f: FormData): Promise<Result> {
  const res = await (await client()).PATCH('/v1/teams/{id}/members/{userId}', {
    params: { path: { id: str(f, 'teamId'), userId: str(f, 'userId') } },
    body: { role: str(f, 'role') as 'owner' | 'coach' | 'stat_keeper' | 'player' },
  });
  return done(res, 'Role updated.');
}

export async function removeMember(_: Result, f: FormData): Promise<Result> {
  const res = await (await client()).DELETE('/v1/teams/{id}/members/{userId}', {
    params: { path: { id: str(f, 'teamId'), userId: str(f, 'userId') } },
  });
  return done(res, 'Removed.');
}

/** The season's rules from the form. The ratio field only exists for mixed teams. */
function rules(f: FormData): SeasonRules {
  const num = (k: string) => (opt(f, k) === undefined ? undefined : Number(str(f, k)));
  const [kind = 'none', first] = str(f, 'ratio').split(':');
  return {
    gameTo: num('gameTo')!,
    halfAt: num('halfAt')!,
    timeoutsPerHalf: num('timeoutsPerHalf')!,
    playersOnField: num('playersOnField')!,
    softCapMinutes: num('softCapMinutes'),
    hardCapMinutes: num('hardCapMinutes'),
    ratioRule: (kind === 'abba' ? { kind, first } : { kind: kind || 'none' }) as SeasonRules['ratioRule'],
  };
}

export async function createSeason(_: Result, f: FormData): Promise<Result> {
  const res = await (await client()).POST('/v1/teams/{teamId}/seasons', {
    params: { path: { teamId: str(f, 'teamId') } },
    body: { name: str(f, 'name'), startsOn: str(f, 'startsOn'), endsOn: opt(f, 'endsOn'), rules: rules(f) },
  });
  if (!res.data) return done(res);
  revalidatePath('/', 'layout');
  redirect(`/games?season=${res.data.id}`);
}

export async function updateSeason(_: Result, f: FormData): Promise<Result> {
  const res = await (await client()).PATCH('/v1/seasons/{id}', {
    params: { path: { id: str(f, 'id') } },
    body: { name: str(f, 'name'), startsOn: str(f, 'startsOn'), endsOn: opt(f, 'endsOn') ?? null, rules: rules(f) },
  });
  return done(res, 'Saved.');
}

export async function setSeasonRoster(_: Result, f: FormData): Promise<Result> {
  const players = f.getAll('playerId').map(String).map((playerId) => {
    const n = opt(f, `jersey:${playerId}`);
    return { playerId, jerseyNumber: n === undefined ? null : Number(n) };
  });
  const res = await (await client()).PUT('/v1/seasons/{id}/roster', {
    params: { path: { id: str(f, 'seasonId') } },
    body: { players },
  });
  return done(res, `Saved ${players.length} ${players.length === 1 ? 'player' : 'players'}.`);
}

export async function addGame(_: Result, f: FormData): Promise<Result> {
  const res = await (await client()).POST('/v1/seasons/{id}/games', {
    params: { path: { id: str(f, 'seasonId') } },
    body: { opponent: str(f, 'opponent'), startsAt: str(f, 'startsAt'), location: opt(f, 'location') },
  });
  return done(res, `Added the game against ${str(f, 'opponent')}.`);
}

export async function updateGame(_: Result, f: FormData): Promise<Result> {
  const res = await (await client()).PATCH('/v1/games/{id}', {
    params: { path: { id: str(f, 'id') } },
    body: { opponent: str(f, 'opponent'), startsAt: str(f, 'startsAt'), location: opt(f, 'location') ?? null },
  });
  return done(res, 'Saved.');
}

export async function setGameStatus(_: Result, f: FormData): Promise<Result> {
  const res = await (await client()).PATCH('/v1/games/{id}', {
    params: { path: { id: str(f, 'id') } },
    body: { status: str(f, 'status') as 'scheduled' | 'cancelled' },
  });
  return done(res);
}

export async function deleteGame(_: Result, f: FormData): Promise<Result> {
  const res = await (await client()).DELETE('/v1/games/{id}', { params: { path: { id: str(f, 'id') } } });
  return done(res);
}

export async function importGames(seasonId: string, games: GameCreate[]): Promise<Result> {
  const res = await (await client()).POST('/v1/seasons/{id}/games/import', {
    params: { path: { id: seasonId } },
    body: { games },
  });
  if (!res.data) return done(res);
  const { created, skipped } = res.data;
  return done(res, `Added ${created} ${created === 1 ? 'game' : 'games'}${skipped ? `, skipped ${skipped} already on the schedule` : ''}.`);
}

type PlayFields = { name: string; kind: 'O' | 'D' | 'pull' | 'endzone'; tags: string[]; diagram: PlayDiagram };
export type SavedPlay = { id: string; version: number } | { error: string; conflict?: boolean };

/** Creates a play, or saves over `existing`. Never redirects: the editor still holds the unsaved work. */
export async function savePlay(teamId: string, play: PlayFields, existing?: { id: string; version: number }): Promise<SavedPlay> {
  const c = await api();
  if (!c) return { error: 'You are signed out. Sign in again in another tab, then save.' };
  const res = existing
    ? await c.PATCH('/v1/plays/{id}', { params: { path: { id: existing.id } }, body: { ...play, version: existing.version } })
    : await c.POST('/v1/teams/{teamId}/plays', { params: { path: { teamId } }, body: play });
  if (!res.data) return { error: done(res)?.error ?? 'Something went wrong.', conflict: [404, 409].includes(res.response.status) };
  revalidatePath('/playbook');
  return { id: res.data.id, version: res.data.version };
}

export async function deletePlay(_: Result, f: FormData): Promise<Result> {
  const res = await (await client()).DELETE('/v1/plays/{id}', { params: { path: { id: str(f, 'id') } } });
  if (res.error) return done(res);
  revalidatePath('/playbook');
  redirect('/playbook');
}

export async function deleteAccount(_: Result, f: FormData): Promise<Result> {
  if (!f.has('sure')) return { error: 'Tick the box to confirm.' };
  const res = await (await client()).DELETE('/v1/me');
  if (!res.response.ok) return done({ error: res.error || {} }); // an empty error body is still an error
  const jar = await cookies();
  for (const name of [COOKIE.access, COOKIE.refresh, COOKIE.team]) jar.delete(name);
  redirect(logoutUrl());
}
