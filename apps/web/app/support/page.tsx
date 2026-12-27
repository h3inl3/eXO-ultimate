import { Info, SupportLink } from '../info';

export const metadata = { title: 'Support · eXO Ultimate' };

export default function Support() {
  return (
    <Info title="Support">
      <p>Questions, problems or ideas? Write to <SupportLink />. Tell us your team’s name and what you were doing, but never send your password.</p>
      <h2>Common questions</h2>
      <h3>How do I join my team?</h3>
      <p>Ask your coach for an invite link, open it, and sign in or create an account. Each link works once and expires after 14 days.</p>
      <h3>I scored a game with no signal. Is it lost?</h3>
      <p>No. It stays on the phone that scored it and uploads when the app is open and has signal. Don’t delete the app before then.</p>
      <h3>I forgot my password.</h3>
      <p>Choose “Forgot your password?” on the sign-in page.</p>
      <h3>How do I delete my account?</h3>
      <p>In the app or on the web: see <a href="/delete-account">Delete your account</a>.</p>
    </Info>
  );
}
