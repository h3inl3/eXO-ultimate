import { currentSeason, gameChip, homeGames, HERO_ORANGE, ON_ORANGE, rankPlayers, type GameEvent } from '@exo/shared';
import { isStaff, session } from '../lib/session';
import { LocalTime } from './games/client';
import { LiveCard } from './games/live';
import { NewTeam } from './new-team';

// Team home (docs/design/WebDashboard.dc.html).
const CHIP = {
  live: { background: 'var(--orange)', color: ON_ORANGE },
  win: { background: 'var(--chipGreen)', color: 'var(--text)' },
  loss: { background: 'var(--surface2)', color: 'var(--text)' },
};
const card = { borderRadius: 20, background: 'var(--surface)', border: '1px solid var(--line)' };
const btn = {
  height: 48, padding: '0 18px', borderRadius: 12, font: '600 15px var(--font-ui), sans-serif',
  display: 'flex', alignItems: 'center', justifyContent: 'center', textDecoration: 'none',
};
const grid = (min: number) => ({ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(min(${min}px, 100%), 1fr))`, gap: 20 });
const LEADERS = [['goals', 'Goals'], ['assists', 'Assists'], ['ds', 'Ds']] as const;

export default async function Home() {
  const s = await session();
  if (!s) return <SignedOut />;
  if (!s.team) return <NewTeam first />;
  const team = s.team;
  const staff = isStaff(team.role);
  const now = Date.now();

  const seasons = await s.client.GET('/v1/teams/{teamId}/seasons', { params: { path: { teamId: team.id } } });
  const season = currentSeason(seasons.data ?? [], new Date(now).toISOString().slice(0, 10));
  const path = season && { id: season.id };
  const [games, stats, players] = path
    ? await Promise.all([
        s.client.GET('/v1/seasons/{id}/games', { params: { path } }),
        s.client.GET('/v1/seasons/{id}/stats', { params: { path } }),
        s.client.GET('/v1/teams/{teamId}/players', { params: { path: { teamId: team.id }, query: { includeInactive: 'true' } } }),
      ])
    : [];
  const failed = !seasons.data || (season && !(games?.data && stats?.data && players?.data));
  const { live, next, schedule } = homeGames(games?.data ?? [], now);
  const events = live && (await s.client.GET('/v1/games/{id}/events', { params: { path: { id: live.id } } })).data;
  const byId = new Map(players?.data?.map((p) => [p.id, p]));
  const lines = Object.values(stats?.data?.players ?? {});
  const all = `/games${season ? `?season=${season.id}` : ''}`;

  return (
    <div style={{ maxWidth: 1120, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 24 }}>
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'end', justifyContent: 'space-between', gap: 16 }}>
        <div>
          {season && <p style={{ margin: 0, fontSize: 14, fontWeight: 600, color: 'var(--muted)' }}>{season.name}</p>}
          <h1 style={{ margin: '4px 0 0', fontSize: 36, fontWeight: 700, letterSpacing: -0.5 }}>{team.name}</h1>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <a href="/roster" style={{ ...btn, border: '1.5px solid var(--line)', background: 'var(--surface)', color: 'var(--text)' }}>Roster</a>
          {staff && <a href={all} style={{ ...btn, background: 'var(--orange)', color: ON_ORANGE, fontWeight: 700 }}>New game</a>}
        </div>
      </header>

      {failed && <p role="alert" style={{ margin: 0 }}>Couldn&apos;t load everything. Reload the page.</p>}
      {seasons.data?.length === 0 && (
        <p style={{ margin: 0, color: 'var(--muted)' }}>
          {staff ? <>No season yet. <a href="/games">Create one</a> to add games.</> : 'No season yet. Games show up here once your coach adds them.'}
        </p>
      )}

      {season && games?.data && (
        <section style={grid(320)}>
          {live && events ? (
            <LiveCard key={live.id} gameId={live.id} us={team.name} them={live.opponent} rules={season.rules} initial={events as GameEvent[]}>
              <a href={`/games/${live.id}`} style={{ ...btn, background: HERO_ORANGE, color: ON_ORANGE, fontWeight: 700 }}>Follow live</a>
            </LiveCard>
          ) : next ? (
            <div style={{ borderRadius: 20, padding: 24, background: 'var(--hero)', color: '#FFFFFF', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span style={{ fontSize: 14, fontWeight: 600 }}>Next game</span>
              <h2 style={{ margin: 0, fontSize: 32 }}>vs {next.opponent}</h2>
              <p style={{ margin: 0 }}><LocalTime iso={next.startsAt} />{next.location && ` · ${next.location}`}</p>
            </div>
          ) : null}

          <div style={{ ...card, padding: '20px 4px 8px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', padding: '0 20px 8px' }}>
              <h2 style={{ margin: 0, fontSize: 20 }}>Schedule</h2>
              <a href={all} style={{ fontSize: 14, fontWeight: 600 }}>See all</a>
            </div>
            {schedule.length === 0 && <p style={{ margin: 0, padding: '4px 20px 12px', color: 'var(--muted)' }}>No games coming up.</p>}
            {schedule.map((g, i) => {
              const chip = gameChip(g, now);
              return (
                <div key={g.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 20px', borderTop: i ? '1px solid var(--line)' : 0 }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600 }}>
                      {g.status === 'scheduled' ? `vs ${g.opponent}` : <a href={`/games/${g.id}`}>vs {g.opponent}</a>}
                    </div>
                    <div style={{ fontSize: 13, color: 'var(--muted)' }}><LocalTime iso={g.startsAt} />{g.location && ` · ${g.location}`}</div>
                  </div>
                  {chip && <span style={{ padding: '4px 10px', borderRadius: 999, fontSize: 13, fontWeight: 700, whiteSpace: 'nowrap', ...CHIP[chip.kind] }}>{chip.label}</span>}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {lines.length > 0 && (
        <section style={grid(260)}>
          {LEADERS.map(([key, title]) => (
            <div key={key} style={{ ...card, padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <h2 style={{ margin: 0, fontFamily: 'inherit', fontSize: 13, letterSpacing: 1.2, textTransform: 'uppercase', color: 'var(--muted)' }}>{title}</h2>
              {lines.every((l) => !l[key]) && <span style={{ color: 'var(--muted)' }}>None yet</span>}
              {rankPlayers(lines, key).filter((l) => l[key] > 0).slice(0, 3).map((l) => {
                const p = byId.get(l.playerId);
                return (
                  <div key={l.playerId} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <span
                      className="num"
                      style={{
                        width: 36, height: 36, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 14,
                        background: p?.genderMatch === 'FMP' ? 'var(--chipGreen)' : 'var(--chipBlue)',
                      }}
                    >
                      {p?.number ?? '–'}
                    </span>
                    <span style={{ flex: 1, fontWeight: 600 }}>{p?.name ?? 'Unknown'}</span>
                    <span className="num" style={{ fontSize: 20, fontWeight: 700 }}>{l[key]}</span>
                  </div>
                );
              })}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

function SignedOut() {
  return (
    <div style={{ maxWidth: 560, margin: '10vh auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <h1 style={{ margin: 0, fontSize: 36 }}>Run your ultimate team</h1>
      <p style={{ margin: 0, color: 'var(--muted)', fontSize: 17 }}>
        Rosters, seasons, live stats and a playbook, for coaches and players.
      </p>
      <a
        href="/auth/login"
        style={{ ...btn, alignSelf: 'start', background: 'var(--orange)', color: ON_ORANGE, fontWeight: 700 }}
      >
        Sign in
      </a>
      <p style={{ margin: 0, color: 'var(--muted)' }}>New accounts are closed for now.</p>
    </div>
  );
}
