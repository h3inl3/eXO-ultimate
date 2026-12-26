import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { GameEvent } from '../domain.ts';
import { ago, currentSeason, gameChip, homeGames, newestEvents } from './live.ts';
import { append, serverLog, undoLast } from './log.ts';

const now = Date.parse('2026-03-14T12:00:00Z');
type Status = 'scheduled' | 'live' | 'final' | 'cancelled';
const game = (id: string, hours: number, status: Status, finalUs: number | null = null, finalThem: number | null = null) =>
  ({ id, startsAt: new Date(now + hours * 3_600_000).toISOString(), status, finalUs, finalThem });
const ids = (list: { id: string }[]) => list.map((g) => g.id);

test('Home shows the live game, what is coming and the latest results', () => {
  const games = [
    game('later', 48, 'scheduled'), game('live', -1, 'live'), game('soon', 3, 'scheduled'), game('off', 5, 'cancelled'),
    game('won', -72, 'final', 15, 11), game('older', -200, 'final', 9, 13), game('abandoned', -100, 'live'), game('missed', -30, 'scheduled'),
  ];
  const home = homeGames(games, now);
  assert.equal(home.live?.id, 'live');
  assert.equal(home.next, undefined);
  assert.deepEqual(ids(home.schedule), ['live', 'soon', 'later', 'won', 'abandoned', 'older']);

  const quiet = homeGames(games.filter((g) => g.id !== 'live'), now);
  assert.equal(quiet.live, undefined, 'a game nobody finished days ago is not live');
  assert.equal(quiet.next?.id, 'soon');
  assert.equal(homeGames([game('late', -2, 'scheduled')], now).next?.id, 'late', 'a late start is still next');
  assert.deepEqual(homeGames([], now).schedule, []);
});

test('a phone follows the newest real copy of a game', () => {
  const e = (id: string, min: number): GameEvent =>
    ({ id, gameId: 'g', seq: min, type: 'timeout', clientTs: new Date(now + min * 60_000).toISOString(), deviceId: 'd' });
  const [a, b, c, x] = [e('a', 0), e('b', 1), e('c', 2), e('x', 1)];
  const shown = (...args: Parameters<typeof newestEvents>) => newestEvents(...args)?.map((v) => v.id).join('') ?? null;
  const pending = append(serverLog([a]), b);

  assert.equal(shown(serverLog(), [a, b], [a]), 'ab', 'a viewer sees the server');
  assert.equal(shown(serverLog(), null, [a]), 'a', 'and the last download with no signal');
  assert.equal(shown(serverLog(), null, null), null);
  assert.equal(shown(pending, [a], null), 'ab', 'the scorer sees taps that have not uploaded');
  assert.equal(shown(pending, [a, x, c], null), 'axc', 'but not after someone else took over');
  assert.equal(shown(pending, null, [a, x, c]), 'axc', 'even once the signal is gone');
  assert.equal(shown(serverLog([a, b, c]), null, [a]), 'abc', 'an uploaded log beats an older download');
  assert.equal(shown(serverLog([a]), null, [a, b]), 'ab', 'and an older log loses to a newer one');
  assert.equal(shown(undoLast(serverLog([a, b])), null, [a, b]), 'a', 'an undo with no signal shows at once');
});

test('schedule labels', () => {
  const chip = (g: Parameters<typeof gameChip>[0]) => gameChip(g, now)?.label;
  assert.deepEqual(
    [game('a', -1, 'live'), game('b', -99, 'live'), game('c', -9, 'final', 15, 11), game('d', -9, 'final', 12, 13), game('e', -9, 'final', 8, 8), game('f', 9, 'scheduled')].map(chip),
    ['LIVE', 'Unfinished', 'W 15–11', 'L 12–13', 'T 8–8', undefined],
  );
});

test('the current season has started, unless none has', () => {
  const s = (startsOn: string) => ({ startsOn });
  const all = [s('2026-09-01'), s('2026-02-01'), s('2025-09-01')];
  assert.equal(currentSeason(all, '2026-03-14')?.startsOn, '2026-02-01');
  assert.equal(currentSeason(all, '2025-01-01')?.startsOn, '2025-09-01');
  assert.equal(currentSeason([], '2026-03-14'), undefined);
});

test('score age, including a scorer whose clock runs ahead', () => {
  const at = (min: number) => ago(new Date(now - min * 60_000).toISOString(), now);
  assert.deepEqual([at(-5), at(0.5), at(4), at(125), at(60 * 24 * 3)], ['just now', 'just now', '4 min ago', '2 h ago', '3 days ago']);
});
