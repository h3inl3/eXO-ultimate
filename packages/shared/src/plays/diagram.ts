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

/** How far along a line each of its points is. */
function lengths(line: Point[]): number[] {
  let total = 0;
  return line.map(([x, y], i) => (total += i ? Math.hypot(x - line[i - 1]![0], y - line[i - 1]![1]) : 0));
}

/** How far a point is from the nearest part of a line. */
const distance = ([x, y]: Point, line: Point[]) =>
  Math.min(...line.slice(1).map(([bx, by], i) => {
    const [ax, ay] = line[i]!;
    const [dx, dy, px, py] = [bx - ax, by - ay, x - ax, y - ay];
    const k = Math.min(1, Math.max(0, (px * dx + py * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(px - dx * k, py - dy * k);
  }));
const misfit = (drawn: Point[], line: Point[]) => drawn.reduce((sum, p) => sum + distance(p, line) ** 2, 0);

/** Turns a freehand line into a straight one if it nearly is, else a single curve or a sharp V, whichever is closer. The ends stay put. */
function snap(drawn: Point[]): Point[] {
  const start = drawn[0]!;
  const end = drawn.at(-1)!;
  const straight = [start, end];
  if (Math.max(...drawn.map((p) => distance(p, straight))) <= Math.hypot(end[0] - start[0], end[1] - start[1]) * 0.1) return straight;

  let v = straight;
  let best = Infinity;
  for (const corner of drawn.slice(1, -1)) {
    const off = misfit(drawn, [start, corner, end]);
    if (off < best) [v, best] = [[start, corner, end], off];
  }

  // Least-squares quadratic Bezier: only its middle control point is free. `t` is the share of the line drawn so far.
  const run = lengths(drawn);
  let [cx, cy, sum] = [0, 0, 0];
  drawn.forEach(([x, y], i) => {
    const t = run[i]! / run.at(-1)!;
    const w = 2 * t * (1 - t);
    cx += w * (x - (1 - t) ** 2 * start[0] - t ** 2 * end[0]);
    cy += w * (y - (1 - t) ** 2 * start[1] - t ** 2 * end[1]);
    sum += w * w;
  });
  const curve = Array.from({ length: 25 }, (_, i): Point => {
    const t = i / 24;
    const at = (from: number, c: number, to: number) => (1 - t) ** 2 * from + 2 * t * (1 - t) * (c / sum) + t ** 2 * to;
    return [at(start[0], cx, end[0]), at(start[1], cy, end[1])];
  });
  return misfit(drawn, curve) < best ? curve : v;
}

/** Sets a player's path; each player has at most one of each kind per step. The line snaps to a straight one, a curve or a V. A tap on the player draws nothing. */
export function setPath(f: Frame, token: string, kind: Path['kind'], drawn: Point[]): Frame {
  const start = drawn[0];
  if (!start || drawn.every(([x, y]) => Math.hypot(x - start[0], y - start[1]) < 0.07)) return f;
  const points = snap(drawn).map(([x, y]): Point => [round(x), round(y)]);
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

/** The point `t` (0–1) of the way along a line, at a steady speed. */
function along(line: Point[], t: number): Point {
  const run = lengths(line);
  const target = run.at(-1)! * t;
  const i = Math.max(1, run.findIndex((d) => d >= target));
  const [[ax, ay], [bx, by]] = [line[i - 1]!, line[i]!];
  const k = (target - run[i - 1]!) / (run[i]! - run[i - 1]! || 1);
  return [ax + (bx - ax) * k, ay + (by - ay) * k];
}

/** The moment `t` (0–1) of the way from `a` to `b`, for playback. Players follow their cuts and the disc its throw. */
export function interpolate(a: Frame, b: Frame, t: number): Frame {
  if (t >= 1) return b;
  const travel = (from: { x: number; y: number }, to: { x: number; y: number }, line?: Point[]) => {
    const points = line ?? [[from.x, from.y], [to.x, to.y]];
    const [x, y] = along(points, t);
    const [ex, ey] = points.at(-1)!;
    // The next step may have been edited since: bend the line so it still ends there.
    return { x: x + (to.x - ex) * t, y: y + (to.y - ey) * t };
  };
  const line = (id: string | undefined, kind: Path['kind']) => a.paths.find((p) => p.token === id && p.kind === kind)?.points;
  const tokens = a.tokens.map((tok) => ({ ...tok, ...travel(tok, b.tokens.find((n) => n.id === tok.id) ?? tok, line(tok.id, 'cut')) }));
  const { holder } = a.disc;
  const carrier = holder && holder === b.disc.holder ? tokens.find((tok) => tok.id === holder) : undefined;
  return {
    ...a,
    tokens,
    disc: carrier ? { x: carrier.x, y: carrier.y, holder } : travel(a.disc, b.disc, line(holder, 'throw')),
  };
}

/** How far a held disc is drawn from its holder, right and down, so both can be grabbed. */
export const HELD_DISC_OFFSET = 14;

export type Hit = { type: 'token'; id: string } | { type: 'disc' } | { type: 'path'; index: number };

/**
 * What a finger at `x`, `y` is touching, for platforms that can't ask the drawing itself.
 * All in drawing units on a field drawn `w` by `h`. Players and the disc win over lines.
 */
export function hitTest(f: Frame, x: number, y: number, w: number, h: number): Hit | undefined {
  const held = f.disc.holder ? HELD_DISC_OFFSET : 0;
  const spots = [
    { d: Math.hypot(f.disc.x * w + held - x, f.disc.y * h + held - y), hit: { type: 'disc' } as Hit },
    ...f.tokens.map((t) => ({ d: Math.hypot(t.x * w - x, t.y * h - y), hit: { type: 'token', id: t.id } as Hit })),
  ].filter((s) => s.d <= 22).sort((a, b) => a.d - b.d);
  if (spots[0]) return spots[0].hit;

  const lines = f.paths.map((p, index) => ({
    index,
    d: distance([x, y], p.points.map(([px, py]): Point => [px * w, py * h])),
  })).filter((l) => l.d <= 14).sort((a, b) => a.d - b.d);
  return lines[0] && { type: 'path', index: lines[0].index };
}
