import type { z } from 'zod';
import type { playDiagram } from '../schemas.ts';

/**
 * Play diagram document. Coordinates are normalized 0–1 across the full field
 * (70×40 yd playing field + two 20 yd endzones = 110×40 yd), so a diagram
 * renders identically on phone, tablet and desktop. `x` runs across the width and
 * `y` along the length, with y = 0 at the back of the attacking endzone.
 */
export const FIELD_YARDS = { length: 110, width: 40, endzone: 20 } as const;

export type PlayDiagram = z.infer<typeof playDiagram>;
export type FieldView = PlayDiagram['field']['view'];
export type Frame = PlayDiagram['frames'][number];
export type Token = Frame['tokens'][number];
export type Path = Frame['paths'][number];

export function emptyDiagram(): PlayDiagram {
  return { field: { orientation: 'vertical', view: 'full' }, frames: [{ tokens: [], disc: { x: 0.5, y: 0.5 }, paths: [] }] };
}

/** Limits from the API schema, so an editor can stop before a save is refused. */
export const PLAY_LIMITS = { frames: 20, tokens: 30, paths: 20, points: 50 } as const;

type Point = [number, number];
const round = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000;
const near = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
const eachFrame = (d: PlayDiagram, f: (frame: Frame) => Frame): PlayDiagram => ({ ...d, frames: d.frames.map(f) });

/** Adds a player to every step, so a token means the same player throughout the play. */
export function addToken(d: PlayDiagram, side: Token['side']): PlayDiagram {
  const used = d.frames.flatMap((f) => f.tokens.filter((t) => t.side === side).map((t) => Number(t.id.slice(1)) || 0));
  const n = Math.max(0, ...used) + 1;
  const x = round((((n - 1) % 7) + 0.5) / 7);
  const token: Token = { id: `${side.toLowerCase()}${n}`, side, label: `${side}${n}`, x, y: side === 'O' ? 0.7 : 0.6 };
  return eachFrame(d, (f) => ({ ...f, tokens: [...f.tokens, token] }));
}

/** Removes a player from every step, with their paths and their hold on the disc. */
export const removeToken = (d: PlayDiagram, id: string) =>
  eachFrame(d, (f) => {
    const { holder, ...disc } = f.disc;
    return {
      ...f,
      tokens: f.tokens.filter((t) => t.id !== id),
      paths: f.paths.filter((p) => p.token !== id),
      disc: holder === undefined || holder === id ? disc : { ...disc, holder },
    };
  });

export const renameToken = (d: PlayDiagram, id: string, label: string) =>
  eachFrame(d, (f) => ({ ...f, tokens: f.tokens.map((t) => (t.id === id ? { ...t, label } : t)) }));

/** Moves a player; the disc they hold and the start of their paths come along, path ends stay put. */
export function moveToken(f: Frame, id: string, x: number, y: number): Frame {
  const token = f.tokens.find((t) => t.id === id);
  if (!token) return f;
  const to = { x: round(x), y: round(y) };
  return {
    ...f,
    tokens: f.tokens.map((t) => (t.id === id ? { ...t, ...to } : t)),
    disc: f.disc.holder === id ? { ...f.disc, ...to } : f.disc,
    paths: f.paths.map((p) => p.token !== id ? p : {
      ...p,
      points: p.points.map(([px, py], i): Point => {
        const k = 1 - i / (p.points.length - 1);
        return [round(px + (to.x - token.x) * k), round(py + (to.y - token.y) * k)];
      }),
    }),
  };
}

/** Puts the disc down; a player within reach picks it up. */
export function dropDisc(f: Frame, x: number, y: number, reach = 0.08, notTo?: string): Frame {
  const at = { x: round(x), y: round(y) };
  const [closest] = f.tokens.filter((t) => t.id !== notTo).sort((a, b) => near(a, at) - near(b, at));
  if (!closest || near(closest, at) > reach) return { ...f, disc: at };
  return { ...f, disc: { x: closest.x, y: closest.y, holder: closest.id } };
}

/** Sets a player's path; each player has at most one of each kind per step. A tap on the player draws nothing. */
export function setPath(f: Frame, token: string, kind: Path['kind'], drawn: Point[]): Frame {
  const start = drawn[0];
  if (!start || drawn.every(([x, y]) => Math.hypot(x - start[0], y - start[1]) < 0.07)) return f;
  const n = Math.min(drawn.length, PLAY_LIMITS.points);
  const points = Array.from({ length: n }, (_, i): Point => {
    const [x, y] = drawn[Math.round((i * (drawn.length - 1)) / (n - 1))]!;
    return [round(x), round(y)];
  });
  const paths = f.paths.filter((p) => p.token !== token || p.kind !== kind);
  return paths.length >= PLAY_LIMITS.paths ? f : { ...f, paths: [...paths, { token, kind, points }] };
}

/** The step that follows `f`: everyone is at the end of their cut, the disc at the end of the holder's throw. */
export function nextFrame(f: Frame): Frame {
  const end = (id: string, kind: Path['kind']) => f.paths.find((p) => p.token === id && p.kind === kind)?.points.at(-1);
  let next: Frame = { tokens: f.tokens, disc: f.disc, paths: [] };
  for (const t of f.tokens) {
    const to = end(t.id, 'cut');
    if (to) next = moveToken(next, t.id, ...to);
  }
  const thrown = f.disc.holder && end(f.disc.holder, 'throw');
  return thrown ? dropDisc(next, ...thrown, undefined, f.disc.holder) : next;
}

/** The moment `t` (0–1) of the way from `a` to `b`, for playback. Players move in straight lines. */
export function interpolate(a: Frame, b: Frame, t: number): Frame {
  if (t >= 1) return b;
  const mix = (p: { x: number; y: number }, q: { x: number; y: number }) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
  return {
    ...a,
    tokens: a.tokens.map((tok) => ({ ...tok, ...mix(tok, b.tokens.find((n) => n.id === tok.id) ?? tok) })),
    disc: { ...mix(a.disc, b.disc), ...(a.disc.holder && a.disc.holder === b.disc.holder ? { holder: a.disc.holder } : {}) },
  };
}
