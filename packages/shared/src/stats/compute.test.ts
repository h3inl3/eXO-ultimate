import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_RULES, type EventType, type GameEvent } from '../domain.ts';
import { computeGameStats, rankPlayers, sumStats, type PlayerLine } from './compute.ts';

const LINE = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
const game = (...list: [EventType, Partial<GameEvent>?][]): GameEvent[] =>
  list.map(([type, extra], seq) => ({ id: `e${seq}`, gameId: 'g', seq, type, clientTs: new Date(0).toISOString(), deviceId: 'd', ...extra }));
const start: [EventType, Partial<GameEvent>] = ['point_start', { data: { startOn: 'O', line: LINE } }];

test('a thrower subbed out before the catch is scored keeps the assist', () => {
  const st = computeGameStats(game(
    start,
    ['pickup', { actor: 'a' }],
    ['pass', { actor: 'a', receiver: 'b' }],
    ['pass', { actor: 'b', receiver: 'c' }],
    ['injury_sub', { actor: 'b', receiver: 'h' }],
    ['injury_sub', { actor: 'a', receiver: 'i' }],
    ['goal', { actor: 'c' }],
  ), DEFAULT_RULES);
  assert.deepEqual([st.players.b!.assists, st.players.a!.hockeyAssists], [1, 1]);
  assert.deepEqual([st.players.h!.assists, st.players.i!.hockeyAssists], [0, 0]);
});

test('coming back into the same point does not count it twice', () => {
  const st = computeGameStats(game(
    start,
    ['injury_sub', { actor: 'a', receiver: 'h' }],
    ['injury_sub', { actor: 'h', receiver: 'a' }],
  ), DEFAULT_RULES);
  assert.deepEqual([st.players.a!.pointsPlayed, st.players.h!.pointsPlayed], [1, 1]);
});

test('a callahan is a D and a goal', () => {
  const st = computeGameStats(game(
    ['point_start', { data: { startOn: 'D', line: LINE } }],
    ['pull', { actor: 'a' }],
    ['callahan', { actor: 'b' }],
  ), DEFAULT_RULES);
  const b = st.players.b!;
  assert.deepEqual([b.callahans, b.goals, b.ds, b.plusMinus, st.team.forcedTurnovers, st.team.breaks], [1, 1, 1, 2, 1, 1]);
});

test('season totals add up games and recompute plus/minus', () => {
  const one = computeGameStats(game(start, ['pickup', { actor: 'a' }], ['pass', { actor: 'a', receiver: 'b' }], ['goal', { actor: 'b' }]), DEFAULT_RULES);
  const two = computeGameStats(game(start, ['pickup', { actor: 'a' }], ['throwaway', { actor: 'a' }]), DEFAULT_RULES);
  const season = sumStats([one, two]);
  const a = season.players.a!;
  assert.deepEqual([season.games, a.games, a.pointsPlayed, a.assists, a.throwaways, a.plusMinus], [2, 2, 2, 1, 1, 0]);
  assert.deepEqual([season.team.holds, season.team.holdChances, season.team.turnovers], [1, 2, 1]);
  assert.equal(one.players.a!.pointsPlayed, 1, 'summing must not change the inputs');
});

test('ranking: completion % needs enough throws, ties go to more points played', () => {
  const line = (playerId: string, o: Partial<PlayerLine>) => ({ playerId, goals: 0, throws: 0, completions: 0, pointsPlayed: 0, ...o }) as PlayerLine;
  const lines = [
    line('oneForOne', { throws: 1, completions: 1, goals: 2, pointsPlayed: 1 }),
    line('steady', { throws: 20, completions: 18, goals: 2, pointsPlayed: 9 }),
    line('loose', { throws: 10, completions: 5, goals: 3 }),
  ];
  const ids = (by: 'goals' | 'completionPct') => rankPlayers(lines, by).map((l) => l.playerId);
  assert.deepEqual(ids('completionPct'), ['steady', 'loose', 'oneForOne']);
  assert.deepEqual(ids('goals'), ['loose', 'steady', 'oneForOne']);
});
