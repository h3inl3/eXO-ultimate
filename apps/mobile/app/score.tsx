/**
 * Live stat-keeping, built on the shared state machine. Works with no signal: every tap is saved on
 * the phone, then uploaded when it can be.
 *
 * Offense: the disc holder's radial is always open; tapping a teammate = pass.
 * Defense: tap a player for D / Callahan; Opp turnover / Opp scores buttons.
 * Loose disc (after receive, D or opp turnover): tap whoever picks it up.
 * Long-press a player for an injury sub.
 */
import * as Crypto from 'expo-crypto';
import * as Haptics from 'expo-haptics';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  abbaMajority, append, applyEvent, computeGameStats, IllegalEventError, initialState, legalEvents, nextBatch, replay, undoLast,
  type EventType, type GameEvent, type ScoringState, type SeasonRules, type Side,
} from '@exo/shared';
import { api, isStaff, useSession } from '../src/session';
import { cachedSeason, deviceId, readLog, save, writeLog, type SeasonData } from '../src/store';
import { useTheme } from '../src/theme';
import { Button, Choice, Notice, apiError } from '../src/ui';
import { refresh, syncGame, adoptServerCopy, type SyncStatus } from '../src/sync';

/** Fixed on-screen spots (normalized) so the scorer builds muscle memory. */
const SPOTS: Array<[number, number]> = [
  [0.22, 0.28], [0.5, 0.2], [0.78, 0.28], [0.18, 0.72], [0.4, 0.62], [0.62, 0.72], [0.84, 0.64],
];
const TOKEN = 64;
const R = 78;
const W = 80;
const H = 60;

type RadialOption = { label: string; type: EventType; dx: number; dy: number; color: string; data?: GameEvent['data'] };
const RADIAL: Record<'offense' | 'defense' | 'pulling', RadialOption[]> = {
  offense: [
    { label: 'Throwaway', type: 'throwaway', dx: 0, dy: -R, color: '#d1242f' },
    { label: 'Goal', type: 'goal', dx: R, dy: 0, color: '#1a7f37' },
    { label: 'Drop', type: 'drop', dx: 0, dy: R, color: '#d1242f' },
    { label: 'Timeout', type: 'timeout', dx: -R, dy: 0, color: '#6e7781', data: { team: 'us' } },
    { label: 'Stall', type: 'stall', dx: -R, dy: R, color: '#bc4c00' },
  ],
  defense: [
    { label: 'D', type: 'd_block', dx: 0, dy: -R, color: '#1a7f37' },
    { label: 'Callahan', type: 'callahan', dx: R, dy: 0, color: '#8250df' },
  ],
  pulling: [
    { label: 'In', type: 'pull', dx: 0, dy: -R, color: '#1a7f37', data: { pullResult: 'in' } },
    { label: 'Out', type: 'pull', dx: R, dy: 0, color: '#d1242f', data: { pullResult: 'out' } },
    { label: 'Brick', type: 'pull', dx: -R, dy: 0, color: '#bc4c00', data: { pullResult: 'brick' } },
  ],
};

/** Spots around a player, for a radial button whose usual one is off the field or busy. */
const SPARE: Array<[number, number]> = [
  [0, -R], [R, 0], [0, R], [-R, 0], [R, R], [-R, R], [R, -R], [-R, -R],
  [R * 2.1, 0], [-R * 2.1, 0], [R * 2.1, R], [-R * 2.1, R], [R * 2.1, -R], [-R * 2.1, -R],
];

type Point = { left: number; top: number };

/** Top-left corner for each button: on the field, clear of the other buttons, hiding as few teammates as possible. */
// shortcut: no mobile test runner, so only checked by eye on one simulator; add a test when the app gets one.
function placeRadial(options: RadialOption[], at: Point, others: Point[], w: number, h: number) {
  const taken: Array<[number, number]> = [];
  return options.map((o) => {
    const hides = ([dx, dy]: [number, number]) =>
      others.filter((p) => Math.abs(p.left - at.left - dx) < (W + TOKEN) / 2 - 12 && Math.abs(p.top - at.top - dy) < (H + TOKEN) / 2 - 12).length;
    const free = [[o.dx, o.dy] as [number, number], ...SPARE].filter(
      ([dx, dy]) =>
        at.left + dx >= W / 2 && at.left + dx <= w - W / 2 && at.top + dy >= H / 2 && at.top + dy <= h - H / 2 &&
        !taken.some(([a, b]) => Math.abs(a - dx) < R - 2 && Math.abs(b - dy) < H),
    );
    // Ties go to the earliest, so the usual spot wins and layouts repeat from point to point.
    const [dx, dy] = free.sort((a, b) => hides(a) - hides(b))[0] ?? [o.dx, o.dy];
    taken.push([dx, dy]);
    return { ...o, left: at.left + dx - W / 2, top: at.top + dy - H / 2 };
  });
}

export default function ScoreScreen() {
  const { seasonId, gameId } = useLocalSearchParams<{ seasonId: string; gameId: string }>();
  const [season, setSeason] = useState(() => cachedSeason(seasonId));
  if (!season) return <View style={{ padding: 20 }}><Notice>Open the Games tab with signal once to download this season.</Notice></View>;
  const saveSeason = (next: SeasonData) => {
    save(`season:${seasonId}`, next);
    setSeason(next);
  };
  return <Scoring seasonId={seasonId} gameId={gameId} season={season} saveSeason={saveSeason} />;
}

function Scoring({ seasonId, gameId, season, saveSeason }: { seasonId: string; gameId: string; season: SeasonData; saveSeason: (s: SeasonData) => void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { team } = useSession();
  const rules = season.rules as SeasonRules;
  const opponent = season.games.find((g) => g.id === gameId)?.opponent ?? 'Them';
  const players = useMemo(() => new Map(season.players.map((p) => [p.id, p])), [season]);
  const name = (id?: string) => (id ? players.get(id)?.name ?? '?' : '?');
  // The season roster; the whole active team if nobody has filled it in.
  const pool = useMemo(() => {
    const onSeason = new Set(season.roster.map((r) => r.playerId));
    return season.players
      .filter((p) => (onSeason.size ? onSeason.has(p.id) : p.active))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [season]);

  // The phone's storage is the source of truth: uploads update it too.
  const [log, setLog] = useState(() => readLog(gameId));
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [subOut, setSubOut] = useState<string | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  // No taps until the server's events have been checked: one on top of a stale log could not upload.
  const [loaded, setLoaded] = useState(false);
  const reread = useCallback(() => setLog(readLog(gameId)), [gameId]);

  const sync = useCallback(async () => {
    const result = await syncGame(gameId);
    setStatus(result);
    reread();
  }, [gameId, reread]);

  useEffect(() => {
    refresh(gameId).then(() => {
      reread();
      setLoaded(true);
    });
    const timer = setInterval(sync, 15_000); // retries after losing signal
    return () => {
      clearInterval(timer);
      void syncGame(gameId);
    };
  }, [gameId, reread, sync]);
  useEffect(() => {
    const timer = setTimeout(sync, 2000); // shortly after the scorer stops tapping
    return () => clearTimeout(timer);
  }, [log.events.length, log.undone.length, sync]);

  const { state, broken } = useMemo((): { state: ScoringState; broken: boolean } => {
    try {
      return { state: replay(log.events, rules), broken: false };
    } catch {
      return { state: initialState(), broken: true };
    }
  }, [log.events, rules]);
  const legal = legalEvents(state);
  const waiting = nextBatch(log);

  function done() {
    setError(null);
    setSelected(null);
    setSubOut(null);
    reread();
  }

  function record(type: EventType, extra: Partial<GameEvent> = {}) {
    const current = readLog(gameId);
    const e: GameEvent = {
      id: Crypto.randomUUID(), gameId, seq: current.events.length, type,
      clientTs: new Date().toISOString(), deviceId: deviceId(), ...extra,
    };
    try {
      applyEvent(replay(current.events, rules), e, rules); // the log it is appended to, not the last render
      writeLog(gameId, append(current, e));
      void Haptics.impactAsync();
      done();
    } catch (err) {
      setError(err instanceof IllegalEventError ? err.message : String(err));
    }
  }

  function undo() {
    writeLog(gameId, undoLast(readLog(gameId)));
    void Haptics.impactAsync();
    done();
  }

  function discardLocal(takeOver: boolean) {
    Alert.alert(
      takeOver ? 'Take over scoring?' : 'Use the server copy?',
      'This phone’s copy of the game is replaced by what is on the server. Events that never uploaded are lost.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Replace',
          style: 'destructive',
          onPress: async () => {
            const failed = await adoptServerCopy(gameId, takeOver);
            setStatus(failed ? { kind: 'problem', message: failed } : { kind: 'synced' });
            done();
          },
        },
      ],
    );
  }

  const endGame = () =>
    Alert.alert('End the game?', `Final score ${state.us}–${state.them}. Undo reopens it.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'End game', onPress: () => record('end') },
    ]);

  function tapPlayer(id: string) {
    if (subOut) return setSubOut(null);
    if (state.phase === 'offense') {
      if (state.holder === null) return record('pickup', { actor: id });
      if (state.holder !== id) return record('pass', { actor: state.holder, receiver: id });
      return;
    }
    setSelected(selected === id ? null : id); // defender or puller
  }

  const radialFor = state.phase === 'offense' ? state.holder : state.phase === 'defense' || state.phase === 'pulling' ? selected : null;
  const radial = state.phase === 'offense' || state.phase === 'defense' || state.phase === 'pulling' ? RADIAL[state.phase] : [];

  const onLayout = (e: LayoutChangeEvent) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height });
  const spot = (id: string) => {
    const [x, y] = SPOTS[state.line.indexOf(id)] ?? [0.5, 0.5];
    return { left: x * size.w, top: y * size.h };
  };
  const buttons = radialFor && size.w > 0
    ? placeRadial(radial.filter((o) => legal.includes(o.type)), spot(radialFor), state.line.filter((id) => id !== radialFor).map(spot), size.w, size.h)
    : [];

  const phaseLabel =
    state.phase === 'offense' ? (state.holder ? 'OFFENSE' : 'OFFENSE · tap who picks up')
    : state.phase === 'defense' ? 'DEFENSE'
    : state.phase === 'pulling' ? 'PULL · tap the puller'
    : state.phase === 'final' ? 'FINAL' : 'LINE UP';

  const syncLabel =
    status?.kind === 'taken' ? 'Another device is scoring this game. Nothing from this phone is uploading.'
    : status?.kind === 'problem' ? `Not uploading: ${status.message}`
    : !waiting ? 'Uploaded'
    : status?.kind === 'offline' ? 'No signal, saved'
    : 'Saved on this phone';

  const last = log.events.slice(-3).reverse().map((e) => describe(e, name)).join('  ·  ') || '—';
  const sides = { paddingLeft: insets.left + 12, paddingRight: insets.right + 12 };

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      {/* Own header: in landscape the field needs the height a navigation bar would take. */}
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ ...sides, flexDirection: 'row', alignItems: 'center', paddingTop: insets.top + 6, paddingBottom: 6, gap: 8, backgroundColor: '#0d1117' }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back to games" onPress={() => router.back()} style={{ minWidth: 44, minHeight: H, justifyContent: 'center' }}>
          <Text style={{ color: 'white', fontSize: 32 }}>‹</Text>
        </Pressable>
        <Text accessibilityLabel={`Us ${state.us}, ${opponent} ${state.them}`} style={{ color: 'white', fontSize: 22, fontWeight: '700' }}>US {state.us}–{state.them} THEM</Text>
        <View style={{ flex: 1 }}>
          <Text numberOfLines={3} style={{ color: '#c9d1d9' }}>Pt {state.point} · {phaseLabel}</Text>
          <Text accessibilityRole="alert" numberOfLines={2} style={{ color: '#8b949e', fontSize: 12 }}>{syncLabel}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          disabled={!loaded || log.events.length === 0}
          onPress={undo}
          style={{ backgroundColor: '#30363d', paddingHorizontal: 20, minHeight: H, justifyContent: 'center', borderRadius: 8, opacity: log.events.length ? 1 : 0.4 }}
        >
          <Text style={{ color: 'white', fontWeight: '700' }}>UNDO</Text>
        </Pressable>
      </View>

      {(status?.kind === 'taken' || status?.kind === 'problem' || broken) && (
        <View style={{ ...sides, flexDirection: 'row', justifyContent: 'flex-end', gap: 8, paddingTop: 6 }}>
          {status?.kind === 'taken' && isStaff(team!.role) && <Button label="Take over" onPress={() => discardLocal(true)} />}
          {(status?.kind === 'problem' || broken) && <Button label="Use server copy" onPress={() => discardLocal(false)} />}
        </View>
      )}

      {!loaded ? (
        <View style={{ flex: 1, ...sides, paddingTop: 20 }}><Notice>Loading game…</Notice></View>
      ) : broken ? (
        <View style={{ ...sides, paddingTop: 20 }}><Notice>This phone’s copy of the game no longer matches the season rules.</Notice></View>
      ) : state.phase === 'between_points' ? (
        state.halftimeDue ? (
          <View style={{ flex: 1, justifyContent: 'center', gap: 12, ...sides }}>
            <Button label="Halftime" primary onPress={() => record('half')} />
            <Button label="End game" onPress={endGame} />
          </View>
        ) : (
          <LinePicker
            key={state.point}
            seasonId={seasonId}
            season={season}
            saveSeason={saveSeason}
            state={state}
            events={log.events}
            pool={pool}
            onStart={(line, startOn) => record('point_start', { data: { line, startOn } })}
            onTimeout={() => record('timeout', { data: { team: 'us' } })}
            onEnd={endGame}
          />
        )
      ) : state.phase === 'final' ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: t.text, fontSize: 32, fontWeight: '800' }}>Final {state.us}–{state.them}</Text>
        </View>
      ) : (
        <View style={{ flex: 1, margin: 12, borderRadius: 16, backgroundColor: '#2da44e22' }} onLayout={onLayout}>
          {size.w > 0 && state.line.map((id) => {
            const pos = spot(id);
            const isHolder = state.holder === id;
            const isSel = selected === id;
            return (
              <Pressable
                key={id}
                accessibilityRole="button"
                accessibilityLabel={name(id)}
                accessibilityHint="Long press to substitute"
                onPress={() => tapPlayer(id)}
                onLongPress={() => setSubOut(id)}
                style={{
                  position: 'absolute', left: pos.left - TOKEN / 2, top: pos.top - TOKEN / 2,
                  width: TOKEN, height: TOKEN, borderRadius: TOKEN / 2,
                  backgroundColor: isHolder ? '#1f6feb' : isSel ? '#8250df' : 'white',
                  borderWidth: 2, borderColor: '#0d1117', alignItems: 'center', justifyContent: 'center',
                }}
              >
                <Text numberOfLines={1} style={{ fontWeight: '700', color: isHolder || isSel ? 'white' : '#0d1117' }}>
                  {name(id).split(' ')[0]}{isHolder ? ' •' : ''}
                </Text>
              </Pressable>
            );
          })}

          {!subOut && buttons.map((o) => (
            <Pressable
              key={o.label}
              accessibilityRole="button"
              onPress={() => record(o.type, o.type === 'timeout' ? { data: o.data } : { actor: radialFor!, data: o.data })}
              style={{
                position: 'absolute', left: o.left, top: o.top,
                width: W, height: H, borderRadius: 20, backgroundColor: o.color,
                alignItems: 'center', justifyContent: 'center', zIndex: 10,
              }}
            >
              <Text style={{ color: 'white', fontWeight: '700', fontSize: 13 }}>{o.label}</Text>
            </Pressable>
          ))}

          {subOut && (
            <ScrollView style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: t.bg, zIndex: 20 }} contentContainerStyle={{ padding: 12, gap: 8 }}>
              <Text style={{ color: t.text, fontWeight: '700' }}>Injury sub for {name(subOut)}</Text>
              {pool.filter((p) => !state.line.includes(p.id)).map((p) => (
                <Button key={p.id} label={p.name} onPress={() => record('injury_sub', { actor: subOut, receiver: p.id })} />
              ))}
              <Button label="Cancel" onPress={() => setSubOut(null)} />
            </ScrollView>
          )}
        </View>
      )}

      {loaded && state.phase === 'defense' && (
        <View style={{ ...sides, flexDirection: 'row', gap: 12 }}>
          <View style={{ flex: 1 }}><Button label="Opp turnover" onPress={() => record('opp_turnover')} /></View>
          <View style={{ flex: 1 }}><Button label="Opp scores" onPress={() => record('opp_goal')} /></View>
        </View>
      )}
      {error && <View style={sides}><Notice>{error}</Notice></View>}
      <Text numberOfLines={1} style={{ ...sides, color: t.muted, paddingTop: 8, paddingBottom: insets.bottom + 8 }}>Last: {last}</Text>
    </View>
  );
}

/** Chooses who plays the next point: a preset line, or player by player. */
function LinePicker({ seasonId, season, saveSeason, state, events, pool, onStart, onTimeout, onEnd }: {
  seasonId: string;
  season: SeasonData;
  saveSeason: (s: SeasonData) => void;
  state: ScoringState;
  events: GameEvent[];
  pool: SeasonData['players'];
  onStart: (line: string[], startOn: Side) => void;
  onTimeout: () => void;
  onEnd: () => void;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { team } = useSession();
  const rules = season.rules as SeasonRules;
  const size = rules.playersOnField;
  const inPool = (ids: string[]) => ids.filter((id) => pool.some((p) => p.id === id)).slice(0, size);
  const presetFor = (side: Side) => season.lines.find((l) => l.kind === side);

  const [firstSide, setFirstSide] = useState<Side>('O');
  const side = state.nextStartOn ?? firstSide;
  const [picked, setPicked] = useState(() => inPool(presetFor(side)?.playerIds ?? state.line));
  const [message, setMessage] = useState<string | null>(null);
  const played = useMemo(() => computeGameStats(events, rules).players, [events, rules]);

  const count = (g: 'MMP' | 'FMP') => pool.filter((p) => picked.includes(p.id) && p.genderMatch === g).length;
  let ratio: string | null = null;
  if (team!.division === 'mixed' && rules.ratioRule.kind !== 'none') {
    ratio = `Picked ${count('FMP')} FMP, ${count('MMP')} MMP`;
    if (rules.ratioRule.kind === 'abba') {
      const major = abbaMajority(state.point, rules.ratioRule.first);
      const need = Math.ceil(size / 2);
      const ok = count(major) === need && count(major === 'FMP' ? 'MMP' : 'FMP') === size - need;
      ratio = `${ok ? '✓' : 'Check ratio:'} point needs ${need} ${major}, ${size - need} ${major === 'FMP' ? 'MMP' : 'FMP'}. ${ratio}`;
    }
  }

  const savePreset = async () => {
    const preset = { name: `${side} line`, kind: side, playerIds: picked };
    const lines = [...season.lines.filter((l) => l.name !== preset.name).map(({ id: _, ...l }) => ({ ...l, playerIds: l.playerIds.filter((id) => season.players.some((p) => p.id === id)) })), preset];
    try {
      const res = await api.PUT('/v1/seasons/{id}/lines', { params: { path: { id: seasonId } }, body: { lines } });
      if (!res.data) return setMessage(apiError(res.error));
      saveSeason({ ...season, lines: res.data });
      setMessage(`Saved as the ${side} line.`);
    } catch {
      setMessage('No signal. The line was not saved.');
    }
  };

  const toggle = (id: string) => setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingVertical: 12, paddingLeft: insets.left + 12, paddingRight: insets.right + 12, gap: 12 }}>
      {state.nextStartOn === null && (
        <Choice
          label="First point"
          options={[['O', 'Receiving (O)'], ['D', 'Pulling (D)']] as const}
          value={firstSide}
          onChange={(v) => {
            setFirstSide(v);
            const preset = presetFor(v);
            if (preset) setPicked(inPool(preset.playerIds));
          }}
        />
      )}
      {season.lines.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {season.lines.map((l) => <Button key={l.id} label={l.name} onPress={() => setPicked(inPool(l.playerIds))} />)}
        </View>
      )}
      <Text style={{ color: t.text, fontWeight: '700' }}>{picked.length} of {size} picked</Text>
      {ratio && <Text style={{ color: t.text }}>{ratio}</Text>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {pool.map((p) => {
          const on = picked.includes(p.id);
          return (
            <Pressable
              key={p.id}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              onPress={() => toggle(p.id)}
              style={{ minHeight: H, minWidth: 120, paddingHorizontal: 12, justifyContent: 'center', borderRadius: 12, borderWidth: on ? 2 : 1, borderColor: on ? t.link : t.line, backgroundColor: on ? t.chipBlue : t.surface }}
            >
              <Text style={{ color: t.text, fontWeight: '700' }}>{on ? '✓ ' : ''}{p.name}</Text>
              <Text style={{ color: t.muted, fontSize: 12 }}>{p.genderMatch ? `${p.genderMatch} · ` : ''}{played[p.id]?.pointsPlayed ?? 0} pts</Text>
            </Pressable>
          );
        })}
      </View>
      {pool.length < size && <Notice>The roster has fewer than {size} players. Add more before scoring.</Notice>}
      {/* Roster order, not tap order, so players keep their spots from point to point. */}
      <Button
        label={`Start point ${state.point} on ${side}`}
        primary
        disabled={picked.length !== size}
        onPress={() => onStart(pool.filter((p) => picked.includes(p.id)).map((p) => p.id), side)}
      />
      {isStaff(team!.role) && <Button label={`Save as ${side} line`} disabled={!picked.length} onPress={savePreset} />}
      {message && <Notice>{message}</Notice>}
      <Button label="Timeout" onPress={onTimeout} />
      {events.length > 0 && <Button label="End game" onPress={onEnd} />}
    </ScrollView>
  );
}

function describe(e: GameEvent, n: (id?: string) => string): string {
  switch (e.type) {
    case 'point_start': return `Point start (${e.data?.startOn ?? 'next'})`;
    case 'pass': return `${n(e.actor)} → ${n(e.receiver)}`;
    case 'pickup': return `Pickup ${n(e.actor)}`;
    case 'pull': return `Pull (${n(e.actor)}) ${e.data?.pullResult ?? ''}`;
    case 'goal': return `GOAL ${n(e.actor)}`;
    case 'd_block': return `D ${n(e.actor)}`;
    case 'opp_goal': return 'Opponent scores';
    case 'opp_turnover': return 'Opponent turnover';
    case 'injury_sub': return `${n(e.receiver)} in for ${n(e.actor)}`;
    default: return `${e.type.replace('_', ' ')}${e.actor ? ` ${n(e.actor)}` : ''}`;
  }
}
