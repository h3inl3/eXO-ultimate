import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playDiagram } from '../schemas.ts';
import {
  addToken, dropDisc, emptyDiagram, interpolate, moveToken, nextFrame, PLAY_LIMITS, removeToken, setPath, type Frame,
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

test('drawn paths are thinned, keep their ends, replace the old one, and ignore taps', () => {
  const drawn = Array.from({ length: 400 }, (_, i): [number, number] => [i / 399, 0.5]);
  const f = setPath(frame, 'o1', 'cut', drawn);
  assert.equal(f.paths.length, 1);
  assert.equal(f.paths[0]!.points.length, PLAY_LIMITS.points);
  assert.deepEqual([f.paths[0]!.points[0], f.paths[0]!.points.at(-1)], [[0, 0.5], [1, 0.5]]);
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
