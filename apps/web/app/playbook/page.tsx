import { redirect } from 'next/navigation';
import { ON_ORANGE } from '@exo/shared';
import { isStaff, session } from '../../lib/session';
import { btn } from '../styles';
import { KINDS } from './kinds';

const chip = { padding: '2px 8px', borderRadius: 999, fontSize: 12, fontWeight: 700 } as const;

export default async function Playbook() {
  const s = await session();
  if (!s) redirect('/auth/login?returnTo=/playbook');
  if (!s.team) redirect('/');
  const plays = (await s.client.GET('/v1/teams/{teamId}/plays', { params: { path: { teamId: s.team.id } } })).data;

  return (
    <div style={{ maxWidth: 960, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 24 }}>
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
        <h1 style={{ margin: 0, fontSize: 36 }}>Playbook</h1>
        {isStaff(s.team.role) && (
          <a
            href="/playbook/new"
            style={{ ...btn, border: 0, background: 'var(--orange)', color: ON_ORANGE, fontWeight: 700, display: 'flex', alignItems: 'center', textDecoration: 'none' }}
          >
            New play
          </a>
        )}
      </header>
      {!plays && <p role="alert">Couldn&apos;t load the playbook. Reload the page.</p>}
      {plays?.length === 0 && <p style={{ margin: 0, color: 'var(--muted)' }}>No plays yet.</p>}
      {!!plays?.length && (
        <ul style={{ margin: 0, padding: 0, listStyle: 'none', borderRadius: 20, background: 'var(--surface)', border: '1px solid var(--line)' }}>
          {plays.map((p, i) => (
            <li key={p.id} style={{ borderTop: i ? '1px solid var(--line)' : 0 }}>
              <a href={`/playbook/${p.id}`} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, minHeight: 52, padding: '4px 20px', color: 'var(--text)', textDecoration: 'none' }}>
                <span style={{ fontWeight: 600, marginRight: 'auto', overflowWrap: 'anywhere' }}>{p.name}</span>
                {p.tags.map((t) => <span key={t} style={{ ...chip, background: 'var(--surface2)' }}>{t}</span>)}
                <span style={{ ...chip, background: 'var(--chipBlue)' }}>{KINDS[p.kind]}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
