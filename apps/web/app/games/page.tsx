import { redirect } from 'next/navigation';
import { DEFAULT_RULES, ON_ORANGE, type SeasonRules } from '@exo/shared';
import { isStaff, session } from '../../lib/session';
import { addGame, createSeason, deleteGame, setGameStatus, setSeasonRoster, updateGame, updateSeason } from '../actions';
import { ActionForm, ConfirmForm } from '../ui';
import { btn, field } from '../styles';
import { ImportSchedule, LocalTime, StartsAt } from './client';

type Season = { id: string; name: string; startsOn: string; endsOn: string | null; rules: SeasonRules };
type Game = { id: string; opponent: string; startsAt: string; location: string | null; status: 'scheduled' | 'live' | 'final' | 'cancelled'; finalUs: number | null; finalThem: number | null };

const card = { borderRadius: 20, background: 'var(--surface)', border: '1px solid var(--line)', padding: 20, display: 'flex', flexDirection: 'column', gap: 12 } as const;
const row = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 } as const;
const badge = { padding: '2px 8px', borderRadius: 999, fontSize: 12, fontWeight: 700, background: 'var(--surface2)' } as const;
const small = { ...btn, minHeight: 36, padding: '0 12px', fontSize: 14 };
const primary = { ...btn, border: 0, background: 'var(--blue)', color: 'var(--onBlue)' };
const summary = { cursor: 'pointer', fontWeight: 600, color: 'var(--link)' } as const;

export default async function Games({ searchParams }: { searchParams: Promise<{ season?: string }> }) {
  const s = await session();
  if (!s) redirect('/auth/login?returnTo=/games');
  if (!s.team) redirect('/');
  const team = s.team;
  const staff = isStaff(team.role);
  const mixed = team.division === 'mixed';

  const seasons = (await s.client.GET('/v1/teams/{teamId}/seasons', { params: { path: { teamId: team.id } } })).data ?? [];
  const picked = (await searchParams).season;
  const season = seasons.find((x) => x.id === picked) ?? seasons[0];

  const newSeason = staff && (
    <details open={!season}>
      <summary style={summary}>+ New season</summary>
      <ActionForm action={createSeason} style={{ ...row, marginTop: 8 }}>
        <input type="hidden" name="teamId" value={team.id} />
        <SeasonFields mixed={mixed} />
        <button style={{ ...btn, border: 0, background: 'var(--orange)', color: ON_ORANGE, fontWeight: 700 }}>Create season</button>
      </ActionForm>
    </details>
  );

  return (
    <div style={{ maxWidth: 960, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 24 }}>
      <h1 style={{ margin: 0, fontSize: 36 }}>Games</h1>
      {seasons.length > 1 && (
        <nav aria-label="Season" style={row}>
          {seasons.map((x) => (
            <a
              key={x.id}
              href={`/games?season=${x.id}`}
              aria-current={x.id === season?.id ? 'page' : undefined}
              style={{ ...small, display: 'flex', alignItems: 'center', textDecoration: 'none', background: x.id === season?.id ? 'var(--chipBlue)' : 'var(--surface)' }}
            >
              {x.name}
            </a>
          ))}
        </nav>
      )}
      {!season && <p style={{ margin: 0, color: 'var(--muted)' }}>No seasons yet.</p>}
      {/* key: switching seasons must not carry typed values or messages across. */}
      {season && <SeasonView key={season.id} s={s} season={season} staff={staff} mixed={mixed} />}
      {newSeason}
    </div>
  );
}

async function SeasonView({
  s, season, staff, mixed,
}: { s: NonNullable<Awaited<ReturnType<typeof session>>>; season: Season; staff: boolean; mixed: boolean }) {
  const [games, roster, players] = await Promise.all([
    s.client.GET('/v1/seasons/{id}/games', { params: { path: { id: season.id } } }),
    s.client.GET('/v1/seasons/{id}/roster', { params: { path: { id: season.id } } }),
    s.client.GET('/v1/teams/{teamId}/players', {
      params: { path: { teamId: s.team!.id }, query: { includeInactive: 'true' } },
    }),
  ]);
  // Saving replaces the whole roster, so never offer the form on a failed load.
  if (!games.data || !roster.data || !players.data) return <p role="alert">Couldn&apos;t load this season. Reload the page.</p>;
  const onSeason = new Map(roster.data.map((r) => [r.playerId, r.jerseyNumber]));
  const listed = players.data.filter((p) => onSeason.has(p.id) || (staff && p.active));

  return (
    <>
      <section style={card}>
        <h2 style={{ margin: 0, fontSize: 20 }}>{season.name}</h2>
        <p style={{ margin: 0, color: 'var(--muted)' }}>
          {season.startsOn}
          {season.endsOn && ` to ${season.endsOn}`} · games to {season.rules.gameTo}, half at {season.rules.halfAt}
        </p>
        {staff && (
          <details>
            <summary style={summary}>Edit season and rules</summary>
            <ActionForm action={updateSeason} style={{ ...row, marginTop: 8 }}>
              <input type="hidden" name="id" value={season.id} />
              <SeasonFields mixed={mixed} season={season} />
              <button style={small}>Save</button>
            </ActionForm>
          </details>
        )}
      </section>

      <section style={card}>
        <h2 style={{ margin: 0, fontSize: 20 }}>Schedule</h2>
        {games.data.length === 0 && <p style={{ margin: 0, color: 'var(--muted)' }}>No games yet.</p>}
        {games.data.map((g) => <GameRow key={g.id} g={g} staff={staff} />)}
        {staff && (
          <>
            <ActionForm action={addGame} style={{ ...row, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
              <input type="hidden" name="seasonId" value={season.id} />
              <GameFields />
              <button style={primary}>Add game</button>
            </ActionForm>
            <details>
              <summary style={summary}>Import from a file</summary>
              <div style={{ marginTop: 8 }}>
                <ImportSchedule seasonId={season.id} />
              </div>
            </details>
          </>
        )}
      </section>

      <section style={card}>
        <h2 style={{ margin: 0, fontSize: 20 }}>Season roster ({onSeason.size})</h2>
        {listed.length === 0 && (
          <p style={{ margin: 0, color: 'var(--muted)' }}>
            {staff ? <>Add players on the <a href="/roster">Roster</a> page first.</> : 'No players on this season yet.'}
          </p>
        )}
        {staff && listed.length > 0 ? (
          <ActionForm action={setSeasonRoster} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <input type="hidden" name="seasonId" value={season.id} />
            {listed.map((p) => (
              <div key={p.id} style={row}>
                <label style={{ ...row, flex: '1 1 200px', minHeight: 44 }}>
                  <input type="checkbox" name="playerId" value={p.id} defaultChecked={onSeason.has(p.id)} />
                  {p.name}
                  {!p.active && <span style={badge}>Inactive</span>}
                </label>
                <input
                  name={`jersey:${p.id}`}
                  type="number"
                  min={0}
                  max={99}
                  defaultValue={(onSeason.has(p.id) ? onSeason.get(p.id) : p.number) ?? ''}
                  aria-label={`Jersey number for ${p.name}`}
                  placeholder="#"
                  style={{ ...field, width: 72 }}
                />
              </div>
            ))}
            <button style={{ ...primary, alignSelf: 'start' }}>Save season roster</button>
          </ActionForm>
        ) : (
          listed.map((p) => (
            <div key={p.id} style={row}>
              <span className="num" style={{ width: 36, fontSize: 20, fontWeight: 700 }}>{onSeason.get(p.id) ?? '–'}</span>
              <span style={{ fontWeight: 600 }}>{p.name}</span>
            </div>
          ))
        )}
      </section>
    </>
  );
}

function SeasonFields({ mixed, season }: { mixed: boolean; season?: Season }) {
  const r = season?.rules ?? DEFAULT_RULES;
  const ratio = r.ratioRule.kind === 'abba' ? `abba:${r.ratioRule.first}` : r.ratioRule.kind;
  const num = (label: string, name: string, min: number, max: number | undefined, value: number | undefined, required = true) => (
    <label style={{ display: 'flex', flexDirection: 'column', fontSize: 12, color: 'var(--muted)' }}>
      {label}
      <input name={name} type="number" min={min} max={max} required={required} defaultValue={value} style={{ ...field, width: 120 }} />
    </label>
  );
  const day = (label: string, name: string, value: string | undefined, required: boolean) => (
    <label style={{ display: 'flex', flexDirection: 'column', fontSize: 12, color: 'var(--muted)' }}>
      {label}
      <input name={name} type="date" required={required} defaultValue={value} style={field} />
    </label>
  );
  return (
    <>
      <input name="name" required maxLength={80} defaultValue={season?.name} placeholder="Season name" aria-label="Season name" style={{ ...field, flex: '1 1 200px' }} />
      {day('Starts', 'startsOn', season?.startsOn, true)}
      {day('Ends (optional)', 'endsOn', season?.endsOn ?? undefined, false)}
      <span style={{ ...row, flexBasis: '100%', alignItems: 'end' }}>
        {num('Game to', 'gameTo', 1, 50, r.gameTo)}
        {num('Half at', 'halfAt', 1, 25, r.halfAt)}
        {num('Timeouts per half', 'timeoutsPerHalf', 0, 5, r.timeoutsPerHalf)}
        {num('Players on field', 'playersOnField', 4, 7, r.playersOnField)}
        {num('Soft cap (min)', 'softCapMinutes', 1, undefined, r.softCapMinutes, false)}
        {num('Hard cap (min)', 'hardCapMinutes', 1, undefined, r.hardCapMinutes, false)}
        {mixed && (
          <label style={{ display: 'flex', flexDirection: 'column', fontSize: 12, color: 'var(--muted)' }}>
            Gender ratio
            {/* key: React's post-submit form reset ignores a changed defaultValue on <select>. */}
            <select key={ratio} name="ratio" defaultValue={ratio} style={field}>
              <option value="none">No rule</option>
              <option value="abba:FMP">ABBA, FMP majority first</option>
              <option value="abba:MMP">ABBA, MMP majority first</option>
              <option value="offense_choice">Offense chooses</option>
            </select>
          </label>
        )}
      </span>
    </>
  );
}

function GameFields({ g }: { g?: Game }) {
  return (
    <>
      <input name="opponent" required maxLength={80} defaultValue={g?.opponent} placeholder="Opponent" aria-label="Opponent" style={{ ...field, flex: '1 1 180px' }} />
      <StartsAt defaultIso={g?.startsAt} />
      <input name="location" maxLength={200} defaultValue={g?.location ?? undefined} placeholder="Location (optional)" aria-label="Location" style={{ ...field, flex: '1 1 160px' }} />
    </>
  );
}

function GameRow({ g, staff }: { g: Game; staff: boolean }) {
  const unplayed = g.status === 'scheduled' || g.status === 'cancelled';
  return (
    <div style={{ borderTop: '1px solid var(--line)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ ...row, opacity: g.status === 'cancelled' ? 0.6 : 1 }}>
        <span style={{ flex: '1 1 240px' }}>
          <span style={{ fontWeight: 700 }}>vs {g.opponent}</span>
          <span style={{ display: 'block', color: 'var(--muted)', fontSize: 14 }}>
            <LocalTime iso={g.startsAt} />
            {g.location && ` · ${g.location}`}
          </span>
        </span>
        {g.status === 'final' && <span className="num" style={{ fontSize: 20, fontWeight: 700 }}>{g.finalUs}–{g.finalThem}</span>}
        {g.status !== 'scheduled' && <span style={badge}>{g.status[0]!.toUpperCase() + g.status.slice(1)}</span>}
        {(g.status === 'live' || g.status === 'final') && <a href={`/games/${g.id}`} aria-label={`${g.status === 'live' ? 'Follow the game' : 'Box score'} against ${g.opponent}`}>{g.status === 'live' ? 'Follow' : 'Box score'}</a>}
      </div>
      {staff && (
        <details>
          <summary style={summary}>Edit</summary>
          <ActionForm action={updateGame} style={{ ...row, marginTop: 8 }}>
            <input type="hidden" name="id" value={g.id} />
            <GameFields g={g} />
            <button style={small}>Save</button>
          </ActionForm>
          {unplayed && (
            <div style={{ ...row, marginTop: 8 }}>
              <ActionForm action={setGameStatus} style={row}>
                <input type="hidden" name="id" value={g.id} />
                <input type="hidden" name="status" value={g.status === 'cancelled' ? 'scheduled' : 'cancelled'} />
                <button style={small}>{g.status === 'cancelled' ? 'Restore game' : 'Cancel game'}</button>
              </ActionForm>
              <ConfirmForm action={deleteGame} label="Delete game" note="This can’t be undone." button="Delete for good">
                <input type="hidden" name="id" value={g.id} />
              </ConfirmForm>
            </div>
          )}
        </details>
      )}
    </div>
  );
}
