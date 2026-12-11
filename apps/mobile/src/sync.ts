/** Moves a game's events between the phone and the server. Never discards local events by itself. */
import { acknowledge, nextBatch, serverLog, type GameEvent } from '@exo/shared';
import { api } from './session';
import { deviceId, loggedGames, readLog, save, writeLog, type Season, type SeasonData } from './store';
import { apiError } from './ui';

export type SyncStatus =
  | { kind: 'synced' }
  | { kind: 'offline' }
  /** Another device holds the game. */
  | { kind: 'taken' }
  /** The server refused the events; the scorer has to decide. */
  | { kind: 'problem'; message: string };

const params = (gameId: string) => ({ path: { id: gameId }, header: { 'x-device-id': deviceId() } });
const retryable = (status: number) => status === 401 || status === 429 || status >= 500;
const running = new Map<string, Promise<SyncStatus>>();

/** One upload at a time per game; callers that arrive meanwhile share it. */
export function syncGame(gameId: string): Promise<SyncStatus> {
  let p = running.get(gameId);
  if (!p) {
    p = upload(gameId).finally(() => running.delete(gameId));
    running.set(gameId, p);
  }
  return p;
}

async function upload(gameId: string): Promise<SyncStatus> {
  try {
    let claimed = false;
    for (;;) {
      const batch = nextBatch(readLog(gameId));
      if (!batch) return { kind: 'synced' };
      const res = await api.POST('/v1/games/{id}/events/batch', { params: params(gameId), body: batch });
      if (!res.error) {
        writeLog(gameId, acknowledge(readLog(gameId), batch));
        continue;
      }
      if (retryable(res.response.status)) return { kind: 'offline' };
      const message = apiError(res.error);
      // Claimed on first upload rather than on opening, so scoring can start with no signal.
      if (message !== 'claim the game first' || claimed) return { kind: 'problem', message };
      const claim = await api.POST('/v1/games/{id}/claim', { params: params(gameId), body: {} });
      if (claim.error) {
        if (retryable(claim.response.status)) return { kind: 'offline' };
        const why = apiError(claim.error);
        return why === 'game is claimed by another device' ? { kind: 'taken' } : { kind: 'problem', message: why };
      }
      claimed = true;
    }
  } catch {
    return { kind: 'offline' };
  }
}

export async function syncAll() {
  for (const id of loggedGames()) if (nextBatch(readLog(id))) await syncGame(id);
}

/** Gives up after a few seconds, so one bar of signal can't hold the screen. */
async function serverEvents(gameId: string) {
  const res = await Promise.race([
    api.GET('/v1/games/{id}/events', { params: { path: { id: gameId } } }),
    new Promise<never>((_, reject) => setTimeout(reject, 5000)),
  ]);
  return res.data as GameEvent[] | undefined;
}

/** Picks up events recorded elsewhere, only when this phone has nothing of its own waiting. */
export async function refresh(gameId: string) {
  if (nextBatch(readLog(gameId))) return;
  const events = await serverEvents(gameId).catch(() => undefined);
  if (events && !nextBatch(readLog(gameId))) writeLog(gameId, serverLog(events));
}

/** Replaces this phone's events with the server's, optionally taking the game from another device first. */
export async function adoptServerCopy(gameId: string, takeOver: boolean): Promise<string | null> {
  try {
    if (takeOver) {
      const claim = await api.POST('/v1/games/{id}/claim', { params: params(gameId), body: { force: true } });
      if (claim.error) return apiError(claim.error);
    }
    const events = await serverEvents(gameId);
    if (!events) return 'Could not load the game from the server.';
    writeLog(gameId, serverLog(events));
    return null;
  } catch {
    return 'No signal. Nothing was changed.';
  }
}

/** Everything scoring needs about a season, saved for later. Throws when it can't all be fetched. */
export async function fetchSeason(teamId: string, season: Season): Promise<SeasonData> {
  const path = { id: season.id };
  const [games, roster, players, lines] = await Promise.all([
    api.GET('/v1/seasons/{id}/games', { params: { path } }),
    api.GET('/v1/seasons/{id}/roster', { params: { path } }),
    api.GET('/v1/teams/{teamId}/players', { params: { path: { teamId }, query: { includeInactive: 'true' } } }),
    api.GET('/v1/seasons/{id}/lines', { params: { path } }),
  ]);
  if (!games.data || !roster.data || !players.data || !lines.data) {
    throw games.error ?? roster.error ?? players.error ?? lines.error;
  }
  const data = { rules: season.rules, games: games.data, roster: roster.data, players: players.data, lines: lines.data };
  save(`season:${season.id}`, data);
  return data;
}
