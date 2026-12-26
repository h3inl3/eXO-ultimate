import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playDiagram } from '../schemas.ts';
import {
  addToken, dropDisc, emptyDiagram, hitTest, interpolate, moveToken, nextFrame, PLAY_LIMITS, removeToken, setPath, type Frame,
} from './diagram.ts';

const token = { id: 'o1', side: 'O' as const, label: 'H1', x: 0.5, y: 0.5 };
const frame: Frame = {
  tokens: [token],
  disc: { x: 0.5, y: 0.5, holder: 'o1' },
  paths: [{ token: 'o1', kind: 'cut', points: [[0.5, 0.5], [0, 1]] }],
};
const ok = (...frames: unknown[]) => playDiagram.safeParse({ ...emptyDiagram(), frames }).success;

test('valid diagrams pass, the empty one included', () => {
  assert.ok(playDiagram.safeParse(emptyDiagram()).success);
  assert.ok(ok(frame));
});

test('malformed diagrams are refused', () => {
  assert.ok(!ok(), 'no frames');
  assert.ok(!ok(null));
  assert.ok(!ok({ ...frame, tokens: [null] }));
  assert.ok(!ok({ ...frame, tokens: [{ ...token, x: 1.1 }] }), 'off the field');
  assert.ok(!ok({ ...frame, tokens: [token, token] }), 'duplicate id');
  assert.ok(!ok({ ...frame, tokens: [] }), 'holder and path without their token');
  assert.ok(!ok(...Array(21).fill(frame)), 'too many frames');
});

test('players are added and erased in every step, and the result still validates', () => {
  let d = addToken(addToken(emptyDiagram(), 'O'), 'O');
  d = { ...d, frames: [frame, frame].map((f) => ({ ...f, tokens: d.frames[0]!.tokens })) };
  d = addToken(removeToken(d, 'o1'), 'O');
  assert.deepEqual(d.frames.map((f) => f.tokens.map((t) => t.id)), [['o2', 'o3'], ['o2', 'o3']], 'ids are not reused while a later one exists');
  assert.equal(d.frames[0]!.disc.holder, undefined);
  assert.deepEqual(d.frames[0]!.paths, []);
  assert.ok(playDiagram.safeParse(d).success);
});

test('moving a player brings the disc and the path start, and stays on the field', () => {
  const f = moveToken(frame, 'o1', 0.6, 1.4);
  assert.deepEqual(f.disc, { x: 0.6, y: 1, holder: 'o1' });
  assert.deepEqual(f.paths[0]!.points, [[0.6, 1], [0, 1]]);
});

test('drawn paths snap to a straight line, a curve or a V, replace the old one, and ignore taps', () => {
  const draw = (fn: (t: number) => [number, number]) => {
    const f = setPath(frame, 'o1', 'cut', Array.from({ length: 400 }, (_, i) => fn(i / 399)));
    assert.equal(f.paths.length, 1);
    return f.paths[0]!.points;
  };
  assert.deepEqual(draw((t) => [t, 0.5 + 0.02 * Math.sin(t * 40)]), [[0, 0.5], [1, 0.515]], 'a wobbly line is straightened');

  // A shaky half circle: smooth, bulging to the same side, with the ends where they were drawn.
  const arc = draw((t) => [0.5 - 0.3 * Math.cos(t * Math.PI) + 0.01 * Math.sin(t * 90), 0.6 - 0.3 * Math.sin(t * Math.PI)]);
  assert.ok(arc.length > 2 && arc.length <= PLAY_LIMITS.points);
  assert.deepEqual(arc[0], [0.2, 0.6]);
  assert.ok(Math.abs(arc[12]![0] - 0.5) < 0.02 && Math.abs(arc[12]![1] - 0.3) < 0.05, `peak at ${arc[12]}`);
  const turns = arc.slice(2).map(([x, y], i) => {
    const [[ax, ay], [bx, by]] = [arc[i]!, arc[i + 1]!];
    return (bx - ax) * (y - by) - (by - ay) * (x - bx);
  });
  assert.ok(turns.every((c) => c > -1e-4), 'it only ever bends one way');

  const v = draw((t) => [0.3 + 0.4 * t + 0.008 * Math.sin(t * 70), 0.8 - 0.5 * (1 - Math.abs(2 * t - 1))]);
  assert.equal(v.length, 3, 'a sharp turn stays sharp');
  assert.ok(Math.abs(v[1]![0] - 0.5) < 0.02 && Math.abs(v[1]![1] - 0.3) < 0.02, `corner at ${v[1]}`);
  const back = draw((t) => [0.5, 0.7 - 0.3 * (1 - Math.abs(2 * t - 1))]);
  assert.ok(back.length === 3 && Math.abs(back[1]![1] - 0.4) < 0.01, 'out and back to the start');
  assert.equal(setPath(frame, 'o1', 'throw', [[0.5, 0.5], [0.501, 0.5]]), frame);
  assert.equal(setPath(frame, 'o1', 'cut', [[0.5, 0.5], [0.54, 0.54]]), frame, 'an off-centre tap keeps the old cut');
});

test('the next step plays out cuts and the throw', () => {
  const o2 = { ...token, id: 'o2', x: 0.2, y: 0.8 };
  let f: Frame = { tokens: [token, o2], disc: { x: 0.5, y: 0.5, holder: 'o1' }, paths: [] };
  f = setPath(f, 'o2', 'cut', [[0.2, 0.8], [0.8, 0.2]]);
  f = setPath(f, 'o1', 'throw', [[0.5, 0.5], [0.79, 0.21]]);
  const next = nextFrame(f);
  assert.deepEqual(next.disc, { x: 0.8, y: 0.2, holder: 'o2' });
  assert.deepEqual(next.paths, []);
  assert.equal(dropDisc(f, 0.1, 0.1).disc.holder, undefined);

  const mid = interpolate(f, next, 0.5);
  assert.deepEqual([mid.tokens[1]!.x, mid.disc.x, mid.disc.holder], [0.5, 0.65, undefined]);
  assert.equal(interpolate(f, next, 1), next);
});

test('a touch finds the player, the disc they hold, or a line', () => {
  const at = (x: number, y: number, f = frame) => hitTest(f, x, y, 350, 430);
  assert.deepEqual(at(175, 215), { type: 'token', id: 'o1' });
  assert.deepEqual(at(189, 229), { type: 'disc' }, 'a held disc sits at the shoulder');
  assert.deepEqual(at(175, 215, { ...frame, disc: { x: 0.5, y: 0.5 }, tokens: [] }), { type: 'disc' });
  assert.deepEqual(at(87, 322), { type: 'path', index: 0 }, 'the middle of a long segment');
  assert.equal(at(300, 100), undefined);
  assert.equal(at(0, 0, { ...frame, paths: [] }), undefined);
});

test('playback follows cuts and throws, and still ends where the next step puts everyone', () => {
  const o2 = { ...token, id: 'o2', x: 0.2, y: 0.8 };
  const a: Frame = {
    tokens: [token, o2],
    disc: { x: 0.5, y: 0.5, holder: 'o1' },
    paths: [
      { token: 'o2', kind: 'cut', points: [[0.2, 0.8], [0.2, 0.4], [0.6, 0.4]] },
      { token: 'o1', kind: 'throw', points: [[0.5, 0.5], [0.5, 0.2], [0.6, 0.2], [0.6, 0.4]] },
    ],
  };
  const close = (p: { x: number; y: number }, x: number, y: number) => assert.ok(Math.hypot(p.x - x, p.y - y) < 1e-9, `${p.x},${p.y}`);
  const b = nextFrame(a);
  const mid = interpolate(a, b, 0.5);
  close(mid.tokens[1]!, 0.2, 0.4); // the corner, not the straight line between the ends
  close(mid.disc, 0.5, 0.2);
  assert.equal(mid.disc.holder, undefined, 'in the air');
  close(interpolate(a, b, 0).tokens[1]!, 0.2, 0.8);

  const moved = interpolate(a, moveToken(b, 'o2', 0.8, 0.6), 0.999999).tokens[1]!;
  assert.ok(Math.hypot(moved.x - 0.8, moved.y - 0.6) < 1e-4, 'no jump at the end');

  const carried: Frame = { ...a, disc: { x: 0.2, y: 0.8, holder: 'o2' }, paths: [a.paths[0]!] };
  const run = interpolate(carried, nextFrame(carried), 0.25);
  assert.deepEqual(run.disc, { x: run.tokens[1]!.x, y: run.tokens[1]!.y, holder: 'o2' }, 'a carried disc stays with its player');
});
