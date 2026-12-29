/**
 * Live stat-keeping, built on the shared state machine. Works with no signal: every tap is saved on
 * the phone, then uploaded when it can be.
 *
 * Offense: the disc holder's ring is always open; tapping a teammate = pass.
 * Defense: tap a player for D / Callahan; Opp turnover / Opp scores buttons.
 * Loose disc (after receive, D or opp turnover): tap whoever picks it up.
 * Long-press a player for an injury sub.
 */
import { Ionicons } from '@expo/vector-icons';
import * as Crypto from 'expo-crypto';
import * as Haptics from 'expo-haptics';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  abbaMajority, append, applyEvent, computeGameStats, describeEvent, IllegalEventError, initialState, legalEvents, nextBatch, replay, undoLast,
  type EventType, type GameEvent, type ScoringState, type SeasonRules, type Side,
} from '@exo/shared';
import { ScoreField, type RingOption } from '../src/ScoreField';
import { api, isStaff, useSession } from '../src/session';
import { cachedSeason, deviceId, readLog, save, writeLog, type SeasonData } from '../src/store';
import { useTheme } from '../src/theme';
import { Button, Menu, Choice, Notice, apiError } from '../src/ui';
import { refresh, syncGame, adoptServerCopy, type SyncStatus } from '../src/sync';

type Action = Omit<RingOption, 'onPress'> & { type: EventType; data?: GameEvent['data'] };
const RING: Partial<Record<ScoringState['phase'], Action[]>> = {
  offense: [
    { label: 'Throwaway', at: 'top', type: 'throwaway' },
    { label: 'Goal', at: 'right', type: 'goal', good: true },
    { label: 'Drop', at: 'bottom', type: 'drop' },
    { label: 'Stall', at: 'left', type: 'stall' },
  ],
  defense: [
    { label: 'D', at: 'top', type: 'd_block', good: true },
    { label: 'Callahan', at: 'bottom', type: 'callahan', good: true },
  ],
  pulling: [
    { label: 'In', at: 'top', type: 'pull', good: true, data: { pullResult: 'in' } },
    { label: 'Out', at: 'right', type: 'pull', data: { pullResult: 'out' } },
    { label: 'Brick', at: 'left', type: 'pull', data: { pullResult: 'brick' } },
  ],
};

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
  const win = useWindowDimensions();
  const wide = win.width > win.height;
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
  const [showProblem, setShowProblem] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [subOut, setSubOut] = useState<string | null>(null);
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

  const center = state.phase === 'offense' ? state.holder : selected;
  const ring = center
    ? (RING[state.phase] ?? []).filter((o) => legal.includes(o.type)).map(({ type, data, ...o }) => ({ ...o, onPress: () => record(type, { actor: center, data }) }))
    : [];

  const phaseLabel =
    state.phase === 'offense' ? (state.holder ? 'OFFENSE' : 'OFFENSE · tap who picks up')
    : state.phase === 'defense' ? 'DEFENSE'
    : state.phase === 'pulling' ? 'PULL · tap the puller'
    : state.phase === 'final' ? 'FINAL' : 'LINE UP';

  // Long, and the scorer has to act on it, so it gets its own line instead of the bar's.
  const problem =
    status?.kind === 'taken' ? 'Another device is scoring this game. Nothing from this phone is uploading.'
    : status?.kind === 'problem' ? `Not uploading: ${status.message}` : null;
  const syncLabel =
    problem ? 'Not uploading'
    : !waiting ? 'Uploaded'
    : status?.kind === 'offline' ? 'No signal, saved'
    : 'Saved on this phone';

  const last = log.events.slice(-3).reverse().map((e) => describeEvent(e, name));
  const fixes = [
    ...(status?.kind === 'taken' && isStaff(team!.role) ? [{ label: 'Take over', onPress: () => discardLocal(true) }] : []),
    ...(status?.kind === 'problem' || broken ? [{ label: 'Use server copy', onPress: () => discardLocal(false) }] : []),
  ];
  // While players are on the field a problem is a line in space already kept for text: a banner would move them mid-tap.
  const onField = loaded && !broken && ['pulling', 'offense', 'defense'].includes(state.phase);
  const info = (
    <>
      <Text numberOfLines={1} maxFontSizeMultiplier={1.4} style={{ color: t.text, flexShrink: 1 }}>Pt {state.point} · {phaseLabel}</Text>
      <Text accessibilityLiveRegion="polite" numberOfLines={1} maxFontSizeMultiplier={1.4} style={{ color: t.muted, fontSize: 12 }}>{syncLabel}</Text>
    </>
  );
  const sides = { paddingLeft: insets.left + 12, paddingRight: insets.right + 12 };

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      {/* Own header: in landscape the field needs the height a navigation bar would take. Nothing in it wraps, so the field never changes size. */}
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ ...sides, paddingTop: insets.top + 6, paddingBottom: 6, gap: 4, backgroundColor: t.surface, borderBottomWidth: 1, borderBottomColor: t.line }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back to games" onPress={() => router.back()} style={{ minWidth: 44, minHeight: 48, justifyContent: 'center' }}>
            <Ionicons name="chevron-back" size={28} color={t.link} />
          </Pressable>
          <Text
            numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.3}
            accessibilityLabel={`Us ${state.us}, ${opponent} ${state.them}`}
            style={{ flexShrink: 1, color: t.text, fontSize: 22, fontWeight: '700', fontVariant: ['tabular-nums'] }}
          >
            US {state.us}–{state.them} THEM
          </Text>
          {wide ? <View style={{ flex: 1 }}>{info}</View> : <View style={{ flexGrow: 1 }} />}
          <BarButton label="Timeout" disabled={!loaded || broken || !legal.includes('timeout')} onPress={() => record('timeout', { data: { team: 'us' } })} />
          <BarButton label="Undo" disabled={!loaded || log.events.length === 0} onPress={undo} />
        </View>
        {!wide && <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>{info}</View>}
      </View>

      {(problem || broken) && !onField && (
        <View style={{ ...sides, gap: 8, paddingTop: 6 }}>
          {problem && <Notice>{problem}</Notice>}
          {fixes.map((f) => <Button key={f.label} {...f} />)}
        </View>
      )}
      {problem && showProblem && <Menu title="Not uploading" message={problem} items={fixes} onClose={() => setShowProblem(false)} />}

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
            onEnd={endGame}
          />
        )
      ) : state.phase === 'final' ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: t.text, fontSize: 32, fontWeight: '800' }}>Final {state.us}–{state.them}</Text>
        </View>
      ) : (
        <View style={{ flex: 1, ...sides, paddingTop: 8, paddingBottom: insets.bottom + 8, gap: 8, flexDirection: wide ? 'row' : 'column' }}>
          <View style={{ flex: 1 }}>
            <ScoreField
              line={state.line}
              name={name}
              holder={state.phase === 'offense' ? state.holder : null}
              selected={selected}
              defense={state.phase === 'defense'}
              ring={ring}
              onTap={tapPlayer}
              onSub={setSubOut}
            />
            {subOut && (
              <ScrollView accessibilityViewIsModal style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: t.bg }} contentContainerStyle={{ padding: 12, gap: 8 }}>
                <Text style={{ color: t.text, fontWeight: '700' }}>Injury sub for {name(subOut)}</Text>
                {pool.filter((p) => !state.line.includes(p.id)).map((p) => (
                  <Button key={p.id} label={p.name} onPress={() => record('injury_sub', { actor: subOut, receiver: p.id })} />
                ))}
                <Button label="Cancel" onPress={() => setSubOut(null)} />
              </ScrollView>
            )}
          </View>
          {/* The same size in every phase, buttons or not, so players stay where they are. */}
          <View style={wide ? { width: 160, gap: 8 } : { gap: 8 }}>
            <View style={wide ? { flex: 1, overflow: 'hidden' } : { height: 44 * Math.max(1, Math.min(win.fontScale, 1.5)), overflow: 'hidden' }}>
              {error ? <Notice>{error}</Notice> : problem ? (
                <Pressable accessibilityRole="button" onPress={() => setShowProblem(true)} style={{ minHeight: 44, justifyContent: 'center' }}>
                  <Text accessibilityRole="alert" numberOfLines={wide ? 3 : 1} adjustsFontSizeToFit maxFontSizeMultiplier={1.5} style={{ color: t.link, fontSize: 15, fontWeight: '700' }}>Not uploading. See what to do</Text>
                </Pressable>
              ) : (
                <Text numberOfLines={wide ? 7 : 2} maxFontSizeMultiplier={1.5} style={{ color: t.muted }}>Last: {last.join(wide ? '\n' : '  ·  ') || '—'}</Text>
              )}
            </View>
            <View style={{ flexDirection: wide ? 'column' : 'row', gap: 8, height: wide ? 112 : 52 }}>
              {state.phase === 'defense' && (
                <>
                  <View style={wide ? undefined : { flex: 1 }}><Button fixed label="Opp turnover" onPress={() => record('opp_turnover')} /></View>
                  <View style={wide ? undefined : { flex: 1 }}><Button fixed label="Opp scores" onPress={() => record('opp_goal')} /></View>
                </>
              )}
            </View>
          </View>
        </View>
      )}
      {loaded && !broken && (state.phase === 'between_points' || state.phase === 'final') && (
        <View style={{ ...sides, paddingTop: 8, paddingBottom: insets.bottom + 8 }}>
          {error ? <Notice>{error}</Notice> : <Text numberOfLines={2} maxFontSizeMultiplier={1.5} style={{ color: t.muted }}>Last: {last.join('  ·  ') || '—'}</Text>}
        </View>
      )}
    </View>
  );
}

/** A button in the top bar, whose height is fixed. */
function BarButton({ label, disabled, onPress }: { label: string; disabled: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({ minHeight: 48, paddingHorizontal: 12, justifyContent: 'center', borderRadius: 12, borderWidth: 1.5, borderColor: t.line, opacity: disabled ? 0.4 : pressed ? 0.7 : 1 })}
    >
      <Text maxFontSizeMultiplier={1.2} style={{ color: t.text, fontWeight: '700' }}>{label}</Text>
    </Pressable>
  );
}

/** Chooses who plays the next point: a preset line, or player by player. */
function LinePicker({ seasonId, season, saveSeason, state, events, pool, onStart, onEnd }: {
  seasonId: string;
  season: SeasonData;
  saveSeason: (s: SeasonData) => void;
  state: ScoringState;
  events: GameEvent[];
  pool: SeasonData['players'];
  onStart: (line: string[], startOn: Side) => void;
  onEnd: () => void;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { team } = useSession();
  const win = useWindowDimensions();
  const columns = Math.max(1, Math.floor((win.width - insets.left - insets.right - 16) / (170 * Math.min(win.fontScale, 2))));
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
  // Two short lines that keep their length as players are picked, so the names below don't move.
  let counts = '';
  let need: string | null = null;
  if (team!.division === 'mixed' && rules.ratioRule.kind !== 'none') {
    counts = ` · ${count('FMP')} FMP, ${count('MMP')} MMP`;
    if (rules.ratioRule.kind === 'abba') {
      const major = abbaMajority(state.point, rules.ratioRule.first);
      const minor = major === 'FMP' ? 'MMP' : 'FMP';
      const most = Math.ceil(size / 2);
      const ok = count(major) === most && count(minor) === size - most;
      need = `Needs ${most} ${major}, ${size - most} ${minor}${ok ? ' ✓' : ''}`;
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
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingTop: 12, paddingBottom: 12, paddingLeft: insets.left + 12, paddingRight: insets.right + 12, gap: 12 }}>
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
      <Text style={{ color: t.text, fontWeight: '700' }}>{picked.length} of {size} picked{counts}</Text>
      {need && <Text style={{ color: t.text }}>{need}</Text>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', margin: -4 }}>
        {pool.map((p) => {
          const on = picked.includes(p.id);
          return (
            <View key={p.id} style={{ width: `${100 / columns}%`, padding: 4 }}>
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                accessibilityLabel={`${p.name}, ${p.genderMatch ? `${p.genderMatch}, ` : ''}${played[p.id]?.pointsPlayed ?? 0} points played`}
                onPress={() => toggle(p.id)}
                style={{ flex: 1, minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 12, borderWidth: 2, borderColor: on ? t.link : t.line, backgroundColor: on ? t.chipBlue : t.surface }}
              >
                <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={22} color={on ? t.link : t.muted} />
                <View style={{ flex: 1 }}>
                  <Text style={{ color: t.text, fontWeight: '700' }}>{p.name}</Text>
                  <Text style={{ color: t.muted, fontSize: 12 }}>{p.genderMatch ? `${p.genderMatch} · ` : ''}{played[p.id]?.pointsPlayed ?? 0} pts</Text>
                </View>
              </Pressable>
            </View>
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
      {events.length > 0 && <Button label="End game" onPress={onEnd} />}
    </ScrollView>
  );
}
