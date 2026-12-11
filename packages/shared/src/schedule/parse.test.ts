import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSchedule } from './parse.ts';

const local = (...a: [number, number, number, number, number]) => new Date(...a).toISOString();

test('CSV: quoted fields, both date styles, 12h and 24h times', () => {
  const r = parseSchedule('﻿Opponent,Date,Time,Location\r\n"Sky, ""High""",2026-04-11,14:30,Field 3\r\nRiptide,4/12/2026,12:05 AM,\r\n\r\n');
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.games, [
    { opponent: 'Sky, "High"', startsAt: local(2026, 3, 11, 14, 30), location: 'Field 3' },
    { opponent: 'Riptide', startsAt: local(2026, 3, 12, 0, 5) },
  ]);
});

test('CSV: bad rows are reported, never guessed', () => {
  const r = parseSchedule('opponent,date,time\nA,2026-02-30,10:00\nB,2026-03-01,13:00 PM\n,2026-03-01,10:00\nC,soon,10:00');
  assert.equal(r.games.length, 0);
  assert.equal(r.errors.length, 4);
  assert.match(parseSchedule('name,when\nA,B').errors[0]!, /first row/);
});

test('ICS: UTC and zoned times, folding, escapes, alarms, cancelled and all-day events', () => {
  const event = (...lines: string[]) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT'].join('\r\n');
  const r = parseSchedule([
    'BEGIN:VCALENDAR',
    event('SUMMARY:vs. Sky', 'DTSTART:20260411T183000Z', 'LOCATION:Park\\, Fiel', ' d 3', 'BEGIN:VALARM', 'SUMMARY:Reminder', 'END:VALARM'),
    event('SUMMARY:Summer', 'DTSTART;TZID=America/New_York:20260711T090000'),
    event('SUMMARY:Winter', 'DTSTART;TZID="America/New_York":20261212T090000'),
    event('SUMMARY:Off', 'STATUS:CANCELLED', 'DTSTART:20260411T183000Z'),
    event('SUMMARY:Tourney', 'DTSTART;VALUE=DATE:20260501'),
    'END:VCALENDAR',
  ].join('\r\n'));
  assert.deepEqual(r.games, [
    { opponent: 'Sky', startsAt: '2026-04-11T18:30:00.000Z', location: 'Park, Field 3' },
    { opponent: 'Summer', startsAt: '2026-07-11T13:00:00.000Z' },
    { opponent: 'Winter', startsAt: '2026-12-12T14:00:00.000Z' },
  ]);
  assert.deepEqual(r.errors, ['Tourney: unreadable date or time']);
});
