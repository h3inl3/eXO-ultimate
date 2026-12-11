import { redirect } from 'next/navigation';
import { completionPct, type PlayerLine, type StatKey } from '@exo/shared';
import { session } from '../../lib/session';
import { btn } from '../styles';
import { card, PlayerTable, sortKey, teamTiles, Tiles } from './table';

export default async function Stats({ searchParams }: { searchParams: Promise<{ season?: string; sort?: string }> }) {
  const s = await session();
  if (!s) redirect('/auth/login?returnTo=/stats');
  if (!s.team) redirect('/');
  const teamId = s.team.id;
  const query = await searchParams;

  const [seasons, players] = await Promise.all([
    s.client.GET('/v1/teams/{teamId}/seasons', { params: { path: { teamId } } }),
    s.client.GET('/v1/teams/{teamId}/players', { params: { path: { teamId }, query: { includeInactive: 'true' } } }),
  ]);
  const season = seasons.data?.find((x) => x.id === query.season) ?? seasons.data?.[0];
  const me = players.data?.find((p) => p.userId === s.me.id);
  const [stats, mine] = await Promise.all([
    season && s.client.GET('/v1/seasons/{id}/stats', { params: { path: { id: season.id } } }),
    me && s.client.GET('/v1/players/{id}/stats', { params: { path: { id: me.id } } }),
  ]);
  const failed = !seasons.data || !players.data || (season && !stats?.data);

  const sort = sortKey(query.sort);
  const href = (id: string, by: StatKey) => `/stats?season=${id}&sort=${by}`;

  return (
    <div style={{ maxWidth: 960, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 24 }}>
      <h1 style={{ margin: 0, fontSize: 36 }}>Stats</h1>
      {failed && <p role="alert">Couldn&apos;t load stats. Reload the page.</p>}
      {seasons.data && seasons.data.length > 1 && (
        <nav aria-label="Season" style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          {seasons.data.map((x) => (
            <a
              key={x.id}
              href={href(x.id, sort)}
              aria-current={x.id === season?.id ? 'page' : undefined}
              style={{ ...btn, minHeight: 36, display: 'flex', alignItems: 'center', textDecoration: 'none', background: x.id === season?.id ? 'var(--chipBlue)' : 'var(--surface)' }}
            >
              {x.name}
            </a>
          ))}
        </nav>
      )}
      {seasons.data?.length === 0 && <p style={{ margin: 0, color: 'var(--muted)' }}>No seasons yet.</p>}

      {mine?.data && mine.data.length > 0 && (
        <section style={card}>
          <h2 style={{ margin: 0, fontSize: 20 }}>Your seasons</h2>
          {mine.data.map((r) => (
            <div key={r.seasonId} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <h3 style={{ margin: 0, fontSize: 15 }}>{r.seasonName}</h3>
              <Tiles items={myTiles(r.line)} />
            </div>
          ))}
        </section>
      )}

      {season && stats?.data && players.data && (
        <>
          <section style={card}>
            <h2 style={{ margin: 0, fontSize: 20 }}>{season.name}: team</h2>
            <Tiles items={[['Games', stats.data.games], ...teamTiles(stats.data.team)]} />
          </section>
          <section style={card}>
            <h2 style={{ margin: 0, fontSize: 20 }}>Leaderboard</h2>
            <PlayerTable
              lines={Object.values(stats.data.players)}
              names={new Map(players.data.map((p) => [p.id, p.name]))}
              sort={sort}
              href={(by) => href(season.id, by)}
              you={me?.id}
            />
          </section>
        </>
      )}
    </div>
  );
}

function myTiles(l: PlayerLine & { games: number }): [string, string | number][] {
  const cmp = completionPct(l);
  return [
    ['Games', l.games],
    ['Goals', l.goals],
    ['Assists', l.assists],
    ['Ds', l.ds],
    ['Completion', cmp === null ? '–' : `${Math.round(cmp * 100)}%`],
    ['Plus/minus', l.plusMinus],
  ];
}
