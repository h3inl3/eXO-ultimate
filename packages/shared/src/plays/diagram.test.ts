import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playDiagram } from '../schemas.ts';
import { emptyDiagram, type Frame } from './diagram.ts';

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
