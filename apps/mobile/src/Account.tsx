import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { nextBatch } from '@exo/shared';
import { WEB_URL, useSession } from './session';
import { loggedGames, readLog } from './store';
import { syncAll } from './sync';
import { useTheme } from './theme';
import { Button, Notice } from './ui';

/** Who is signed in, and leaving. Also shown before the first team, where there are no tabs. */
export function Account() {
  const t = useTheme();
  const { me, signOut, deleteAccount } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async () => {
    setBusy(true);
    setError(await deleteAccount());
    setBusy(false);
  };
  const confirm = async () => {
    setBusy(true);
    setError(null);
    await syncAll();
    setBusy(false);
    const unsent = loggedGames().filter((id) => nextBatch(readLog(id))).length;
    Alert.alert(
      'Delete your account?',
      [
        unsent > 0 && `This phone has ${unsent === 1 ? 'a game' : `${unsent} games`} that never finished uploading. Those plays will be lost.`,
        'Teams where you are the only member are deleted, with their games, stats and plays. Other teams keep your roster spot and stats.',
        'This can’t be undone.',
      ].filter(Boolean).join('\n\n'),
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => void remove() },
      ],
    );
  };

  return (
    <View style={{ gap: 12 }}>
      <Text style={{ color: t.muted, fontSize: 16 }}>Signed in as {me?.email}</Text>
      <Button label="Sign out" disabled={busy} onPress={signOut} />
      <Button label="Privacy policy" onPress={() => void WebBrowser.openBrowserAsync(`${WEB_URL}/privacy`)} />
      <Button label="Support" onPress={() => void WebBrowser.openBrowserAsync(`${WEB_URL}/support`)} />
      <Button label={busy ? 'Working…' : 'Delete account'} disabled={busy} onPress={() => void confirm()} />
      {error && <Notice>{error}</Notice>}
    </View>
  );
}
