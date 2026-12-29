import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, Text, View, type TextStyle } from 'react-native';
import { ago, describeEvent, HERO_ORANGE, LIVE_POLL_MS, liveState, newestEvents, nextBatch, ON_ORANGE, phaseText, type GameEvent, type SeasonRules } from '@exo/shared';
import { api } from './session';
import { load as stored, readLog, save } from './store';
import { useTheme } from './theme';
import { useBigText } from './ui';

const white: TextStyle = { color: '#FFFFFF' };

/** The blue-green card at the top of Home. */
export function Hero({ children }: { children: ReactNode }) {
  const t = useTheme();
  return (
    <View
      style={{
        borderRadius: 20, padding: 20, gap: 14, backgroundColor: t.hero[0],
        experimental_backgroundImage: `linear-gradient(135deg, ${t.hero[0]}, ${t.hero[1]})`,
      }}
    >
      {children}
    </View>
  );
}

export function Chip({ label, bg, fg }: { label: string; bg: string; fg: string }) {
  return (
    <View style={{ paddingVertical: 4, paddingHorizontal: 10, borderRadius: 999, backgroundColor: bg }}>
      <Text style={{ color: fg, fontSize: 12, fontWeight: '700' }}>{label}</Text>
    </View>
  );
}

/**
 * A live game's score, kept up to date while the screen is open. `names` also shows the line and latest plays.
 * Read only: what it downloads never goes into this phone's scoring log.
 */
export function LiveCard({
  gameId, them, rules, names, onScore, children,
}: { gameId: string; them: string; rules: SeasonRules; names?: Map<string, string>; onScore?: () => void; children?: ReactNode }) {
  const key = `live:${gameId}`;
  const newest = useCallback(
    (server: GameEvent[] | null) => newestEvents(readLog(gameId), server, stored<GameEvent[]>(key)),
    [gameId, key],
  );
  const [events, setEvents] = useState(() => newest(null));
  const [now, setNow] = useState(() => Date.now());
  const [failed, setFailed] = useState(false);
  const state = events && liveState(events, rules);
  const over = state?.phase === 'final';
  const big = useBigText();

  useFocusEffect(useCallback(() => {
    let busy = false;
    let left = false;
    const poll = async () => {
      if (busy || AppState.currentState !== 'active') return;
      busy = true;
      try {
        const res = await Promise.race([
          api.GET('/v1/games/{id}/events', { params: { path: { id: gameId } } }),
          new Promise<never>((_, reject) => setTimeout(reject, 8000)),
        ]);
        if (!res.data) throw res.error;
        if (left) return;
        save(key, res.data);
        setEvents(newest(res.data as GameEvent[]));
        setFailed(false);
      } catch {
        if (left) return;
        setEvents(newest(null)); // another screen may have saved a newer copy
        setFailed(!nextBatch(readLog(gameId))); // the phone that is scoring has the score
      } finally {
        busy = false;
        if (!left) setNow(Date.now());
      }
    };
    void poll();
    const timer = over ? undefined : setInterval(poll, LIVE_POLL_MS);
    const sub = AppState.addEventListener('change', (s) => s === 'active' && void poll());
    return () => {
      left = true;
      clearInterval(timer);
      sub.remove();
    };
  }, [gameId, key, newest, over]));

  // Lets the screen refresh its box score or schedule after each point.
  const score = state && `${state.us}-${state.them}-${over}`;
  const shown = useRef(score);
  useEffect(() => {
    if (shown.current === score) return;
    const first = shown.current === null;
    shown.current = score;
    if (!first) onScore?.();
  }, [score, onScore]);

  const name = (id?: string) => (id && names?.get(id)) || 'Unknown';
  const last = events?.at(-1);
  return (
    <Hero>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={{ ...white, fontSize: 13, fontWeight: '600' }}>
          {last ? `Last play ${ago(last.clientTs, now)}` : events ? 'Waiting for the first point' : failed ? '' : 'Loading…'}
        </Text>
        <Chip label={over ? 'FINAL' : 'LIVE'} bg={HERO_ORANGE} fg={ON_ORANGE} />
      </View>
      {state ? (
        <View
          accessible
          accessibilityLiveRegion="polite"
          accessibilityLabel={`Us ${state.us}, ${them} ${state.them}. ${over ? '' : `Point ${state.point}, `}${phaseText(state)}`}
          style={{ flexDirection: big ? 'column' : 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}
        >
          <Score name="Us" value={state.us} />
          <Text style={{ ...white, fontSize: 14, textAlign: 'center' }}>{over ? '' : `Pt ${state.point}\n`}{phaseText(state)}</Text>
          <Score name={them} value={state.them} />
        </View>
      ) : (
        events && <Text style={white}>The score can’t be shown: the season’s rules changed after this game started.</Text>
      )}
      {failed && <Text accessibilityRole="alert" style={white}>No signal. {events ? 'This score may be out of date.' : 'The score shows once you’re back online.'}</Text>}
      {names && state && !over && state.phase !== 'between_points' && (
        <Text style={white}><Text style={{ fontWeight: '700' }}>On the field: </Text>{state.line.map(name).join(', ')}</Text>
      )}
      {names && state && last && (
        <View style={{ gap: 4 }}>
          {events!.slice(-8).reverse().map((e) => <Text key={e.id} style={white}>{describeEvent(e, name)}</Text>)}
        </View>
      )}
      {children}
    </Hero>
  );
}

function Score({ name, value }: { name: string; value: number }) {
  return (
    <View style={{ alignItems: 'center', flexShrink: 1 }}>
      <Text numberOfLines={2} style={{ ...white, fontSize: 13, textAlign: 'center' }}>{name}</Text>
      <Text maxFontSizeMultiplier={1.5} style={{ ...white, fontWeight: '700', fontVariant: ['tabular-nums'], fontSize: 52, lineHeight: 56 }}>{value}</Text>
    </View>
  );
}
