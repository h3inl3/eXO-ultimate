import { Info } from '../info';

export const metadata = { title: 'Update the app · eXO Ultimate' };

// The app's "Update" button opens this address, and installed versions can't be changed: keep it working.
// shortcut: no store links until the listings exist; add them in 6.6.
export default function Update() {
  return (
    <Info title="Update the app">
      <p>Your version of eXO Ultimate is too old to work with our servers. Install the latest one from where you got it: the App Store, TestFlight or Google Play.</p>
      <p>Games you scored with no signal stay on your phone and upload after the update. Update the app; don’t delete it.</p>
      <p>You can also <a href="/">use eXO Ultimate in your browser</a> meanwhile.</p>
    </Info>
  );
}
