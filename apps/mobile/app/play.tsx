import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Alert, ScrollView, Text, View, useWindowDimensions, type GestureResponderEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  addToken, dropDisc, emptyDiagram, HELD_DISC_OFFSET, hitTest, interpolate, moveToken, nextFrame, PLAY_KINDS, PLAY_LIMITS, removeToken,
  renameToken, setPath, type Frame, type Path, type PlayDiagram, type PlayKind,
} from '@exo/shared';
import { describe, H, PlayField, W } from '../src/PlayField';
import { api, isStaff, useSession } from '../src/session';
import { cachedPlay, cachePlay, draftKey, forget, load as stored, save as store, type Play, type PlayDraft } from '../src/store';
import { useTheme } from '../src/theme';
import { Button, Choice, Field, Loading, Notice, apiError } from '../src/ui';

const TOOLS = [['move', 'Move'], ['cut', 'Cut'], ['throw', 'Throw'], ['erase', 'Erase']] as const;
type Tool = (typeof TOOLS)[number][0];
const HINT: Record<Tool, string> = {
  move: 'Drag players and the disc. Drop the disc on a player to give it to them. Tap a player to rename them.',
  cut: 'Drag from a player to draw their cut. It snaps to a straight line, a curve or a V.',
  throw: 'Drag from the thrower to where the disc goes. It snaps to a straight line, a curve or a V.',
  erase: 'Tap a player to remove them from every step, or a line to remove it.',
};
const KINDS = Object.entries(PLAY_KINDS) as Array<[PlayKind, string]>;
const NUDGE = { up: [0, -0.04], down: [0, 0.04], left: [-0.04, 0], right: [0.04, 0] } as const;
const STEP_MS = 1200;

const fromPlay = (p: Play): PlayDraft => ({ version: p.version, name: p.name, kind: p.kind, tagText: p.tags.join(', '), diagram: p.diagram });

/** Opens the unsaved copy if there is one, else the play saved on the phone while a newer one is fetched. */
export default function PlayScreen() {
  const { id, fresh } = useLocalSearchParams<{ id: string; fresh?: string }>();
  const { team } = useSession();
  const key = draftKey(team!.id, id);
  const [play, setPlay] = useState<PlayDraft | null>(() => {
    const cached = cachedPlay(id);
    return stored<PlayDraft>(key) ?? (cached && fromPlay(cached)) ?? (fresh ? { name: '', kind: 'O', tagText: '', diagram: emptyDiagram() } : null);
  });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (fresh || stored(key)) return;
    api.GET('/v1/plays/{id}', { params: { path: { id } } }).then(
      (r) => {
        if (!r.data) return setError(apiError(r.error));
        const p = r.data as Play;
        cachePlay(p);
        if (!stored(key)) setPlay((cur) => (cur?.version === p.version ? cur : fromPlay(p)));
      },
      () => setError('No signal, and this play is not saved on this phone yet.'),
    );
  }, [fresh, id, key]);

  if (!play) return error ? <View style={{ padding: 20 }}><Notice>{error}</Notice></View> : <Loading />;
  return <Editor key={play.version} id={id} teamId={team!.id} start={play} editable={isStaff(team!.role)} />;
}

type Drag = { finger: string; x: number; y: number; moved: boolean } & (
  // dx, dy: from the finger to the middle of what it grabbed, so nothing jumps under it.
  | { type: 'token' | 'disc'; id: string; dx: number; dy: number }
  | { type: 'line' }
);
const clamp = (n: number) => Math.min(1, Math.max(0, n));

function Editor({ id, teamId, start, editable }: { id: string; teamId: string; start: PlayDraft; editable: boolean }) {
  const t = useTheme();
  const win = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const key = draftKey(teamId, id);
  const [doc, setDoc] = useState(start);
  const [dirty, setDirty] = useState(() => stored(key) !== null);
  const [step, setStep] = useState(0);
  const [tool, setTool] = useState<Tool>('move');
  const [selected, setSelected] = useState<string>();
  const [line, setLine] = useState<Path>();
  const [playing, setPlaying] = useState<number>(); // position in steps, e.g. 1.5 is halfway from step 2 to 3
  const [status, setStatus] = useState<{ error?: string; conflict?: boolean; saving?: boolean }>({});
  const drag = useRef<Drag>(undefined);
  const [touching, setTouching] = useState(false); // the page would scroll away under a drag otherwise
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => void (open.current = false);
  }, []);

  const { diagram } = doc;
  const frames = diagram.frames;
  const last = frames.length - 1;
  const frame = frames[step]!;
  const isPlaying = playing !== undefined;
  const canEdit = editable && !isPlaying && !status.saving;

  /** Every finished change goes to the phone at once, so closing the app loses nothing. */
  const change = (patch: Partial<PlayDraft>) => {
    const next = { ...doc, ...patch };
    setDoc(next);
    store(key, next);
    setDirty(true);
  };
  const setDiagram = (d: PlayDiagram) => change({ diagram: d });
  const withFrame = (f: Frame): PlayDiagram => ({ ...diagram, frames: frames.map((old, i) => (i === step ? f : old)) });
  const setFrame = (f: Frame) => setDiagram(withFrame(f));
  const preview = (f: Frame) => setDoc({ ...doc, diagram: withFrame(f) });
  const erase = (token: string) => {
    setDiagram(removeToken(diagram, token));
    setSelected(undefined);
  };

  useEffect(() => {
    if (!isPlaying) return;
    let still = false;
    void AccessibilityInfo.isReduceMotionEnabled().then((on) => (still = on));
    const from = step === last ? 0 : step;
    let began: number | undefined;
    let raf = requestAnimationFrame(function tick(now) {
      began ??= now;
      const at = from + (now - began) / STEP_MS;
      if (at >= last) {
        setStep(last);
        setPlaying(undefined);
        return;
      }
      setPlaying(still ? Math.floor(at) : at);
      raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
    // Runs once per playback: the diagram and step can't change while it plays.
  }, [isPlaying]);
  const at = playing === undefined ? step : Math.floor(playing);
  const shown = playing === undefined ? frame : interpolate(frames[at]!, frames[Math.min(at + 1, last)]!, playing - at);

  // Side by side when there's room, as on a tablet or a phone on its side.
  const room = win.width - insets.left - insets.right - 40;
  const wide = room >= 640;
  const column = wide ? room / 2 : room;
  // The whole field fits on screen below the 44pt header: the page can't scroll during a drag from one end to the other.
  const width = Math.min(520, column, ((win.height - insets.top - insets.bottom - 44 - 24) * W) / H);
  const units = (e: GestureResponderEvent) => [(e.nativeEvent.locationX * W) / width, (e.nativeEvent.locationY * W) / width] as const;
  const hitAt = (e: GestureResponderEvent) => hitTest(frame, ...units(e), W, H);

  function down(e: GestureResponderEvent) {
    const hit = hitAt(e);
    const [x, y] = units(e);
    const at = { finger: e.nativeEvent.identifier, x, y, moved: false };
    if (!hit) return;
    if (tool === 'erase') {
      if (hit.type === 'token') erase(hit.id);
      if (hit.type === 'path') setFrame({ ...frame, paths: frame.paths.filter((_, i) => i !== hit.index) });
    } else if (tool === 'move') {
      const token = hit.type === 'token' ? frame.tokens.find((p) => p.id === hit.id)! : undefined;
      setSelected(token?.id);
      const held = !token && frame.disc.holder ? HELD_DISC_OFFSET : 0;
      const spot = token ?? frame.disc;
      if (hit.type !== 'path') drag.current = { ...at, type: hit.type, id: token?.id ?? '', dx: spot.x * W + held - x, dy: spot.y * H + held - y };
    } else {
      // A line drawn from the disc is drawn from whoever holds it.
      const from = frame.tokens.find((p) => p.id === (hit.type === 'token' ? hit.id : hit.type === 'disc' ? frame.disc.holder : undefined));
      if (!from) return;
      drag.current = { ...at, type: 'line' };
      setLine({ token: from.id, kind: tool, points: [[from.x, from.y]] });
    }
  }

  /** The step as it is with the finger here, or undefined when the drag isn't moving anything. */
  function dragged(d: Drag, x: number, y: number): Frame | undefined {
    if (d.type === 'line') return;
    const to = [clamp((x + d.dx) / W), clamp((y + d.dy) / H)] as const;
    return d.type === 'token' ? moveToken(frame, d.id, ...to) : { ...frame, disc: { x: to[0], y: to[1] } };
  }

  function move(e: GestureResponderEvent) {
    const d = drag.current;
    if (!d || e.nativeEvent.identifier !== d.finger) return;
    const [x, y] = units(e);
    // Fingers wobble: a tap must not nudge a player or make a held disc drop.
    d.moved ||= Math.hypot(x - d.x, y - d.y) > 5;
    if (!d.moved) return;
    const f = dragged(d, x, y);
    if (f) preview(f);
    else setLine((p) => {
      const [px, py] = p!.points.at(-1)!;
      const to: [number, number] = [clamp(x / W), clamp(y / H)];
      return Math.hypot(px - to[0], py - to[1]) < 0.01 ? p : { ...p!, points: [...p!.points, to] };
    });
  }

  function end(e: GestureResponderEvent, cancelled: boolean) {
    const d = drag.current;
    drag.current = undefined;
    setTouching(false);
    setLine(undefined);
    if (!d?.moved) return;
    const lost = cancelled || e.nativeEvent.identifier !== d.finger; // no usable last position
    const [x, y] = units(e);
    if (d.type === 'line') {
      if (line && !lost) setFrame(setPath(frame, line.token, line.kind, [...line.points, [clamp(x / W), clamp(y / H)]]));
      return;
    }
    const f = (!lost && dragged(d, x, y)) || frame;
    setFrame(d.type === 'disc' && !f.disc.holder ? dropDisc(f, f.disc.x, f.disc.y) : f);
  }

  const tags = [...new Set(doc.tagText.split(',').map((x) => x.trim()).filter(Boolean))];

  async function save(asNew = false) {
    if (!doc.name.trim()) return setStatus({ error: 'Name the play first.' });
    if (tags.length > 20 || tags.some((x) => x.length > 30)) return setStatus({ error: 'Use at most 20 tags, each up to 30 characters.' });
    setStatus({ saving: true });
    const sent = JSON.stringify(stored(key));
    const body = { name: doc.name.trim(), kind: doc.kind, tags, diagram };
    try {
      // shortcut: a new play whose reply is lost is saved twice if Save is tapped again; send a client-made id if that turns up.
      const res = asNew || doc.version === undefined
        ? await api.POST('/v1/teams/{teamId}/plays', { params: { path: { teamId } }, body })
        : await api.PATCH('/v1/plays/{id}', { params: { path: { id } }, body: { ...body, version: doc.version } });
      if (!res.data) {
        return setStatus({ error: apiError(res.error), conflict: doc.version !== undefined && [404, 409].includes(res.response.status) });
      }
      cachePlay(res.data as Play);
      // Someone can leave, reopen and edit while a slow save runs; those edits stay.
      if (JSON.stringify(stored(key)) === sent) forget(key);
      if (open.current) router.back();
    } catch {
      setStatus({ error: 'No signal. The play is kept on this phone; save it again when you have signal.' });
    }
  }

  const discard = () =>
    Alert.alert(doc.version === undefined ? 'Discard this play?' : 'Discard your changes?', 'This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => { forget(key); router.back(); } },
    ]);
  const remove = () =>
    Alert.alert(`Delete ${doc.name}?`, 'It is removed for the whole team. This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive',
        onPress: async () => {
          const res = await api.DELETE('/v1/plays/{id}', { params: { path: { id } } }).catch(() => null);
          if (!res) return setStatus({ error: 'No signal. The play was not deleted.' });
          if (res.error && res.response.status !== 404) return setStatus({ error: apiError(res.error) });
          forget(key);
          forget(`play:${id}`);
          if (open.current) router.back();
        },
      },
    ]);

  const chosen = frame.tokens.find((p) => p.id === selected);
  const full = frame.tokens.length >= PLAY_LIMITS.tokens;
  const buttons = { flexDirection: 'row', flexWrap: 'wrap', gap: 8 } as const;
  const play = () => {
    setSelected(undefined);
    if (isPlaying) setStep(at);
    setPlaying(isPlaying ? undefined : step === last ? 0 : step);
  };

  return (
    <ScrollView
      style={{ backgroundColor: t.bg }}
      contentContainerStyle={{ padding: 20, paddingLeft: 20 + insets.left, paddingRight: 20 + insets.right, paddingBottom: 20 + insets.bottom, gap: 16, flexDirection: wide ? 'row' : 'column' }}
      scrollEnabled={!touching}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      keyboardDismissMode="on-drag"
    >
      {/* No swipe back while editing: it starts where a drag from the left sideline does. */}
      <Stack.Screen options={{ title: doc.name.trim() || 'New play', gestureEnabled: !editable }} />
      <View style={{ gap: 12, width: column }}>
        {editable && (
          <>
            <Choice label="Tool" options={TOOLS} value={tool} onChange={(v) => { setTool(v); setSelected(undefined); }} />
            <Text style={{ color: t.muted, fontSize: 14, minHeight: 36 }}>
              {frame.paths.length >= PLAY_LIMITS.paths ? `This step is full at ${PLAY_LIMITS.paths} lines. Erase one to draw another.` : HINT[tool]}
            </Text>
          </>
        )}
        <PlayField
          frame={shown}
          draft={line}
          selected={selected}
          width={width}
          // Only touches on something are taken, so the page still scrolls from bare grass.
          onStartShouldSetResponder={(e) => canEdit && !!hitAt(e)}
          onResponderTerminationRequest={() => false}
          onResponderGrant={(e) => { setTouching(true); down(e); }}
          onResponderMove={move}
          onResponderRelease={(e) => end(e, false)}
          onResponderTerminate={(e) => end(e, true)}
        >
          {/* The drawing is invisible to screen readers; these stand in for its players. */}
          {shown.tokens.map((p) => (
            <View
              key={p.id}
              pointerEvents="none"
              accessible
              accessibilityRole={canEdit ? 'button' : 'text'}
              accessibilityLabel={describe(p, shown)}
              accessibilityState={{ selected: selected === p.id }}
              accessibilityActions={canEdit ? [{ name: 'activate', label: 'Select' }, ...Object.keys(NUDGE).map((name) => ({ name, label: `Move ${name}` }))] : []}
              onAccessibilityAction={({ nativeEvent: { actionName } }) => {
                const by = NUDGE[actionName as keyof typeof NUDGE];
                if (by) setFrame(moveToken(frame, p.id, p.x + by[0], p.y + by[1]));
                else setSelected(p.id);
              }}
              style={{ position: 'absolute', width: 44, height: 44, left: p.x * width - 22, top: (p.y * width * H) / W - 22 }}
            />
          ))}
        </PlayField>
      </View>

      <View style={{ gap: 16, width: wide ? room - column - 16 : room }}>
        {editable && (
          <>
            <View style={buttons}>
              <Button label="+ Offense" disabled={!canEdit || full} onPress={() => setDiagram(addToken(diagram, 'O'))} />
              <Button label="+ Defense" disabled={!canEdit || full} onPress={() => setDiagram(addToken(diagram, 'D'))} />
            </View>
            {chosen && (
              <>
                <Field label="Player label" value={chosen.label} maxLength={4} editable={canEdit} autoCapitalize="characters" autoCorrect={false} onChangeText={(v) => setDiagram(renameToken(diagram, chosen.id, v))} />
                <Button label="Give disc" disabled={!canEdit || frame.disc.holder === chosen.id} onPress={() => setFrame({ ...frame, disc: { x: chosen.x, y: chosen.y, holder: chosen.id } })} />
              </>
            )}
          </>
        )}
        {(frames.length > 1 || editable) && (
          <>
            <Choice label="Step" options={frames.map((_, i) => [String(i), String(i + 1)] as const)} value={String(at)} onChange={(v) => !isPlaying && setStep(Number(v))} />
            <View style={buttons}>
              <Button label={isPlaying ? 'Stop' : 'Play'} primary disabled={frames.length < 2} onPress={play} />
              {editable && (
                <>
                  <Button
                    label="+ Step"
                    disabled={!canEdit || frames.length >= PLAY_LIMITS.frames}
                    onPress={() => { setDiagram({ ...diagram, frames: [...frames.slice(0, step + 1), nextFrame(frame), ...frames.slice(step + 1)] }); setStep(step + 1); }}
                  />
                  <Button
                    label="Remove step"
                    disabled={!canEdit || frames.length < 2}
                    onPress={() => { setDiagram({ ...diagram, frames: frames.filter((_, i) => i !== step) }); setStep(Math.max(0, step - 1)); }}
                  />
                </>
              )}
            </View>
          </>
        )}
        {!editable && (
          <>
            <Text style={{ color: t.muted }}>{[PLAY_KINDS[doc.kind], ...tags].join(' · ')}</Text>
            {shown.note && <Text style={{ color: t.text, fontSize: 16 }}>{shown.note}</Text>}
          </>
        )}
        {editable && (
          <>
            <Field label={`Note for step ${at + 1}`} value={shown.note ?? ''} maxLength={500} multiline editable={canEdit} onChangeText={(v) => setFrame({ ...frame, note: v || undefined })} />
            <Field label="Play name" value={doc.name} maxLength={80} editable={canEdit} onChangeText={(name) => change({ name })} />
            <Choice label="Type" options={KINDS} value={doc.kind} onChange={(kind) => canEdit && change({ kind })} />
            <Field label="Tags, separated by commas" value={doc.tagText} editable={canEdit} autoCapitalize="none" onChangeText={(tagText) => change({ tagText })} />
            {status.error && <Notice>{status.error}</Notice>}
            {status.conflict && <Button label="Save mine as a new play" onPress={() => void save(true)} />}
            <Button label={status.saving ? 'Saving…' : 'Save'} primary disabled={!canEdit || !dirty || status.conflict} onPress={() => void save()} />
            {dirty && <Button label={doc.version === undefined ? 'Discard' : 'Discard my changes'} disabled={!canEdit} onPress={discard} />}
            {doc.version !== undefined && <Button label="Delete play" disabled={!canEdit} onPress={remove} />}
          </>
        )}
      </View>
    </ScrollView>
  );
}
