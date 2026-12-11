/** What the app keeps on the phone, so scoring works with no signal. */
import * as Crypto from 'expo-crypto';
import Storage from 'expo-sqlite/kv-store';
import type { paths } from '@exo/api-client';
import { serverLog, type GameLog } from '@exo/shared';

export function load<T>(key: string): T | null {
  const v = Storage.getItemSync(key);
  return v ? (JSON.parse(v) as T) : null;
}
export const save = (key: string, value: unknown) => Storage.setItemSync(key, JSON.stringify(value));
export const forget = (key: string) => void Storage.removeItemSync(key);

export function deviceId(): string {
  const saved = load<string>('device');
  if (saved) return saved;
  const id = Crypto.randomUUID();
  save('device', id);
  return id;
}

export const readLog = (gameId: string): GameLog => load<GameLog>(`log:${gameId}`) ?? serverLog();
export const writeLog = (gameId: string, log: GameLog) => save(`log:${gameId}`, log);
export const loggedGames = () => Storage.getAllKeysSync().filter((k) => k.startsWith('log:')).map((k) => k.slice(4));

type Get<P extends keyof paths> = paths[P] extends { get: { responses: { 200: { content: { 'application/json': infer T } } } } } ? T : never;
export type Season = Get<'/v1/teams/{teamId}/seasons'>[number];
export type SeasonData = {
  rules: Season['rules'];
  games: Get<'/v1/seasons/{id}/games'>;
  roster: Get<'/v1/seasons/{id}/roster'>;
  players: Get<'/v1/teams/{teamId}/players'>;
  lines: Get<'/v1/seasons/{id}/lines'>;
};

export type SeasonStats = Get<'/v1/seasons/{id}/stats'>;
export type BoxScore = Get<'/v1/games/{id}/summary'>;
/** What the Stats tab and box score save for reading with no signal. */
export type StatsData = { stats: SeasonStats; players: SeasonData['players'] };
export type BoxData = { box: BoxScore; players: SeasonData['players'] };

export const cachedSeason = (seasonId: string) => load<SeasonData>(`season:${seasonId}`);
