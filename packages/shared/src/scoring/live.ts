/** What people following a game see, and which games a team's Home shows. */
import type { GameEvent, SeasonRules } from '../domain.ts';
import type { GameKind } from '../theme.ts';
import { nextBatch, type GameLog } from './log.ts';
import { replay, type ScoringState } from './machine.ts';

/** How often a viewer asks for new events. */
export const LIVE_POLL_MS = 10_000;

/** The game as of its last event, or null when the events don't fit the season's rules (say, edited mid-game). */
export function liveState(events: readonly GameEvent[], rules: SeasonRules): ScoringState | null {
  try {
    return replay(events, rules);
  } catch {
    return null;
  }
}

/**
 * The events a phone should show for a game it is following. `server` is null with no signal; `saved` is what it
 * downloaded last. Taps still waiting to upload count only on top of the same game: after someone else takes over
 * scoring, theirs is the real one.
 */
export function newestEvents(log: GameLog, server: GameEvent[] | null, saved: GameEvent[] | null): GameEvent[] | null {
  const theirs = server ?? saved;
  const known = new Set([...log.events.map((e) => e.id), ...log.undone]);
  if (nextBatch(log) && (theirs ?? []).every((e) => known.has(e.id))) return log.events;
  if (server || !log.events.length) return theirs;
  const last = (events: GameEvent[]) => Date.parse(events.at(-1)?.clientTs ?? '') || 0;
  return saved && last(saved) > last(log.events) ? saved : log.events;
}

export function phaseText(s: ScoringState): string {
  switch (s.phase) {
    case 'offense': return 'Offense';
    case 'defense': return 'Defense';
    case 'pulling': return 'Pulling';
    case 'final': return 'Final';
    case 'between_points': return s.halftimeDue ? 'Halftime' : 'Between points';
  }
}

/** One event in a few words. `n` turns a player id into a name. */
export function describeEvent(e: GameEvent, n: (id?: string) => string): string {
  switch (e.type) {
    case 'point_start': return `Point start (${e.data?.startOn ?? 'next'})`;
    case 'pass': return `${n(e.actor)} → ${n(e.receiver)}`;
    case 'pickup': return `Pickup ${n(e.actor)}`;
    case 'pull': return `Pull (${n(e.actor)}) ${e.data?.pullResult ?? ''}`;
    case 'goal': return `GOAL ${n(e.actor)}`;
    case 'd_block': return `D ${n(e.actor)}`;
    case 'opp_goal': return 'Opponent scores';
    case 'opp_turnover': return 'Opponent turnover';
    case 'injury_sub': return `${n(e.receiver)} in for ${n(e.actor)}`;
    default: return `${e.type.replace('_', ' ')}${e.actor ? ` ${n(e.actor)}` : ''}`;
  }
}

/** "4 min ago", for how old a score is: the scorer may have no signal. */
export function ago(iso: string, now: number): string {
  const min = Math.floor((now - Date.parse(iso)) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return min < 48 * 60 ? `${Math.floor(min / 60)} h ago` : `${Math.floor(min / 1440)} days ago`;
}

type Game = { startsAt: string; status: 'scheduled' | 'live' | 'final' | 'cancelled'; finalUs: number | null; finalThem: number | null };
const HOUR = 3_600_000;
/** A game left "live" since before yesterday was never finished, so it isn't being played now. */
const isLive = (g: Game, now: number) => g.status === 'live' && Date.parse(g.startsAt) > now - 24 * HOUR;

/** The season under way: the latest that has started, else the first to come. `today` is YYYY-MM-DD. */
export function currentSeason<T extends { startsOn: string }>(seasons: readonly T[], today: string): T | undefined {
  const latest = [...seasons].sort((a, b) => b.startsOn.localeCompare(a.startsOn));
  return latest.find((s) => s.startsOn <= today) ?? latest.at(-1);
}

/** Home's main card (the live game, else the next one) and a short schedule: what's coming, then the latest played. */
export function homeGames<T extends Game>(games: readonly T[], now: number) {
  const byStart = [...games].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const live = byStart.filter((g) => isLive(g, now)).at(-1);
  // Games start late, so one stays "next" for a few hours past its time.
  const coming = byStart.filter((g) => g.status === 'scheduled' && Date.parse(g.startsAt) > now - 6 * HOUR);
  const played = byStart.filter((g) => g !== live && (g.status === 'final' || g.status === 'live')).reverse();
  return { live, next: live ? undefined : coming[0], schedule: [...(live ? [live] : []), ...coming.slice(0, 3), ...played.slice(0, 3)] };
}

/** The label at the end of a schedule row; none for a game still to come. */
export function gameChip(g: Game, now: number): { label: string; kind: GameKind } | null {
  if (g.status === 'live') return isLive(g, now) ? { label: 'LIVE', kind: 'live' } : { label: 'Unfinished', kind: 'loss' };
  if (g.status !== 'final') return null;
  const [us, them] = [g.finalUs ?? 0, g.finalThem ?? 0];
  return { label: `${us > them ? 'W' : us < them ? 'L' : 'T'} ${us}–${them}`, kind: us > them ? 'win' : 'loss' };
}
