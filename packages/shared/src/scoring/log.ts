/**
 * A device's copy of a game's events, and what the server still needs to hear.
 * Pure, so the offline sync rules are tested without a phone.
 */
import type { GameEvent } from '../domain.ts';

export interface GameLog {
  events: GameEvent[];
  /** Ids the server has acknowledged. */
  sent: string[];
  /** Ids undone here and not yet confirmed removed on the server. */
  undone: string[];
}

/** The most events `POST /games/:id/events/batch` takes at once. */
const BATCH = 500;

/** A log matching the server's `events`; empty for a game nobody has scored. */
export const serverLog = (events: GameEvent[] = []): GameLog => ({ events, sent: events.map((e) => e.id), undone: [] });

export const append = (log: GameLog, e: GameEvent): GameLog => ({ ...log, events: [...log.events, e] });

export function undoLast(log: GameLog): GameLog {
  const last = log.events.at(-1);
  if (!last) return log;
  // Listed even if never acknowledged: the server may have stored it and the reply got lost.
  return { events: log.events.slice(0, -1), sent: log.sent.filter((id) => id !== last.id), undone: [...log.undone, last.id] };
}

/** The next upload, or null when the server is up to date. */
export function nextBatch(log: GameLog): { events: GameEvent[]; removed: string[] } | null {
  const sent = new Set(log.sent);
  const events = log.events.filter((e) => !sent.has(e.id)).slice(0, BATCH);
  return events.length || log.undone.length ? { events, removed: log.undone } : null;
}

/** Applies a successful upload to the log as it is *now*: events may have been added or undone meanwhile. */
export function acknowledge(log: GameLog, batch: { events: GameEvent[]; removed: string[] }): GameLog {
  const removed = new Set(batch.removed);
  const sent = new Set([...log.sent, ...batch.events.map((e) => e.id)]);
  return {
    events: log.events,
    sent: log.events.map((e) => e.id).filter((id) => sent.has(id)),
    undone: log.undone.filter((id) => !removed.has(id)),
  };
}
