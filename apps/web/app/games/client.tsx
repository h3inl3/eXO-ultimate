'use client';
// Game times are formatted and read here, in the browser: the server runs in UTC.
import { useEffect, useState, useSyncExternalStore, useTransition } from 'react';
import { parseSchedule, type ParsedSchedule } from '@exo/shared';
import { importGames, type Result } from '../actions';
import { btn, field } from '../styles';

const format = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const never = () => () => {};

export function LocalTime({ iso }: { iso: string }) {
  // Empty on the server and during hydration, so the two always match.
  const text = useSyncExternalStore(never, () => format(iso), () => '');
  return <time dateTime={iso}>{text}</time>;
}

/** A date-time field that submits `startsAt` as an absolute ISO time. */
export function StartsAt({ defaultIso }: { defaultIso?: string }) {
  const [local, setLocal] = useState('');
  useEffect(() => {
    if (!defaultIso) return;
    const d = new Date(defaultIso);
    setLocal(new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16));
  }, [defaultIso]);
  const date = new Date(local);
  return (
    <>
      <input type="datetime-local" required value={local} onChange={(e) => setLocal(e.target.value)} aria-label="Date and time" style={field} />
      <input type="hidden" name="startsAt" value={Number.isNaN(date.getTime()) ? '' : date.toISOString()} />
    </>
  );
}

const MAX = 200; // the API's limit per import

export function ImportSchedule({ seasonId }: { seasonId: string }) {
  const [parsed, setParsed] = useState<ParsedSchedule | null>(null);
  const [result, setResult] = useState<Result>(null);
  const [pending, start] = useTransition();
  const count = parsed?.games.length ?? 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <p style={{ margin: 0, color: 'var(--muted)', fontSize: 14 }}>
        A calendar file (.ics), or a CSV whose first row is <code>opponent,date,time,location</code> with dates as 2026-04-11 or 4/11/2026.
      </p>
      <input
        type="file"
        accept=".ics,.csv,text/calendar,text/csv"
        aria-label="Schedule file"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = ''; // so choosing the same file again re-reads it
          if (!file) return;
          setResult(null);
          setParsed(parseSchedule(await file.text()));
        }}
      />
      {parsed && parsed.errors.length > 0 && (
        <div role="alert">
          <strong>{parsed.errors.length} not read:</strong>
          <ul style={{ margin: '4px 0' }}>{parsed.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
        </div>
      )}
      {parsed && count > 0 && (
        <>
          <ul style={{ margin: 0, maxHeight: 240, overflow: 'auto' }}>
            {parsed.games.map((g, i) => (
              <li key={i}>
                <LocalTime iso={g.startsAt} /> · vs {g.opponent}
                {g.location && ` · ${g.location}`}
              </li>
            ))}
          </ul>
          {count > MAX && <p role="alert" style={{ margin: 0 }}>Over {MAX} games: split the file.</p>}
          <button
            type="button"
            disabled={pending || count > MAX}
            style={{ ...btn, alignSelf: 'start' }}
            onClick={() =>
              start(async () => {
                const res = await importGames(seasonId, parsed.games);
                setResult(res);
                if (!res?.error) setParsed(null);
              })
            }
          >
            Import {count} {count === 1 ? 'game' : 'games'}
          </button>
        </>
      )}
      {parsed && count === 0 && parsed.errors.length === 0 && <p style={{ margin: 0 }}>No games found in that file.</p>}
      {result?.error && <p role="alert" style={{ margin: 0, fontWeight: 700 }}>Error: {result.error}</p>}
      {result?.message && <p role="status" style={{ margin: 0, color: 'var(--muted)' }}>{result.message}</p>}
    </div>
  );
}
