/**
 * CSV / ICS schedule parsing. Runs on the client so the user can preview before importing;
 * times without a zone are read in the device's local time.
 */
import { gameCreate, type GameCreate } from '../schemas.ts';

export interface ParsedSchedule {
  games: GameCreate[];
  /** One message per row or event that could not be read. */
  errors: string[];
}

export function parseSchedule(text: string): ParsedSchedule {
  const clean = text.replace(/^﻿/, '');
  return clean.trimStart().startsWith('BEGIN:VCALENDAR') ? parseIcs(clean) : parseCsv(clean);
}

function add(out: ParsedSchedule, label: string, opponent: string, startsAt: Date | null, location: string) {
  if (!startsAt) return void out.errors.push(`${label}: unreadable date or time`);
  const game = gameCreate.safeParse({ opponent, startsAt: startsAt.toISOString(), ...(location.trim() && { location: location.trim() }) });
  if (game.success) out.games.push(game.data);
  else out.errors.push(`${label}: missing or too long ${game.error.issues.map((i) => i.path.join('.')).join(', ')}`);
}

/** Null for out-of-range parts, which Date would silently roll over (Feb 30 → Mar 2). */
function toDate(y: number, mo: number, d: number, h: number, mi: number, zone?: string): Date | null {
  const utc = Date.UTC(y, mo - 1, d, h, mi);
  const check = new Date(utc);
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d || h > 23 || mi > 59) return null;
  if (!zone) return new Date(y, mo - 1, d, h, mi);
  if (zone === 'UTC') return check;
  try {
    const format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
    });
    const offset = (t: number) => {
      const p = Object.fromEntries(format.formatToParts(t).map((x) => [x.type, Number(x.value)]));
      return Date.UTC(p.year!, p.month! - 1, p.day, p.hour, p.minute) - t;
    };
    // Twice, so times next to a daylight-saving change get the offset of the result, not of the guess.
    return new Date(utc - offset(utc - offset(utc)));
  } catch {
    return null; // not an IANA zone name
  }
}

/** A date (YYYY-MM-DD or M/D/YYYY) and time (14:30 or 2:30 PM) in the device's zone; null if unreadable. */
export function parseLocalDateTime(date: string, time: string): Date | null {
  const iso = date.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const us = date.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const t = time.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap])?\.?(?:m\.?)?$/i);
  const ymd = iso ? [iso[1], iso[2], iso[3]] : us ? [us[3], us[1], us[2]] : null;
  if (!ymd || !t) return null;
  let hour = Number(t[1]);
  if (t[3]) hour = hour >= 1 && hour <= 12 ? (hour % 12) + (t[3].toLowerCase() === 'p' ? 12 : 0) : 99;
  return toDate(Number(ymd[0]), Number(ymd[1]), Number(ymd[2]), hour, Number(t[2]));
}

/** Comma-separated rows with "quoted, fields" and "" escapes. */
function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { rows.push([...row, cell]); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  rows.push([...row, cell]);
  return rows;
}

/** Header row with `opponent`, `date` (YYYY-MM-DD or M/D/YYYY), `time` (14:30 or 2:30 PM), optional `location`. */
function parseCsv(text: string): ParsedSchedule {
  const out: ParsedSchedule = { games: [], errors: [] };
  const [header = [], ...rows] = csvRows(text);
  const col = Object.fromEntries(header.map((h, i) => [h.trim().toLowerCase(), i]));
  if (!['opponent', 'date', 'time'].every((k) => k in col)) {
    return { games: [], errors: ['The first row must name the columns: opponent, date, time, location'] };
  }
  rows.forEach((row, n) => {
    if (row.every((c) => !c.trim())) return;
    const get = (k: string) => (row[col[k] ?? -1] ?? '').trim();
    const startsAt = parseLocalDateTime(get('date'), get('time'));
    add(out, `Row ${n + 2}`, get('opponent'), startsAt, get('location'));
  });
  return out;
}

const unescapeIcs = (s: string) => s.replace(/\\([\;,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? ' ' : c));

// shortcut: recurring events (RRULE) import only their first date; expand them if a league publishes schedules that way.
function parseIcs(text: string): ParsedSchedule {
  const out: ParsedSchedule = { games: [], errors: [] };
  let event: Record<string, { params: string; value: string }> | null = null;
  let alarm = false; // VALARM has its own SUMMARY
  let n = 0;
  for (const line of text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
    if (line === 'BEGIN:VEVENT') event = {};
    else if (line === 'BEGIN:VALARM') alarm = true;
    else if (line === 'END:VALARM') alarm = false;
    else if (line === 'END:VEVENT' && event) {
      n++;
      const { SUMMARY, DTSTART, LOCATION, STATUS } = event;
      event = null;
      if (STATUS?.value === 'CANCELLED') continue;
      const opponent = unescapeIcs(SUMMARY?.value ?? '').trim().replace(/^(vs\.?|@)\s+/i, '');
      const m = DTSTART?.value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})\d{2}(Z?)$/);
      const zone = m?.[6] ? 'UTC' : DTSTART?.params.match(/TZID="?([^";:]+)/)?.[1];
      // All-day events have no start time; report them instead of inventing one.
      const startsAt = m ? toDate(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]), zone) : null;
      add(out, opponent || `Event ${n}`, opponent, startsAt, unescapeIcs(LOCATION?.value ?? ''));
    } else if (event && !alarm) {
      const m = line.match(/^([A-Z-]+)((?:;[^=;:]+=(?:"[^"]*"|[^;:]*))*):(.*)$/);
      if (m) event[m[1]!] = { params: m[2]!, value: m[3]! };
    }
  }
  return out;
}
