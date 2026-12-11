import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { GameEvent } from '../domain.ts';
import { acknowledge, append, nextBatch, serverLog, undoLast, type GameLog } from './log.ts';

const ev = (id: string, seq: number): GameEvent => ({ id, gameId: 'g', seq, type: 'timeout', clientTs: new Date(0).toISOString(), deviceId: 'd' });
const add = (log: GameLog, id: string) => append(log, ev(id, log.events.length));

/** The server's rules for a batch: drop `removed`, add unknown events, require seq 0, 1, 2… */
function receive(stored: GameEvent[], batch: NonNullable<ReturnType<typeof nextBatch>>): GameEvent[] {
  const kept = stored.filter((e) => !batch.removed.includes(e.id));
  const next = [...kept, ...batch.events.filter((e) => !kept.some((k) => k.id === e.id))].sort((a, b) => a.seq - b.seq);
  assert.ok(next.every((e, i) => e.seq === i), 'server would answer 409');
  return next;
}
const ids = (events: GameEvent[]) => events.map((e) => e.id);

test('undo before and after upload both leave the server matching the phone', () => {
  let log = add(add(serverLog(), 'a'), 'b');
  log = add(undoLast(log), 'c'); // b never left the phone
  let batch = nextBatch(log)!;
  let server = receive([], batch);
  log = acknowledge(log, batch);
  assert.deepEqual(ids(server), ['a', 'c']);
  assert.equal(nextBatch(log), null);

  log = add(undoLast(log), 'd'); // c is on the server
  batch = nextBatch(log)!;
  server = receive(server, batch);
  assert.deepEqual(ids(server), ['a', 'd']);
  assert.equal(nextBatch(acknowledge(log, batch)), null);
});

test('an undo made while an upload is in flight is sent next time', () => {
  let log = add(add(serverLog(), 'a'), 'b');
  const first = nextBatch(log)!;
  log = add(undoLast(log), 'c');
  let server = receive([], first);
  log = acknowledge(log, first);
  server = receive(server, nextBatch(log)!);
  assert.deepEqual(ids(server), ['a', 'c']);
});

test('a lost reply is harmless, even when the stored event is then undone', () => {
  let log = add(add(serverLog(), 'a'), 'b');
  const server = receive([], nextBatch(log)!); // stored, but the phone never hears back
  assert.deepEqual(ids(receive(server, nextBatch(log)!)), ['a', 'b'], 'retry stores one copy');
  log = add(undoLast(log), 'c');
  assert.deepEqual(ids(receive(server, nextBatch(log)!)), ['a', 'c']);
});

test('a long offline game uploads in chunks', () => {
  let log = serverLog();
  for (let i = 0; i < 501; i++) log = add(log, `e${i}`);
  const first = nextBatch(log)!;
  assert.equal(first.events.length, 500);
  assert.equal(nextBatch(acknowledge(log, first))!.events.length, 1);
});
