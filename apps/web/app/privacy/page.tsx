import { Info, SupportLink } from '../info';

export const metadata = { title: 'Privacy · eXO Ultimate' };

// Must match what the code stores. Update it, and the date, when that changes.
export default function Privacy() {
  return (
    <Info title="Privacy policy">
      <p>Last updated December 26, 2026. This covers the eXO Ultimate website and mobile app (“eXO”, “we”).</p>
      <h2>What we store</h2>
      <ul>
        <li><strong>Your account:</strong> your email address, your name if you give one, and your password in a scrambled form we can’t read.</li>
        <li><strong>Your team:</strong> what coaches enter about players (name, number, position, gender match and, if they add it, email address), and the team’s seasons, games, stats and plays.</li>
        <li><strong>Scoring:</strong> each play recorded in a game, when it was recorded, and a random code for the phone that recorded it.</li>
        <li><strong>Server logs:</strong> IP address, device or browser type, and the address of each request, used to keep the service running and block abuse.</li>
      </ul>
      <p>We don’t collect your location, contacts or photos. There are no ads and no analytics or tracking tools.</p>
      <h2>Who sees it</h2>
      <ul>
        <li>Members of your team see its roster, games, stats and plays. Only coaches and owners see email addresses.</li>
        <li>Amazon Web Services stores the data for us, in the United States.</li>
        <li>We don’t sell your data or share it with anyone else, unless the law requires it.</li>
      </ul>
      <h2>On your device</h2>
      <p>The website uses cookies only to keep you signed in and remember your team. The app keeps a copy of your team’s data on your phone, so it works with no signal.</p>
      <h2>How long we keep it</h2>
      <p>Until you or your team delete it. Database backups are kept for 7 days and server logs for up to 30 days.</p>
      <h2>Your choices</h2>
      <ul>
        <li><a href="/delete-account">Delete your account</a> at any time. That page lists what is deleted and what stays with your team.</li>
        <li>On a roster without an account? Ask the coach to change or remove your details, or write to us.</li>
        <li>To get a copy of your data or correct it, write to us.</li>
      </ul>
      <h2>Contact</h2>
      <p><SupportLink /></p>
    </Info>
  );
}
