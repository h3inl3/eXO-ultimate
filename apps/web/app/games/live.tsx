'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ago, describeEvent, HERO_ORANGE, LIVE_POLL_MS, liveState, ON_ORANGE, phaseText, type GameEvent, type SeasonRules } from '@exo/shared';

/** A live game's score, kept up to date while the page is visible. `names` also shows the line and latest plays. */
export function LiveCard({
  gameId, us, them, rules, initial, names, children,
}: { gameId: string; us: string; them: string; rules: SeasonRules; initial: GameEvent[]; names?: Record<string, string>; children?: ReactNode }) {
  const router = useRouter();
  const [events, setEvents] = useState(initial);
  // Set in the browser only, so the first render matches the server's.
  const [now, setNow] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const state = liveState(events, rules);
  const over = state?.phase === 'final';

  useEffect(() => {
    setNow(Date.now());
    if (over) return;
    let busy = false;
    let left = false;
    const poll = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const res = await fetch(`/games/${gameId}/events`, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
        if (!res.ok) throw new Error(String(res.status));
        const fresh = (await res.json()) as GameEvent[];
        if (left) return;
        setEvents(fresh);
        setFailed(false);
      } catch {
        if (!left) setFailed(true);
      } finally {
        busy = false;
        if (!left) setNow(Date.now());
      }
    };
    const timer = setInterval(poll, LIVE_POLL_MS);
    document.addEventListener('visibilitychange', poll);
    return () => {
      left = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [gameId, over]);

  // The rest of the page (box score, schedule) comes from the server; it catches up after each point.
  const score = state && `${state.us}-${state.them}-${over}`;
  const shown = useRef(score);
  useEffect(() => {
    if (shown.current === score) return;
    shown.current = score;
    router.refresh();
  }, [score, router]);

  const name = (id?: string) => (id && names?.[id]) || 'Unknown';
  const last = events.at(-1);
  return (
    <section
      aria-label={`${us} against ${them}`}
      style={{ borderRadius: 20, padding: 24, background: 'var(--hero)', color: '#FFFFFF', display: 'flex', flexDirection: 'column', gap: 16 }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <span style={{ fontSize: 14, fontWeight: 600 }}>
          {last ? now && `Last play ${ago(last.clientTs, now)}` : 'Waiting for the first point'}
        </span>
        <span style={{ padding: '4px 10px', borderRadius: 999, fontSize: 12, fontWeight: 700, background: HERO_ORANGE, color: ON_ORANGE }}>
          {over ? 'FINAL' : 'LIVE'}
        </span>
      </div>
      {state ? (
        <div aria-live="polite" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-around', gap: 12 }}>
          <Score name={us} value={state.us} />
          <div style={{ fontSize: 14, textAlign: 'center' }}>
            {!over && <>Pt {state.point}<br /></>}
            {phaseText(state)}
          </div>
          <Score name={them} value={state.them} />
        </div>
      ) : (
        <p style={{ margin: 0 }}>The score can&apos;t be shown: the season&apos;s rules changed after this game started.</p>
      )}
      {failed && <p role="alert" style={{ margin: 0, fontSize: 14 }}>Can&apos;t refresh the score. Still trying; reload the page if this stays.</p>}
      {names && state && (
        <>
          {!over && state.phase !== 'between_points' && (
            <p style={{ margin: 0 }}><b>On the field:</b> {state.line.map(name).join(', ')}</p>
          )}
          {last && (
            <ol aria-label="Latest plays, newest first" style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 4 }}>
              {events.slice(-8).reverse().map((e) => <li key={e.id}>{describeEvent(e, name)}</li>)}
            </ol>
          )}
        </>
      )}
      {children}
    </section>
  );
}

function Score({ name, value }: { name: string; value: number }) {
  return (
    <div style={{ textAlign: 'center' }}>
      <div style={{ fontSize: 14, fontWeight: 600 }}>{name}</div>
      <div className="num" style={{ fontSize: 64, fontWeight: 700, lineHeight: 1 }}>{value}</div>
    </div>
  );
}
