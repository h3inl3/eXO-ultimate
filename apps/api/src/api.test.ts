// Integration tests against the real Postgres in DATABASE_URL (`pnpm db:up` locally, a service in CI).
import { after, before, describe, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createSign, generateKeyPairSync, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';

const POOL = 'us-east-2_TestPool';
process.env.DEV_AUTH = 'true';
process.env.COGNITO_USER_POOL_ID = POOL;
process.env.COGNITO_CLIENT_IDS = 'web-client,mobile-client';
process.env.COGNITO_DELETE_USERS = 'true'; // the client's `send` is mocked wherever it's reached
process.env.COGNITO_DOMAIN = 'https://auth.example.test';

const { CognitoIdentityProviderClient } = await import('@aws-sdk/client-cognito-identity-provider');
const { buildApp } = await import('./app.ts');
const { cognito } = await import('./auth.ts');
const { db, sql } = await import('./db/client.ts');
const { gameEvents, teams, users } = await import('./db/schema.ts');
const { migrateWithLock } = await import('./db/migrate.ts');

const app = buildApp();
const run = randomUUID().slice(0, 8); // unique names, so reruns never collide with old rows
const u = (name: string) => `${name}-${run}`;

async function call(user: string | null, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: object) {
  const res = await app.inject({ method, url, payload: body, headers: user ? { 'x-dev-user': u(user) } : {} });
  return { status: res.statusCode, body: res.body ? res.json() : undefined };
}
const meId = async (user: string) => (await call(user, 'GET', '/v1/me')).body.id as string;

before(async () => {
  await migrateWithLock();
  await app.ready();
});
after(async () => {
  await app.close();
  await sql.end();
});

test('queries are cut off after 10 s', async () => {
  assert.equal((await sql`show statement_timeout`)[0]?.statement_timeout, '10s');
});

test('auth: public routes open, everything else needs a user', async () => {
  assert.equal((await call(null, 'GET', '/health')).status, 200);
  assert.equal((await call(null, 'GET', '/v1/teams')).status, 401);
  const me = await call('alice', 'GET', '/v1/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.email, `${u('alice')}@dev.local`);
  assert.equal(await meId('alice'), me.body.id, 'same subject maps to the same user');
});

describe('members', () => {
  let team: string;
  before(async () => {
    team = (await call('owner', 'POST', '/v1/teams', { name: 'Disc Doctors', division: 'mixed' })).body.id;
    await meId('coach'); // users must have signed in once to be added by email
    await meId('keeper');
  });
  const add = (as: string, who: string, role: string) =>
    call(as, 'POST', `/v1/teams/${team}/members`, { email: `${u(who)}@dev.local`, role });

  test('owner adds staff by email; unknown and duplicate emails fail', async () => {
    assert.equal((await add('owner', 'coach', 'coach')).status, 201);
    assert.equal((await add('owner', 'coach', 'coach')).status, 409);
    assert.equal((await add('owner', 'nobody', 'coach')).status, 404);
    const list = await call('coach', 'GET', `/v1/teams/${team}/members`);
    assert.deepEqual(list.body.map((m: { role: string }) => m.role).sort(), ['coach', 'owner']);
  });

  test('coach cannot grant or touch owner; non-members see 404', async () => {
    assert.equal((await add('coach', 'keeper', 'owner')).status, 403);
    assert.equal((await add('coach', 'keeper', 'stat_keeper')).status, 201);
    const ownerId = await meId('owner');
    assert.equal((await call('coach', 'PATCH', `/v1/teams/${team}/members/${ownerId}`, { role: 'player' })).status, 403);
    assert.equal((await call('coach', 'DELETE', `/v1/teams/${team}/members/${ownerId}`)).status, 403);
    assert.equal((await call('keeper', 'PATCH', `/v1/teams/${team}`, { name: 'x' })).status, 403);
    assert.equal((await call('stranger', 'GET', `/v1/teams/${team}`)).status, 404);
  });

  test('the last owner can neither be demoted nor leave', async () => {
    const ownerId = await meId('owner');
    assert.equal((await call('owner', 'PATCH', `/v1/teams/${team}/members/${ownerId}`, { role: 'coach' })).status, 409);
    assert.equal((await call('owner', 'DELETE', `/v1/teams/${team}/members/${ownerId}`)).status, 409);
    const coachId = await meId('coach');
    assert.equal((await call('owner', 'PATCH', `/v1/teams/${team}/members/${coachId}`, { role: 'owner' })).status, 200);
    assert.equal((await call('owner', 'DELETE', `/v1/teams/${team}/members/${ownerId}`)).status, 204, 'leaving is fine once another owner exists');
  });

  test('anyone can leave', async () => {
    assert.equal((await call('keeper', 'DELETE', `/v1/teams/${team}/members/${await meId('keeper')}`)).status, 204);
    assert.equal((await call('keeper', 'GET', `/v1/teams/${team}`)).status, 404);
  });
});

describe('player invites', () => {
  let team: string;
  const newPlayer = async (name: string) =>
    (await call('icoach', 'POST', `/v1/teams/${team}/players`, { name })).body.id as string;
  const invite = async (playerId: string) => (await call('icoach', 'POST', `/v1/players/${playerId}/invite`)).body.code as string;

  before(async () => {
    team = (await call('icoach', 'POST', '/v1/teams', { name: 'Huckers', division: 'open' })).body.id;
  });

  test('accepting links the roster spot and grants read-only membership', async () => {
    const pid = await newPlayer('Jo');
    const code = await invite(pid);
    const acc = await call('jo', 'POST', '/v1/invites/accept', { code: code });
    assert.equal(acc.status, 200);
    assert.deepEqual(acc.body, { teamId: team, playerId: pid });
    assert.equal((await call('jo', 'GET', `/v1/teams/${team}`)).body.role, 'player');
    assert.equal((await call('jo', 'POST', `/v1/teams/${team}/players`, { name: 'x' })).status, 403);
    const roster = await call('jo', 'GET', `/v1/teams/${team}/players`);
    assert.equal(roster.body.find((p: { id: string }) => p.id === pid).userId, await meId('jo'));
  });

  test('only coaches and owners see email addresses', async () => {
    await call('icoach', 'POST', `/v1/teams/${team}/players`, { name: 'Dev', email: 'dev@example.com' });
    const emails = async (as: string, path: string) =>
      (await call(as, 'GET', `/v1/teams/${team}/${path}`)).body.map((r: { email: string | null }) => r.email);
    assert.ok((await emails('jo', 'players')).every((e: unknown) => e === null));
    assert.ok((await emails('jo', 'members')).every((e: unknown) => e === null));
    assert.ok((await emails('icoach', 'players')).includes('dev@example.com'));
    assert.ok((await emails('icoach', 'members')).includes(`${u('jo')}@dev.local`));
  });

  test('deactivated players cannot be invited or use an old code', async () => {
    const pid = await newPlayer('Gone');
    const code = await invite(pid);
    await call('icoach', 'PATCH', `/v1/players/${pid}`, { active: false });
    assert.equal((await call('gone', 'POST', '/v1/invites/accept', { code: code })).status, 404);
    assert.equal((await call('gone', 'GET', `/v1/teams/${team}`)).status, 404, 'no membership granted');
    assert.equal((await call('icoach', 'POST', `/v1/players/${pid}/invite`)).status, 409);
  });

  test('a code works once, and linked players cannot be re-invited', async () => {
    const pid = await newPlayer('Sam');
    const code = await invite(pid);
    const results = await Promise.all([call('sam', 'POST', '/v1/invites/accept', { code: code }), call('eve', 'POST', '/v1/invites/accept', { code: code })]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 404]);
    assert.equal((await call('icoach', 'POST', `/v1/players/${pid}/invite`)).status, 409);
  });

  test('one roster spot per user per team', async () => {
    const code = await invite(await newPlayer('Kai'));
    assert.equal((await call('jo', 'POST', '/v1/invites/accept', { code: code })).status, 409);
  });

  test('staff claiming a player spot keep their role', async () => {
    const code = await invite(await newPlayer('Coach Mei'));
    assert.equal((await call('icoach', 'POST', '/v1/invites/accept', { code: code })).status, 200);
    assert.equal((await call('icoach', 'GET', `/v1/teams/${team}`)).body.role, 'owner');
  });

  test('a partial player update leaves the other fields alone', async () => {
    const made = await call('icoach', 'POST', `/v1/teams/${team}/players`, { name: 'Ash', genderMatch: 'FMP', positions: ['handler'] });
    const res = await call('icoach', 'PATCH', `/v1/players/${made.body.id}`, { active: false });
    assert.equal(res.body.genderMatch, 'FMP');
    assert.deepEqual(res.body.positions, ['handler']);
    assert.equal((await call('icoach', 'PATCH', `/v1/players/${made.body.id}`, {})).status, 400);
  });

  test('removing a member unlinks their roster spot', async () => {
    const pid = await newPlayer('Ria');
    await call('ria', 'POST', '/v1/invites/accept', { code: await invite(pid) });
    assert.equal((await call('icoach', 'DELETE', `/v1/teams/${team}/members/${await meId('ria')}`)).status, 204);
    const roster = await call('icoach', 'GET', `/v1/teams/${team}/players`);
    assert.equal(roster.body.find((p: { id: string }) => p.id === pid).userId, null);
  });
});

describe('cognito tokens', () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kid = 'test-key';
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const token = (claims: object) => {
    const body = `${b64({ alg: 'RS256', kid })}.${b64(claims)}`;
    return `${body}.${createSign('RSA-SHA256').update(body).sign(privateKey).toString('base64url')}`;
  };
  const now = Math.floor(Date.now() / 1000);
  const sub = randomUUID();
  const claims = {
    sub, iss: `https://cognito-idp.us-east-2.amazonaws.com/${POOL}`, client_id: 'mobile-client',
    token_use: 'access', scope: 'openid email', iat: now, exp: now + 600,
  };
  const get = (t: string) => app.inject({ method: 'GET', url: '/v1/me', headers: { authorization: `Bearer ${t}` } });

  before(async () => {
    cognito!.cacheJwks({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' }] } as never);
    // Pre-created, so the first request doesn't call Cognito's /oauth2/userInfo.
    await db.insert(users).values({ authSubject: sub, email: `${sub}@example.com` });
  });

  test('a valid access token signs the user in', async () => {
    const res = await get(token(claims));
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().email, `${sub}@example.com`);
  });

  test('ID tokens, foreign clients and expired tokens are rejected', async () => {
    assert.equal((await get(token({ ...claims, token_use: 'id' }))).statusCode, 401);
    assert.equal((await get(token({ ...claims, client_id: 'someone-else' }))).statusCode, 401);
    assert.equal((await get(token({ ...claims, exp: now - 10 }))).statusCode, 401);
    assert.equal((await get('not.a.jwt')).statusCode, 401);
  });

  test('deleting an account removes the sign-in, and can be repeated after a failure', async () => {
    const c = { ...claims, sub: randomUUID() };
    const email = `${c.sub}@example.com`;
    const userInfo = mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ sub: c.sub, email, email_verified: true })));
    const fail = (name: string) => async () => { throw Object.assign(new Error(name), { name }); };
    const send = mock.method(CognitoIdentityProviderClient.prototype, 'send', fail('InternalErrorException') as never);
    const del = () => app.inject({ method: 'DELETE', url: '/v1/me', headers: { authorization: `Bearer ${token(c)}` } });
    const rows = () => db.select().from(users).where(eq(users.authSubject, c.sub));
    try {
      assert.equal((await del()).statusCode, 502);
      assert.equal((await rows()).length, 0);

      // Another request re-creates the row while the sign-in is being deleted.
      send.mock.mockImplementation((async () => { await get(token(c)); }) as never);
      assert.equal((await del()).statusCode, 204);
      assert.deepEqual((send.mock.calls.at(-1)!.arguments[0] as { input: object }).input, { UserPoolId: POOL, Username: c.sub });
      assert.equal((await rows()).length, 0);

      send.mock.mockImplementation(fail('UserNotFoundException') as never);
      assert.equal((await del()).statusCode, 204, 'already gone counts as deleted');
    } finally {
      send.mock.restore();
      userInfo.mock.restore();
    }
  });

  test('first sight fetches the profile and requires a verified email', async () => {
    const userInfo = (body: object) =>
      mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(body), { status: 200 }));
    const fresh = () => ({ ...claims, sub: randomUUID() });

    const c1 = fresh();
    userInfo({ sub: c1.sub, email: `${c1.sub}@example.com`, email_verified: 'true' });
    const ok = await get(token(c1));
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.json().email, `${c1.sub}@example.com`);

    const c2 = fresh();
    userInfo({ sub: c2.sub, email: 'victim@example.com', email_verified: false });
    assert.equal((await get(token(c2))).statusCode, 401);

    const c3 = fresh();
    userInfo({ sub: randomUUID(), email: 'x@example.com', email_verified: true });
    assert.equal((await get(token(c3))).statusCode, 401, 'userInfo for a different subject');
    mock.restoreAll();
  });
});

describe('seasons and schedule', () => {
  let team: string;
  let season: string;
  const startsAt = '2026-04-11T18:30:00.000Z';
  const abba = { gameTo: 13, halfAt: 7, ratioRule: { kind: 'abba', first: 'FMP' } };

  before(async () => {
    team = (await call('scoach', 'POST', '/v1/teams', { name: 'Layouts', division: 'mixed' })).body.id;
    const res = await call('scoach', 'POST', `/v1/teams/${team}/seasons`, { name: 'Spring', startsOn: '2026-03-01', rules: abba });
    assert.equal(res.status, 201);
    season = res.body.id;
    const code = (await call('scoach', 'POST', `/v1/players/${(await call('scoach', 'POST', `/v1/teams/${team}/players`, { name: 'Pat' })).body.id}/invite`)).body.code;
    await call('splayer', 'POST', '/v1/invites/accept', { code });
  });

  test('players read, only coaches write, strangers see nothing', async () => {
    assert.equal((await call('splayer', 'GET', `/v1/teams/${team}/seasons`)).body.length, 1);
    assert.equal((await call('splayer', 'PATCH', `/v1/seasons/${season}`, { name: 'x' })).status, 403);
    assert.equal((await call('splayer', 'POST', `/v1/seasons/${season}/games`, { opponent: 'x', startsAt })).status, 403);
    assert.equal((await call('stranger', 'GET', `/v1/seasons/${season}/games`)).status, 404);
  });

  test('season rules: kept on partial edits, validated, ratio only for mixed', async () => {
    const renamed = await call('scoach', 'PATCH', `/v1/seasons/${season}`, { name: 'Spring League' });
    assert.equal(renamed.body.rules.gameTo, 13);
    assert.equal(renamed.body.rules.ratioRule.kind, 'abba');
    assert.equal((await call('scoach', 'PATCH', `/v1/seasons/${season}`, { endsOn: '2026-01-01' })).status, 400);
    const open = (await call('scoach', 'POST', '/v1/teams', { name: 'Opens', division: 'open' })).body.id;
    assert.equal((await call('scoach', 'POST', `/v1/teams/${open}/seasons`, { name: 's', startsOn: '2026-03-01', rules: abba })).status, 400);
  });

  test('season roster is replaced as a whole and only takes this team’s players', async () => {
    const [pat] = (await call('scoach', 'GET', `/v1/teams/${team}/players`)).body;
    const put = (playerId: string) => call('scoach', 'PUT', `/v1/seasons/${season}/roster`, { players: [{ playerId, jerseyNumber: 7 }] });
    assert.deepEqual((await put(pat.id)).body, [{ playerId: pat.id, jerseyNumber: 7 }]);
    const other = (await call('stranger', 'POST', '/v1/teams', { name: 'Them', division: 'mixed' })).body.id;
    const theirs = (await call('stranger', 'POST', `/v1/teams/${other}/players`, { name: 'Not ours' })).body.id;
    assert.equal((await put(theirs)).status, 404);
    assert.deepEqual((await call('splayer', 'GET', `/v1/seasons/${season}/roster`)).body, [{ playerId: pat.id, jerseyNumber: 7 }]);
    assert.deepEqual((await call('scoach', 'PUT', `/v1/seasons/${season}/roster`, { players: [] })).body, []);
  });

  test('schedule: import skips duplicates, scored games are protected and lock the rules', async () => {
    const games = [{ opponent: 'Sky', startsAt }, { opponent: 'sky', startsAt }, { opponent: 'Riptide', startsAt }];
    const load = () => call('scoach', 'POST', `/v1/seasons/${season}/games/import`, { games });
    assert.deepEqual((await load()).body, { created: 2, skipped: 1 });
    assert.deepEqual((await load()).body, { created: 0, skipped: 3 });

    const [first, second] = (await call('splayer', 'GET', `/v1/seasons/${season}/games`)).body;
    assert.equal('scorekeeperDevice' in first, false);
    assert.equal((await call('scoach', 'PATCH', `/v1/games/${first.id}`, { status: 'final' })).status, 400);
    assert.equal((await call('scoach', 'PATCH', `/v1/games/${first.id}`, { location: 'Field 3' })).body.location, 'Field 3');
    await call('scoach', 'PATCH', `/v1/games/${second.id}`, { status: 'cancelled' });
    const claim = await app.inject({
      method: 'POST', url: `/v1/games/${second.id}/claim`, payload: {}, headers: { 'x-dev-user': u('scoach'), 'x-device-id': 'd' },
    });
    assert.equal(claim.statusCode, 409, 'a cancelled game cannot be claimed');
    assert.equal((await call('scoach', 'DELETE', `/v1/games/${second.id}`)).status, 204);

    await db.insert(gameEvents).values({ id: randomUUID(), gameId: first.id, seq: 0, type: 'timeout', clientTs: new Date(), deviceId: 'd' });
    assert.equal((await call('scoach', 'DELETE', `/v1/games/${first.id}`)).status, 409);
    const rules = (await call('scoach', 'GET', `/v1/teams/${team}/seasons`)).body[0].rules;
    const patch = (r: object) => call('scoach', 'PATCH', `/v1/seasons/${season}`, { name: 'Spring', rules: r });
    assert.equal((await patch(rules)).status, 200, 'unchanged rules are fine');
    assert.equal((await patch({ ...rules, gameTo: 15 })).status, 409);
  });
});

describe('game sync and lines', () => {
  let team: string;
  let season: string;
  let game: string;
  let ids: string[];
  const rules = { gameTo: 2, halfAt: 2, playersOnField: 4 };

  const ev = (seq: number, type: string, extra: object = {}) =>
    ({ id: randomUUID(), gameId: game, seq, type, clientTs: new Date().toISOString(), deviceId: 'phone', ...extra });
  const send = async (url: string, payload: object, device = 'phone') => {
    const res = await app.inject({ method: 'POST', url, payload, headers: { 'x-dev-user': u('gcoach'), 'x-device-id': device } });
    return { status: res.statusCode, body: res.json() };
  };
  const upload = (events: object[], removed: string[] = [], device = 'phone') =>
    send(`/v1/games/${game}/events/batch`, { events, removed }, device);
  const stored = async () => (await call('gcoach', 'GET', `/v1/games/${game}/events`)).body as { id: string }[];
  const current = async () => (await call('gcoach', 'GET', `/v1/seasons/${season}/games`)).body[0];

  before(async () => {
    team = (await call('gcoach', 'POST', '/v1/teams', { name: 'Sync', division: 'open' })).body.id;
    season = (await call('gcoach', 'POST', `/v1/teams/${team}/seasons`, { name: 's', startsOn: '2026-03-01', rules })).body.id;
    game = (await call('gcoach', 'POST', `/v1/seasons/${season}/games`, { opponent: 'Sky', startsAt: '2026-04-11T18:30:00Z' })).body.id;
    ids = [];
    for (const name of ['a', 'b', 'c', 'd']) ids.push((await call('gcoach', 'POST', `/v1/teams/${team}/players`, { name })).body.id);
    assert.equal((await send(`/v1/games/${game}/claim`, {})).status, 200);
  });

  test('uploads are idempotent, ordered, undoable and finalize the game', async () => {
    const [a, b] = ids as [string, string];
    const first = [ev(0, 'point_start', { data: { startOn: 'O', line: ids } }), ev(1, 'pickup', { actor: a })];
    const both = await Promise.all([upload(first), upload(first)]);
    assert.deepEqual(both.map((r) => r.status), [200, 200]);
    assert.equal((await stored()).length, 2, 'a retry racing the original stores one copy');

    assert.equal((await upload([ev(1, 'timeout')])).status, 409, 'a reused seq is refused, not silently dropped');
    assert.equal((await upload([ev(3, 'timeout')])).status, 409, 'a gap is refused');
    assert.equal((await upload([], [first[0]!.id])).status, 409, 'only the tail can be undone');
    assert.equal((await upload([ev(2, 'timeout')], [], 'tablet')).status, 409);
    assert.equal((await upload([{ ...ev(2, 'timeout'), gameId: randomUUID() }])).status, 400);
    assert.equal((await upload([ev(2, 'pass', { actor: a, receiver: randomUUID() })])).status, 404);
    assert.equal((await upload([ev(2, 'pull', { actor: a })])).status, 422);

    const goal = ev(3, 'goal', { actor: b });
    assert.equal((await upload([ev(2, 'pass', { actor: a, receiver: b }), goal])).status, 200);
    const winner = [
      ev(4, 'point_start', { data: { line: ids } }),
      ev(5, 'pull', { actor: a }),
      ev(6, 'callahan', { actor: b }),
    ];
    assert.equal((await upload(winner)).body.state.phase, 'final');
    assert.deepEqual([(await current()).status, (await current()).finalUs], ['final', 2]);

    const undo = [winner[2]!.id];
    assert.equal((await upload([], undo)).status, 200);
    assert.equal((await upload([], undo)).status, 200, 'repeating an undo is harmless');
    assert.deepEqual([(await current()).status, (await current()).finalUs], ['live', null]);
    assert.equal((await stored()).length, 6);

    // c and d were only on the line, never on an event.
    assert.equal((await call('gcoach', 'DELETE', `/v1/players/${ids[3]}`)).body.deleted, 'soft');
  });

  test('box score and season totals: any member reads them, outsiders see nothing', async () => {
    const [a, b] = ids as [string, string];
    await call('gcoach', 'POST', `/v1/players/${a}/invite`).then((r) => call('gplayer', 'POST', '/v1/invites/accept', { code: r.body.code }));

    const box = await call('gplayer', 'GET', `/v1/games/${game}/summary`);
    assert.equal(box.status, 200);
    assert.equal('scorekeeperDevice' in box.body.game, false);
    assert.equal(box.body.stats.players[b].goals, 1);

    // The upload test left this game live with one goal; it still counts.
    const totals = (await call('gplayer', 'GET', `/v1/seasons/${season}/stats`)).body;
    assert.deepEqual([totals.games, totals.players[a].assists, totals.players[b].goals, totals.players[b].games], [1, 1, 1, 1]);
    const mine = (await call('gplayer', 'GET', `/v1/players/${a}/stats`)).body;
    assert.deepEqual(mine.map((r: { seasonId: string; line: { assists: number } }) => [r.seasonId, r.line.assists]), [[season, 1]]);

    for (const url of [`/v1/games/${game}/summary`, `/v1/seasons/${season}/stats`, `/v1/players/${a}/stats`]) {
      assert.equal((await call('stranger', 'GET', url)).status, 404, url);
    }
  });

  test('preset lines are replaced as a whole and only take this team’s players', async () => {
    const put = (playerIds: string[]) => call('gcoach', 'PUT', `/v1/seasons/${season}/lines`, { lines: [{ name: 'O1', kind: 'O', playerIds }] });
    assert.equal((await put(ids)).status, 200);
    assert.equal((await put([randomUUID()])).status, 404);
    const list = await call('gcoach', 'GET', `/v1/seasons/${season}/lines`);
    assert.deepEqual(list.body.map((l: { name: string; playerIds: string[] }) => [l.name, l.playerIds]), [['O1', ids]]);
    assert.equal((await call('stranger', 'GET', `/v1/seasons/${season}/lines`)).status, 404);

    const spare = (await call('gcoach', 'POST', `/v1/teams/${team}/players`, { name: 'spare' })).body.id;
    await put([ids[0]!, spare]);
    assert.equal((await call('gcoach', 'DELETE', `/v1/players/${spare}`)).body.deleted, 'hard');
    assert.deepEqual((await call('gcoach', 'GET', `/v1/seasons/${season}/lines`)).body[0].playerIds, [ids[0]]);
  });
});

describe('plays', () => {
  let team: string;
  const diagram = {
    field: { orientation: 'vertical', view: 'full' },
    frames: [{
      tokens: [{ id: 'o1', side: 'O', label: 'H1', x: 0.5, y: 0.7 }],
      disc: { x: 0.5, y: 0.7, holder: 'o1' },
      paths: [{ token: 'o1', kind: 'cut', points: [[0.5, 0.7], [0.2, 0.4]] }],
    }],
  };
  const create = (as: string, body: object = {}) =>
    call(as, 'POST', `/v1/teams/${team}/plays`, { name: 'Ho stack', kind: 'O', tags: ['ho'], diagram, ...body });

  before(async () => {
    team = (await call('pcoach', 'POST', '/v1/teams', { name: 'Playmakers', division: 'open' })).body.id;
    for (const [who, role] of [['pkeeper', 'stat_keeper'], ['pplayer', 'player']] as const) {
      await meId(who);
      assert.equal((await call('pcoach', 'POST', `/v1/teams/${team}/members`, { email: `${u(who)}@dev.local`, role })).status, 201);
    }
  });

  test('members read, only coaches write, strangers see nothing', async () => {
    const made = await create('pcoach');
    assert.equal(made.status, 201);
    assert.equal(made.body.version, 1);
    const url = `/v1/plays/${made.body.id}`;

    const list = await call('pplayer', 'GET', `/v1/teams/${team}/plays`);
    assert.deepEqual(list.body.map((p: { id: string }) => p.id), [made.body.id]);
    assert.equal('diagram' in list.body[0], false);
    assert.deepEqual((await call('pplayer', 'GET', url)).body.diagram, diagram);

    for (const who of ['pkeeper', 'pplayer']) {
      assert.equal((await create(who)).status, 403);
      assert.equal((await call(who, 'PATCH', url, { name: 'x', version: 1 })).status, 403);
      assert.equal((await call(who, 'DELETE', url)).status, 403);
    }
    assert.equal((await create('stranger')).status, 404);
    assert.equal((await call('stranger', 'GET', `/v1/teams/${team}/plays`)).status, 404);
    assert.equal((await call('stranger', 'GET', url)).status, 404);
    assert.equal((await call('stranger', 'PATCH', url, { name: 'x', version: 1 })).status, 404);
    assert.equal((await call('stranger', 'DELETE', url)).status, 404);

    assert.equal((await call('pcoach', 'DELETE', url)).status, 204);
    assert.equal((await call('pcoach', 'GET', url)).status, 404);
    assert.equal((await create('pcoach', { diagram: { frames: [null] } })).status, 400);
  });

  test('a partial save keeps the rest; a stale save is refused', async () => {
    const { id, updatedAt } = (await create('pcoach')).body;
    const save = (body: object) => call('pcoach', 'PATCH', `/v1/plays/${id}`, body);
    const renamed = await save({ name: 'Vert stack', version: 1 });
    assert.equal(renamed.status, 200);
    assert.deepEqual([renamed.body.name, renamed.body.version, renamed.body.tags, renamed.body.diagram], ['Vert stack', 2, ['ho'], diagram]);
    assert.ok(renamed.body.updatedAt > updatedAt);

    assert.equal((await save({ name: 'x', version: 1 })).status, 409);
    assert.equal((await save({ name: 'x' })).status, 400, 'version is required');
    assert.equal((await save({ version: 2 })).status, 400, 'nothing to update');

    const edited = { ...diagram, frames: [...diagram.frames, { tokens: [], disc: { x: 0.2, y: 0.4 }, paths: [], note: 'Swing' }] };
    assert.deepEqual((await save({ diagram: edited, version: 2 })).body.diagram, edited);
    assert.equal((await save({ diagram: { ...diagram, frames: [] }, version: 3 })).status, 400);

    const race = await Promise.all([save({ name: 'a', version: 3 }), save({ name: 'b', version: 3 })]);
    assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  });
});

describe('account deletion', () => {
  const newTeam = async (as: string, name: string) => (await call(as, 'POST', '/v1/teams', { name, division: 'open' })).body.id as string;
  const add = async (as: string, team: string, who: string, role: string) => {
    await meId(who);
    assert.equal((await call(as, 'POST', `/v1/teams/${team}/members`, { email: `${u(who)}@dev.local`, role })).status, 201);
  };

  test('a lone member takes the team along; a sole owner with others is refused and loses nothing', async () => {
    const id = await meId('downer');
    const solo = await newTeam('downer', 'Solo');
    const shared = await newTeam('downer', 'Shared Squad');
    await add('downer', shared, 'dcoach', 'coach');

    const refused = await call('downer', 'DELETE', '/v1/me');
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, /Shared Squad$/);
    assert.equal(await meId('downer'), id);
    assert.equal((await call('downer', 'GET', `/v1/teams/${solo}`)).status, 200, 'nothing was deleted');

    const coach = await meId('dcoach');
    assert.equal((await call('downer', 'PATCH', `/v1/teams/${shared}/members/${coach}`, { role: 'owner' })).status, 200);
    assert.equal((await call('downer', 'DELETE', '/v1/me')).status, 204);
    assert.equal((await db.select().from(teams).where(eq(teams.id, solo))).length, 0);
    assert.deepEqual((await call('dcoach', 'GET', `/v1/teams/${shared}/members`)).body.map((m: { role: string }) => m.role), ['owner']);
    assert.notEqual(await meId('downer'), id, 'signing in again starts a new account');
  });

  test('two owners leaving at once never strand a team', async () => {
    const team = await newTeam('race1', 'Race');
    await add('race1', team, 'race2', 'owner');
    await add('race1', team, 'race3', 'player');
    const res = await Promise.all([call('race1', 'DELETE', '/v1/me'), call('race2', 'DELETE', '/v1/me')]);
    assert.deepEqual(res.map((r) => r.status).sort(), [204, 409]);
  });

  test("a player's roster spot stays without their email, and the used invite stays used", async () => {
    const team = await newTeam('dkeep', 'Keepers');
    const email = `${u('dplayer')}@dev.local`;
    const player = (await call('dkeep', 'POST', `/v1/teams/${team}/players`, { name: 'Pat', email: 'other@example.com' })).body;
    const old = (await call('dkeep', 'POST', `/v1/teams/${team}/players`, { name: 'Old spot', email: email.toUpperCase() })).body;
    const { code } = (await call('dkeep', 'POST', `/v1/players/${player.id}/invite`)).body;
    assert.equal((await call('dplayer', 'POST', '/v1/invites/accept', { code })).status, 200);

    assert.equal((await call('dplayer', 'DELETE', '/v1/me')).status, 204);
    const spots = (await call('dkeep', 'GET', `/v1/teams/${team}/players`)).body as Array<{ id: string; email: string | null; userId: string | null }>;
    assert.deepEqual(spots.map((p) => p.id).sort(), [player.id, old.id].sort());
    assert.ok(spots.every((p) => p.email === null && p.userId === null));
    assert.equal((await call('dplayer', 'POST', '/v1/invites/accept', { code })).status, 404);
  });
});
