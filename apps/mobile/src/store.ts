/** What the app keeps on the phone, so scoring works with no signal. */
import * as Crypto from 'expo-crypto';
import Storage from 'expo-sqlite/kv-store';
import type { paths } from '@exo/api-client';
import { serverLog, type GameLog, type PlayDiagram, type PlayKind } from '@exo/shared';

export function load<T>(key: string): T | null {
  const v = Storage.getItemSync(key);
  return v ? (JSON.parse(v) as T) : null;
}
export const save = (key: string, value: unknown) => Storage.setItemSync(key, JSON.stringify(value));
export const forget = (key: string) => void Storage.removeItemSync(key);
/** Everything, including games that never uploaded. Only for a deleted account. */
export const forgetAll = () => Storage.clearSync();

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

export type PlayItem = Get<'/v1/teams/{teamId}/plays'>[number];
export type Play = PlayItem & { diagram: PlayDiagram };
export const cachedPlay = (id: string) => load<Play>(`play:${id}`);
export const cachePlay = (p: Play) => save(`play:${p.id}`, p);

/** Unsaved work on a play, kept until it's saved or discarded. `version` is the one it started from; a new play has none. */
export type PlayDraft = { version?: number; name: string; kind: PlayKind; tagText: string; diagram: PlayDiagram };
/** `id` is the play's, or for a new play one made up on this phone. */
export const draftKey = (teamId: string, id: string) => `draft:${teamId}:${id}`;
export function playDrafts(teamId: string) {
  const prefix = draftKey(teamId, '');
  return new Map(Storage.getAllKeysSync().filter((k) => k.startsWith(prefix)).map((k) => [k.slice(prefix.length), load<PlayDraft>(k)!]));
}
