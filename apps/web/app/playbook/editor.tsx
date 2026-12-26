'use client';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  addToken, dropDisc, emptyDiagram, interpolate, moveToken, nextFrame, ON_ORANGE, PLAY_KINDS, PLAY_LIMITS, removeToken, renameToken, setPath,
  type Frame, type Path, type PlayDiagram, type PlayKind,
} from '@exo/shared';
import { savePlay } from '../actions';
import { btn, field } from '../styles';

type Play = { id: string; name: string; kind: PlayKind; tags: string[]; version: number; diagram: PlayDiagram };
type Drag = { type: 'token' | 'cut' | 'throw'; id: string } | { type: 'disc' };

const TOOLS = ['Move', 'Cut', 'Throw', 'Erase'] as const;
const HINT: Record<(typeof TOOLS)[number], string> = {
  Move: 'Drag players and the disc. Drop the disc on a player to give it to them.',
  Cut: 'Drag from a player to draw their cut. It snaps to a straight line, a curve or a V.',
  Throw: 'Drag from the thrower to where the disc goes. It snaps to a straight line, a curve or a V.',
  Erase: 'Click a player to remove them from every step, or a line to remove it.',
};
// Not to scale: like the design, the field is widened so seven players fit across it.
const W = 350;
const H = 430;
const ENDZONE = (H * 20) / 110;
const STEP_MS = 1200;

const row = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 } as const;
const label = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 14, fontWeight: 600 } as const;
const pick = (on: boolean) => ({ ...btn, padding: '0 12px', background: on ? 'var(--chipBlue)' : 'var(--surface)' });
const line = (points: Path['points']) => points.map(([x, y]) => `${x * W},${y * H}`).join(' ');

export function PlayEditor({ teamId, play, editable }: { teamId: string; play?: Play; editable: boolean }) {
  const router = useRouter();
  const [name, setName] = useState(play?.name ?? '');
  const [kind, setKind] = useState<PlayKind>(play?.kind ?? 'O');
  const [tagText, setTagText] = useState(play?.tags.join(', ') ?? '');
  const [diagram, setDiagram] = useState(play?.diagram ?? emptyDiagram());
  const [version, setVersion] = useState(play?.version);
  const [step, setStep] = useState(0);
  const [tool, setTool] = useState<(typeof TOOLS)[number]>('Move');
  const [selected, setSelected] = useState<string>();
  const [draft, setDraft] = useState<Path>();
  const [playing, setPlaying] = useState<number>(); // position in steps, e.g. 1.5 is halfway from step 2 to 3
  const [status, setStatus] = useState<{ error?: string; conflict?: boolean; saving?: boolean; saved?: boolean }>({});
  const drag = useRef<Drag>(undefined);

  const tags = [...new Set(tagText.split(',').map((t) => t.trim()).filter(Boolean))];
  const current = JSON.stringify({ name, kind, tags, diagram });
  const [savedAs, setSavedAs] = useState(current);
  const dirty = editable && current !== savedAs;

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [dirty]);

  const frames = diagram.frames;
  const last = frames.length - 1;
  const frame = frames[step]!;
  const canEdit = editable && playing === undefined && !status.saving;
  const setFrame = (f: Frame) => setDiagram({ ...diagram, frames: frames.map((old, i) => (i === step ? f : old)) });

  const isPlaying = playing !== undefined;
  useEffect(() => {
    if (!isPlaying) return;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const from = step === last ? 0 : step;
    let start: number | undefined;
    let id = requestAnimationFrame(function tick(now) {
      start ??= now;
      const at = from + (now - start) / STEP_MS;
      if (at >= last) {
        setStep(last);
        setPlaying(undefined);
        return;
      }
      setPlaying(still ? Math.floor(at) : at);
      id = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(id);
    // Runs once per playback: the diagram and step can't change while it plays.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying]);
  const at = playing === undefined ? step : Math.floor(playing);
  const shown = playing === undefined ? frame : interpolate(frames[at]!, frames[Math.min(at + 1, last)]!, playing - at);

  function point(e: PointerEvent<SVGSVGElement>): [number, number] {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(e.currentTarget.getScreenCTM()!.inverse());
    return [Math.min(1, Math.max(0, p.x / W)), Math.min(1, Math.max(0, p.y / H))];
  }

  function down(e: PointerEvent<SVGSVGElement>) {
    if (!canEdit || e.button !== 0 || !e.isPrimary) return;
    const hit = (e.target as Element).closest<SVGElement>('[data-hit]')?.dataset;
    if (tool === 'Erase') {
      if (hit?.hit === 'token') erase(hit.id!);
      if (hit?.hit === 'path') setFrame({ ...frame, paths: frame.paths.filter((_, i) => i !== Number(hit.id)) });
      return;
    }
    if (tool === 'Move') {
      setSelected(hit?.hit === 'token' ? hit.id : undefined);
      if (hit?.hit === 'token') drag.current = { type: 'token', id: hit.id! };
      else if (hit?.hit === 'disc') drag.current = { type: 'disc' };
    } else {
      // A line drawn from the disc is drawn from whoever holds it.
      const id = hit?.hit === 'token' ? hit.id : hit?.hit === 'disc' ? frame.disc.holder : undefined;
      const from = frame.tokens.find((t) => t.id === id);
      if (!from) return;
      const type = tool === 'Cut' ? 'cut' : 'throw';
      drag.current = { type, id: from.id };
      setDraft({ token: from.id, kind: type, points: [[from.x, from.y]] });
    }
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function move(e: PointerEvent<SVGSVGElement>) {
    const d = drag.current;
    if (!d || !e.isPrimary) return;
    const [x, y] = point(e);
    if (d.type === 'token') setFrame(moveToken(frame, d.id, x, y));
    else if (d.type === 'disc') setFrame({ ...frame, disc: { x, y } });
    else setDraft((p) => {
      const [px, py] = p!.points.at(-1)!;
      return Math.hypot(px - x, py - y) < 0.01 ? p : { ...p!, points: [...p!.points, [x, y]] };
    });
  }

  function up(e: PointerEvent<SVGSVGElement>) {
    const d = drag.current;
    if (!d || !e.isPrimary) return;
    drag.current = undefined;
    // Still held means it was only clicked. Uses its last position, since a cancelled pointer has none.
    if (d.type === 'disc' && !frame.disc.holder) setFrame(dropDisc(frame, frame.disc.x, frame.disc.y));
    if (draft && e.type === 'pointerup') setFrame(setPath(frame, draft.token, draft.kind, [...draft.points, point(e)]));
    setDraft(undefined);
  }

  function erase(id: string) {
    setDiagram(removeToken(diagram, id));
    setSelected(undefined);
  }

  function key(e: KeyboardEvent, id: string) {
    const by = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, -0.02], ArrowDown: [0, 0.02] }[e.key];
    const t = frame.tokens.find((x) => x.id === id);
    if (!canEdit || !t) return;
    if (by) setFrame(moveToken(frame, id, t.x + by[0]!, t.y + by[1]!));
    else if (e.key === 'Delete' || e.key === 'Backspace') erase(id);
    else if (e.key === 'Enter' || e.key === ' ') setSelected(id);
    else return;
    e.preventDefault();
  }

  async function save(asNew = false) {
    if (tags.length > 20 || tags.some((t) => t.length > 30)) return setStatus({ error: 'Use at most 20 tags, each up to 30 characters.' });
    setStatus({ saving: true });
    const existing = !asNew && play && version !== undefined ? { id: play.id, version } : undefined;
    // A dropped connection rejects; without the catch the page would crash and lose the diagram.
    const res = await savePlay(teamId, { name, kind, tags, diagram }, existing).catch(() => ({ error: "Couldn't reach the server. Your changes are still here; try again." }));
    if ('error' in res) return setStatus(res);
    setSavedAs(current);
    // Stay locked until the new play's page replaces this one, or edits made meanwhile would be lost.
    if (!existing) return router.replace(`/playbook/${res.id}`);
    setVersion(res.version);
    setStatus({ saved: true });
  }

  const chosen = frame.tokens.find((t) => t.id === selected);
  const full = frame.tokens.length >= PLAY_LIMITS.tokens;

  return (
    <div style={{ maxWidth: 960, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <a href="/playbook">← Playbook</a>
      {editable ? (
        <form
          onSubmit={(e: FormEvent) => { e.preventDefault(); void save(); }}
          style={{ ...row, alignItems: 'end', gap: 12 }}
        >
          <fieldset disabled={status.saving} style={{ all: 'unset', display: 'contents' }}>
            <label style={{ ...label, flex: '1 1 220px' }}>
              Name
              <input required maxLength={80} pattern=".*\S.*" value={name} onChange={(e) => setName(e.target.value)} style={field} />
            </label>
            <label style={label}>
              Type
              <select value={kind} onChange={(e) => setKind(e.target.value as PlayKind)} style={field}>
                {Object.entries(PLAY_KINDS).map(([k, text]) => <option key={k} value={k}>{text}</option>)}
              </select>
            </label>
            <label style={{ ...label, flex: '1 1 160px' }}>
              Tags, separated by commas
              <input value={tagText} onChange={(e) => setTagText(e.target.value)} style={field} />
            </label>
          </fieldset>
          <button disabled={status.saving} style={{ ...btn, border: 0, background: 'var(--blue)', color: 'var(--onBlue)' }}>
            {status.saving ? 'Saving…' : 'Save'}
          </button>
        </form>
      ) : (
        <div>
          <h1 style={{ margin: 0, fontSize: 36, overflowWrap: 'anywhere' }}>{name}</h1>
          <p style={{ margin: 0, color: 'var(--muted)' }}>{[PLAY_KINDS[kind], ...tags].join(' · ')}</p>
        </div>
      )}
      {editable && (
        <div style={{ ...row, minHeight: 24 }}>
          {status.error && <span role="alert" style={{ fontWeight: 700 }}>Error: {status.error}</span>}
          {status.conflict && (
            <>
              <button type="button" style={btn} onClick={() => void save(true)}>Save mine as a new play</button>
              <button type="button" style={btn} onClick={() => location.reload()}>Discard mine and reload</button>
            </>
          )}
          {!status.error && <span role="status" style={{ color: 'var(--muted)' }}>{dirty ? 'Unsaved changes' : status.saved ? 'Saved' : ''}</span>}
        </div>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24 }}>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="group"
          aria-label={`Field, step ${at + 1} of ${frames.length}, attacking up`}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          style={{ flex: '1 1 320px', minWidth: 0, maxWidth: 520, width: '100%', alignSelf: 'flex-start', borderRadius: 18, userSelect: 'none', touchAction: editable ? 'none' : 'auto' }}
        >
          <defs>
            {(['cut', 'throw', 'mark'] as const).map((k) => (
              <marker key={k} id={`arrow-${k}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto">
                <path d="M0 0L10 5L0 10z" fill={k === 'throw' ? '#FF8A2A' : '#FFFFFF'} />
              </marker>
            ))}
          </defs>
          <rect width={W} height={H} fill="var(--field)" />
          {[0, H - ENDZONE].map((y) => <rect key={y} y={y} width={W} height={ENDZONE} fill="var(--endzone)" />)}
          {[ENDZONE, H - ENDZONE].map((y) => <line key={y} x2={W} y1={y} y2={y} stroke="#FFFFFF" strokeOpacity={0.7} strokeWidth={2} />)}
          <text x={W / 2} y={ENDZONE / 2} textAnchor="middle" fill="#FFFFFF" fillOpacity={0.85} fontSize={11} fontWeight={700} letterSpacing={3}>ATTACKING ENDZONE</text>
          {[...shown.paths, ...(draft ? [draft] : [])].map((p, i) => (
            <g key={i} data-hit="path" data-id={i} fill="none" strokeLinejoin="round" strokeLinecap="round">
              <polyline points={line(p.points)} stroke="transparent" strokeWidth={18} />
              <polyline
                points={line(p.points)}
                stroke={p.kind === 'throw' ? '#FF8A2A' : '#FFFFFF'}
                strokeWidth={3}
                strokeDasharray={p.kind === 'throw' ? '7 6' : undefined}
                markerEnd={`url(#arrow-${p.kind})`}
              />
            </g>
          ))}
          {shown.tokens.map((t) => (
            <g
              key={t.id}
              data-hit="token"
              data-id={t.id}
              transform={`translate(${t.x * W} ${t.y * H})`}
              {...(editable && {
                tabIndex: 0,
                role: 'button',
                'aria-label': `${t.side === 'O' ? 'Offense' : 'Defense'} ${t.label}${shown.disc.holder === t.id ? ', has the disc' : ''}`,
                'aria-pressed': selected === t.id,
                onKeyDown: (e: KeyboardEvent) => key(e, t.id),
                style: { cursor: 'pointer' },
              })}
            >
              <circle r={22} fill="transparent" />
              {selected === t.id && <circle r={20} fill="none" stroke="#FFFFFF" strokeWidth={2} strokeDasharray="4 3" />}
              <circle r={16} fill={t.side === 'O' ? '#0B5FA5' : '#FFFFFF'} stroke={t.side === 'O' ? '#FFFFFF' : '#FF8A2A'} strokeWidth={t.side === 'O' ? 2 : 3} />
              <text textAnchor="middle" dominantBaseline="central" fontSize={t.label.length > 3 ? 9 : 12} fontWeight={700} fill={t.side === 'O' ? '#FFFFFF' : '#0B1F33'}>{t.label}</text>
            </g>
          ))}
          {/* A held disc sits at the player's shoulder, so both can be grabbed. */}
          <g
            data-hit="disc"
            transform={`translate(${shown.disc.x * W + (shown.disc.holder ? 14 : 0)} ${shown.disc.y * H + (shown.disc.holder ? 14 : 0)})`}
            style={{ cursor: editable ? 'pointer' : undefined }}
          >
            <circle r={12} fill="transparent" />
            <circle r={7} fill="#FFFFFF" stroke="#FF8A2A" strokeWidth={3} />
          </g>
        </svg>

        <div style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          {editable && (
            <>
              <div role="group" aria-label="Drawing tools" style={row}>
                {TOOLS.map((t) => (
                  <button key={t} type="button" aria-pressed={tool === t} style={pick(tool === t)} onClick={() => { setTool(t); setSelected(undefined); }}>{t}</button>
                ))}
              </div>
              <p style={{ margin: 0, minHeight: 36, color: 'var(--muted)', fontSize: 14 }}>
                {frame.paths.length >= PLAY_LIMITS.paths ? `This step is full at ${PLAY_LIMITS.paths} lines. Erase one to draw another.` : HINT[tool]}
              </p>
              <div style={row}>
                <button type="button" style={btn} disabled={!canEdit || full} onClick={() => setDiagram(addToken(diagram, 'O'))}>+ Offense</button>
                <button type="button" style={btn} disabled={!canEdit || full} onClick={() => setDiagram(addToken(diagram, 'D'))}>+ Defense</button>
              </div>
              {chosen && (
                <div style={{ ...row, alignItems: 'end' }}>
                  <label style={label}>
                    Player label
                    <input maxLength={4} value={chosen.label} disabled={!canEdit} onChange={(e) => setDiagram(renameToken(diagram, chosen.id, e.target.value))} style={{ ...field, width: 100 }} />
                  </label>
                  <button
                    type="button"
                    style={btn}
                    disabled={!canEdit || frame.disc.holder === chosen.id}
                    onClick={() => setFrame({ ...frame, disc: { x: chosen.x, y: chosen.y, holder: chosen.id } })}
                  >
                    Give disc
                  </button>
                </div>
              )}
            </>
          )}
          <div role="group" aria-label="Steps" style={row}>
            <button
              type="button"
              disabled={frames.length < 2}
              onClick={() => { setSelected(undefined); setPlaying(isPlaying ? undefined : step === last ? 0 : step); if (isPlaying) setStep(at); }}
              style={{ ...btn, border: 0, background: 'var(--orange)', color: ON_ORANGE }}
            >
              {isPlaying ? 'Stop' : 'Play'}
            </button>
            {frames.map((_, i) => (
              <button key={i} type="button" disabled={isPlaying} aria-label={`Step ${i + 1}`} aria-current={i === at ? 'step' : undefined} style={pick(i === at)} onClick={() => setStep(i)}>{i + 1}</button>
            ))}
            {editable && (
              <>
                <button
                  type="button"
                  style={btn}
                  disabled={!canEdit || frames.length >= PLAY_LIMITS.frames}
                  onClick={() => { setDiagram({ ...diagram, frames: [...frames.slice(0, step + 1), nextFrame(frame), ...frames.slice(step + 1)] }); setStep(step + 1); }}
                >
                  + Step
                </button>
                <button
                  type="button"
                  style={btn}
                  disabled={!canEdit || frames.length < 2}
                  onClick={() => { setDiagram({ ...diagram, frames: frames.filter((_, i) => i !== step) }); setStep(Math.max(0, step - 1)); }}
                >
                  Remove step
                </button>
              </>
            )}
          </div>
          {editable ? (
            <label style={label}>
              Note for step {at + 1}
              <textarea rows={3} maxLength={500} value={shown.note ?? ''} disabled={!canEdit} onChange={(e) => setFrame({ ...frame, note: e.target.value || undefined })} style={{ ...field, padding: 12 }} />
            </label>
          ) : (
            shown.note && <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{shown.note}</p>
          )}
        </div>
      </div>
    </div>
  );
}
