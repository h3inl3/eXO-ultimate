import { Info } from '../info';

export const metadata = { title: 'Support · eXO Ultimate' };

export default function Support() {
  return (
    <Info title="Support">
      <h2>How do I join my team?</h2>
      <p>Ask your coach for an invite link, open it, and sign in. Each link works once and expires after 14 days. New accounts are closed for now.</p>
      <h2>I scored a game with no signal. Is it lost?</h2>
      <p>No. It stays on the phone that scored it and uploads when the app is open and has signal. Don’t delete the app before then.</p>
      <h2>I forgot my password.</h2>
      <p>Choose “Forgot your password?” on the sign-in page.</p>
      <h2>How do I delete my account?</h2>
      <p>In the app or on the web: see <a href="/delete-account">Delete your account</a>.</p>
    </Info>
  );
}
