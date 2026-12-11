import type { CSSProperties } from 'react';
import { completionPct, MIN_THROWS_TO_RANK, rankPlayers, type PlayerLine, type StatKey, type TeamLine } from '@exo/shared';

export const card: CSSProperties = { borderRadius: 20, background: 'var(--surface)', border: '1px solid var(--line)', padding: 20, display: 'flex', flexDirection: 'column', gap: 12 };

type Line = PlayerLine & { games?: number };

const COLUMNS: [StatKey, string, string][] = [
  ['pointsPlayed', 'PP', 'Points played'],
  ['goals', 'G', 'Goals'],
  ['assists', 'A', 'Assists'],
  ['hockeyAssists', 'HA', 'Hockey assists'],
  ['ds', 'D', 'Ds'],
  ['throwaways', 'TA', 'Throwaways'],
  ['drops', 'Dr', 'Drops'],
  ['stalls', 'St', 'Stalls'],
  ['completionPct', 'Cmp%', 'Completion percentage'],
  ['plusMinus', '+/−', 'Plus/minus'],
];

export const sortKey = (v: string | undefined): StatKey => COLUMNS.find(([k]) => k === v)?.[0] ?? 'plusMinus';

const pct = (n: number | null) => (n === null ? '–' : `${Math.round(n * 100)}%`);
const cell: CSSProperties = { padding: '10px 8px', textAlign: 'right', borderTop: '1px solid var(--line)', whiteSpace: 'nowrap' };

export function PlayerTable({
  lines, names, sort, href, you,
}: { lines: Line[]; names: Map<string, string>; sort: StatKey; href: (by: StatKey) => string; you?: string }) {
  if (!lines.length) return <p style={{ margin: 0, color: 'var(--muted)' }}>No stats yet.</p>;
  const season = lines[0]!.games !== undefined;
  return (
    <>
      <div style={{ overflowX: 'auto' }} role="region" aria-label="Player stats" tabIndex={0}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 15, fontVariantNumeric: 'tabular-nums' }}>
          <thead>
            <tr>
              <th scope="col" style={{ ...cell, borderTop: 0, textAlign: 'left' }}>Player</th>
              {season && <th scope="col" style={{ ...cell, borderTop: 0 }}><abbr title="Games">GP</abbr></th>}
              {COLUMNS.map(([key, short, long]) => (
                <th key={key} scope="col" aria-sort={key === sort ? 'descending' : undefined} style={{ ...cell, borderTop: 0 }}>
                  <a href={href(key)} title={`Sort by ${long.toLowerCase()}`} aria-label={`Sort by ${long.toLowerCase()}`} style={{ fontWeight: 700, textDecoration: key === sort ? 'underline' : 'none' }}>
                    {short}
                  </a>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rankPlayers(lines, sort).map((l) => (
              <tr key={l.playerId} style={{ background: l.playerId === you ? 'var(--chipBlue)' : undefined }}>
                <th scope="row" style={{ ...cell, textAlign: 'left' }}>
                  {names.get(l.playerId) ?? 'Unknown'}
                  {l.playerId === you && ' (you)'}
                </th>
                {season && <td style={cell}>{l.games}</td>}
                {COLUMNS.map(([key]) => (
                  <td key={key} style={{ ...cell, fontWeight: key === sort ? 700 : 400 }}>
                    {key === 'completionPct' ? pct(completionPct(l)) : l[key]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p style={{ margin: 0, color: 'var(--muted)', fontSize: 13 }}>
        Sorting by Cmp% ranks players with at least {MIN_THROWS_TO_RANK} throws.
      </p>
    </>
  );
}

export function Tiles({ items }: { items: [string, string | number][] }) {
  return (
    <dl style={{ margin: 0, display: 'flex', flexWrap: 'wrap', gap: 12 }}>
      {items.map(([label, value]) => (
        <div key={label} style={{ flex: '1 1 110px', padding: 12, borderRadius: 12, background: 'var(--surface2)' }}>
          <dt style={{ fontSize: 12, color: 'var(--muted)' }}>{label}</dt>
          <dd className="num" style={{ margin: 0, fontSize: 22, fontWeight: 700 }}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const of = (n: number, total: number) => (total ? `${n}/${total} (${pct(n / total)})` : '–');

export const teamTiles = (t: TeamLine): [string, string | number][] => [
  ['Holds', of(t.holds, t.holdChances)],
  ['Breaks', of(t.breaks, t.breakChances)],
  ['Turnovers', t.turnovers],
  ['Ds', t.forcedTurnovers],
];
