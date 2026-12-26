import type { ReactNode } from 'react';
import { View, type ViewProps } from 'react-native';
import Svg, { Circle, G, Line, Polygon, Polyline, Rect, Text } from 'react-native-svg';
import { HELD_DISC_OFFSET, type Frame, type Path, type Token } from '@exo/shared';
import { useTheme } from './theme';

// Not to scale: like the design, the field is widened so seven players fit across it.
export const W = 350;
export const H = 430;
const ENDZONE = (H * 20) / 110;
const THROW = '#FF8A2A';

/** A triangle at the end of a line, pointing the way its last stretch runs. */
function arrow(points: Path['points']) {
  const [x, y] = [points.at(-1)![0] * W, points.at(-1)![1] * H];
  const from = [...points].reverse().find(([px, py]) => Math.hypot(px * W - x, py * H - y) > 8) ?? points[0]!;
  const a = Math.atan2(y - from[1] * H, x - from[0] * W);
  const corner = (r: number, turn: number) => `${x + r * Math.cos(a + turn)},${y + r * Math.sin(a + turn)}`;
  return [corner(5, 0), corner(12, 2.6), corner(12, -2.6)].join(' ');
}

export const describe = (t: Token, f: Frame) => `${t.side === 'O' ? 'Offense' : 'Defense'} ${t.label}${f.disc.holder === t.id ? ', has the disc' : ''}`;

/** The field and one step of a play. Touches land on the outer view, so their coordinates are the field's. */
export function PlayField({ frame, draft, selected, width, children, ...touch }: {
  frame: Frame; draft?: Path; selected?: string; width: number; children?: ReactNode;
} & ViewProps) {
  const t = useTheme();
  const held = frame.disc.holder ? HELD_DISC_OFFSET : 0;
  return (
    <View {...touch} style={{ width, height: (width * H) / W, borderRadius: 18, overflow: 'hidden' }}>
      <Svg width="100%" height="100%" viewBox={`0 0 ${W} ${H}`} pointerEvents="none">
        <Rect width={W} height={H} fill={t.field} />
        {[0, H - ENDZONE].map((y) => <Rect key={y} y={y} width={W} height={ENDZONE} fill={t.endzone} />)}
        {[ENDZONE, H - ENDZONE].map((y) => <Line key={y} x1={0} x2={W} y1={y} y2={y} stroke="#FFFFFF" strokeOpacity={0.7} strokeWidth={2} />)}
        <Text x={W / 2} y={ENDZONE / 2} textAnchor="middle" fill="#FFFFFF" fillOpacity={0.85} fontSize={11} fontWeight="700" letterSpacing={3}>ATTACKING ENDZONE</Text>
        {[...frame.paths, ...(draft ? [draft] : [])].map((p, i) => {
          const color = p.kind === 'throw' ? THROW : '#FFFFFF';
          return (
            <G key={i}>
              <Polyline
                points={p.points.map(([x, y]) => `${x * W},${y * H}`).join(' ')}
                fill="none" stroke={color} strokeWidth={3} strokeLinejoin="round" strokeLinecap="round"
                strokeDasharray={p.kind === 'throw' ? '7 6' : undefined}
              />
              {p.points.length > 1 && <Polygon points={arrow(p.points)} fill={color} />}
            </G>
          );
        })}
        {frame.tokens.map((p) => {
          const o = p.side === 'O';
          const size = p.label.length > 3 ? 9 : 12;
          return (
            <G key={p.id} x={p.x * W} y={p.y * H}>
              {selected === p.id && <Circle r={20} fill="none" stroke="#FFFFFF" strokeWidth={2} strokeDasharray="4 3" />}
              <Circle r={16} fill={o ? '#0B5FA5' : '#FFFFFF'} stroke={o ? '#FFFFFF' : THROW} strokeWidth={o ? 2 : 3} />
              <Text y={size * 0.35} textAnchor="middle" fontSize={size} fontWeight="700" fill={o ? '#FFFFFF' : '#0B1F33'}>{p.label}</Text>
            </G>
          );
        })}
        <Circle cx={frame.disc.x * W + held} cy={frame.disc.y * H + held} r={7} fill="#FFFFFF" stroke={THROW} strokeWidth={3} />
      </Svg>
      {children}
    </View>
  );
}
