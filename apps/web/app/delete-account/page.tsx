import { session } from '../../lib/session';
import { deleteAccount } from '../actions';
import { Info, SupportLink } from '../info';
import { btn } from '../styles';
import { ActionForm } from '../ui';

export const metadata = { title: 'Delete your account · eXO Ultimate' };

// Public: Google Play links here, so it has to explain itself to someone who is signed out.
export default async function DeleteAccount() {
  const s = await session();
  return (
    <Info title="Delete your eXO Ultimate account">
      <p>You can delete your account here, or in the mobile app: open Home, tap the account button at the top, then “Delete account”.</p>
      <h2>What is deleted</h2>
      <ul>
        <li>Your sign-in, email address and name.</li>
        <li>Your membership of every team, and your email address on their rosters.</li>
        <li>Any team where you are the only member, with its roster, games, stats and plays. Players who never joined with an account don’t count as members.</li>
      </ul>
      <h2>What stays</h2>
      <ul>
        <li>Your roster spot (name, number, position and gender match) and your stats on teams that have other members. They belong to the team; ask a coach to remove or rename you.</li>
        <li>Database backups, for up to 7 days, and server logs, for up to 30 days.</li>
      </ul>
      <p>If you are the only owner of a team with other members, make someone else an owner first, or remove the others. You can do both on the Roster page.</p>
      {s ? (
        <ActionForm action={deleteAccount} style={{ display: 'flex', flexDirection: 'column', alignItems: 'start', gap: 12, marginTop: 24 }}>
          <span>Signed in as <strong>{s.me.email}</strong></span>
          <label style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 44 }}>
            <input type="checkbox" name="sure" required style={{ width: 20, height: 20 }} />
            I understand this can’t be undone.
          </label>
          <button style={{ ...btn, borderColor: 'var(--text)' }}>Delete my account</button>
        </ActionForm>
      ) : (
        <p><a href="/auth/login?returnTo=/delete-account">Sign in to delete your account</a></p>
      )}
      <p>Can’t sign in? Write to <SupportLink /> from the address you signed up with.</p>
    </Info>
  );
}
