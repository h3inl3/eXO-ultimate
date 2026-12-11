import { Text, View } from 'react-native';
import { completionPct, MIN_THROWS_TO_RANK, rankPlayers, type PlayerLine, type StatKey } from '@exo/shared';
import { useTheme } from './theme';

export const SORTS: ReadonlyArray<readonly [StatKey, string]> = [
  ['plusMinus', '+/−'], ['goals', 'Goals'], ['assists', 'Assists'], ['ds', 'Ds'], ['completionPct', 'Cmp%'], ['pointsPlayed', 'Points'],
];

export const pct = (n: number | null) => (n === null ? '–' : `${Math.round(n * 100)}%`);

/** Players best first by `sort`, one row each. */
export function StatRows({ lines, names, sort, you }: { lines: PlayerLine[]; names: Map<string, string>; sort: StatKey; you?: string }) {
  const t = useTheme();
  if (!lines.length) return <Text style={{ color: t.muted, padding: 16 }}>No stats yet.</Text>;
  const value = (l: PlayerLine) => (sort === 'completionPct' ? pct(l.throws >= MIN_THROWS_TO_RANK ? completionPct(l) : null) : l[sort]);
  return (
    <>
      {rankPlayers(lines, sort).map((l, i) => (
        <View
          key={l.playerId}
          accessible
          accessibilityLabel={`${names.get(l.playerId) ?? 'Unknown'}${l.playerId === you ? ', you' : ''}, ${value(l)}`}
          style={{
            flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingHorizontal: 16, paddingVertical: 8,
            borderTopWidth: i ? 1 : 0, borderTopColor: t.line, backgroundColor: l.playerId === you ? t.chipBlue : undefined,
          }}
        >
          <View style={{ flex: 1 }}>
            <Text style={{ color: t.text, fontSize: 16, fontWeight: '600' }}>
              {names.get(l.playerId) ?? 'Unknown'}
              {l.playerId === you ? ' (you)' : ''}
            </Text>
            <Text style={{ color: t.muted, fontSize: 13 }}>
              {l.goals} G · {l.assists} A · {l.ds} D · {l.throwaways + l.drops + l.stalls} T · {pct(completionPct(l))} · {l.pointsPlayed} pts
            </Text>
          </View>
          <Text style={{ color: t.text, fontSize: 22, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{value(l)}</Text>
        </View>
      ))}
    </>
  );
}

export function Tiles({ items }: { items: Array<[string, string | number]> }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {items.map(([label, v]) => (
        <View key={label} style={{ flexGrow: 1, flexBasis: '30%', padding: 12, borderRadius: 12, backgroundColor: t.surface2 }}>
          <Text style={{ color: t.muted, fontSize: 12 }}>{label}</Text>
          <Text style={{ color: t.text, fontSize: 20, fontWeight: '700' }}>{v}</Text>
        </View>
      ))}
    </View>
  );
}

const of = (n: number, total: number) => (total ? `${n}/${total}` : '–');
export const teamTiles = (t: { holds: number; holdChances: number; breaks: number; breakChances: number; turnovers: number; forcedTurnovers: number }): Array<[string, string | number]> => [
  ['Holds', of(t.holds, t.holdChances)], ['Breaks', of(t.breaks, t.breakChances)], ['Turnovers', t.turnovers], ['Ds', t.forcedTurnovers],
];
