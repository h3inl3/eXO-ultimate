import { useState } from 'react';
import { Pressable, Text, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { ON_ORANGE, TOKEN, ringRadius, spot } from '@exo/shared';
import { useTheme } from './theme';

const INNER = 38; // the ring's hole: the token and a little air

/** One part of the ring. Its place is its meaning: it never moves, whoever has the disc and however the phone is held. */
export type RingOption = { label: string; at: 'top' | 'right' | 'bottom' | 'left'; good?: boolean; onPress: () => void };
const ANGLE = { right: 0, bottom: 90, left: 180, top: -90 } as const;
const SIDES = ['right', 'bottom', 'left', 'top'] as const; // clockwise, a quarter turn each

function arc(r: number, middle: number) {
  const pt = (radius: number, deg: number) => {
    const a = (deg * Math.PI) / 180;
    return `${r + radius * Math.cos(a)} ${r + radius * Math.sin(a)}`;
  };
  const [from, to, outer] = [middle - 42, middle + 42, r - 2];
  return `M${pt(outer, from)} A${outer} ${outer} 0 0 1 ${pt(outer, to)} L${pt(INNER, to)} A${INNER} ${INNER} 0 0 0 ${pt(INNER, from)}Z`;
}

/** The players on the line, with a ring of actions around one of them (docs/design/MobileScore.dc.html). */
export function ScoreField({ line, name, holder, selected, defense, ring, onTap, onSub }: {
  line: string[];
  name: (id: string) => string;
  holder: string | null;
  selected: string | null;
  defense: boolean;
  ring: RingOption[];
  onTap: (id: string) => void;
  onSub: (id: string) => void;
}) {
  const t = useTheme();
  const [{ w, h }, setSize] = useState({ w: 0, h: 0 });
  const onLayout = (e: LayoutChangeEvent) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height });
  const r = ringRadius(w, h, line.length);
  const center = holder ?? selected;
  const at = center && line.includes(center) && ring.length ? spot(line.indexOf(center), line.length, w, h, r) : null;

  return (
    <View style={{ flex: 1 }} onLayout={onLayout}>
      {w > 0 && at && (
        <Pressable
          accessible={false}
          onPress={({ nativeEvent: { locationX, locationY } }) => {
            const [dx, dy] = [locationX - r, locationY - r];
            const far = Math.hypot(dx, dy);
            if (far < INNER - 4 || far > r + 4) return;
            const side = SIDES[(Math.round(Math.atan2(dy, dx) / (Math.PI / 2)) + 4) % 4];
            ring.find((o) => o.at === side)?.onPress();
          }}
          style={{ position: 'absolute', left: at.x - r, top: at.y - r, width: r * 2, height: r * 2 }}
        >
          <Svg width={r * 2} height={r * 2} pointerEvents="none">
            {ring.map((o) => <Path key={o.at} d={arc(r, ANGLE[o.at])} fill={o.good ? t.green : t.surface} stroke={o.good ? t.green : t.muted} strokeWidth={2} />)}
          </Svg>
          {/* Touches are read from the ring's shape above; these carry the labels and are what screen readers press. */}
          {ring.map((o) => {
            const a = (ANGLE[o.at] * Math.PI) / 180;
            const mid = (r + INNER) / 2;
            return (
              <View
                key={o.at}
                pointerEvents="none"
                accessible
                accessibilityRole="button"
                accessibilityLabel={o.label}
                accessibilityActions={[{ name: 'activate' }]}
                onAccessibilityAction={o.onPress}
                style={{ position: 'absolute', left: r + mid * Math.cos(a) - 36, top: r + mid * Math.sin(a) - 22, width: 72, height: 44, alignItems: 'center', justifyContent: 'center' }}
              >
                {/* Upright words on the narrow left and right parts have only the ring's width. */}
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  maxFontSizeMultiplier={1.2}
                  style={{ maxWidth: o.at === 'left' || o.at === 'right' ? r - INNER - 6 : 72, color: o.good ? t.onGreen : t.text, fontWeight: '700', fontSize: 13 }}
                >
                  {o.label}
                </Text>
              </View>
            );
          })}
        </Pressable>
      )}

      {/* After the ring, so on a very small screen a teammate covers the ring and can still be tapped. */}
      {w > 0 && line.map((id, i) => {
        const { x, y } = spot(i, line.length, w, h, r);
        const has = holder === id;
        const on = has || selected === id;
        return (
          <Pressable
            key={id}
            accessibilityRole="button"
            accessibilityLabel={`${name(id)}${has ? ', has the disc' : ''}`}
            accessibilityState={{ selected: on }}
            accessibilityHint={holder && !has ? 'Records a pass. Long press to substitute.' : 'Long press to substitute.'}
            accessibilityActions={[{ name: 'longpress', label: 'Substitute' }]}
            onAccessibilityAction={({ nativeEvent }) => nativeEvent.actionName === 'longpress' && onSub(id)}
            onPress={() => onTap(id)}
            onLongPress={() => onSub(id)}
            style={{
              position: 'absolute', left: x - TOKEN / 2, top: y - TOKEN / 2, width: TOKEN, height: TOKEN, borderRadius: TOKEN / 2,
              alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4,
              backgroundColor: on ? t.orange : defense ? t.surface2 : t.blue,
              borderWidth: on ? 3 : defense ? 2 : 0, borderColor: on ? t.text : t.green,
            }}
          >
            <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} maxFontSizeMultiplier={1.2} style={{ fontWeight: '700', fontSize: 15, color: on ? ON_ORANGE : defense ? t.text : t.onBlue }}>
              {name(id).split(' ')[0]}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
