import { Stack, router } from 'expo-router';
import { useEffect } from 'react';
import { AppState, Text } from 'react-native';
import { SessionProvider, useSession } from '../src/session';
import { syncAll } from '../src/sync';
import { Loading } from '../src/ui';
import { UpdateRequired, useOutdated } from '../src/UpdateRequired';
import { Welcome } from '../src/Welcome';

export default function RootLayout() {
  if (useOutdated()) return <UpdateRequired />;
  return (
    <SessionProvider>
      <Gate />
    </SessionProvider>
  );
}

const modal = (title: string) => ({
  title,
  presentation: 'modal' as const,
  headerLeft: () => (
    <Text accessibilityRole="button" onPress={() => router.back()} style={{ color: '#0B5FA5', fontSize: 17, padding: 8 }}>
      Cancel
    </Text>
  ),
});

function Gate() {
  const { status, team } = useSession();
  // Uploads anything scored offline as soon as the app is back, whichever screen it opens on.
  useEffect(() => {
    if (status !== 'signedIn') return;
    void syncAll();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && void syncAll());
    return () => sub.remove();
  }, [status]);
  if (status === 'loading') return <Loading />;
  if (status === 'signedOut' || !team) return <Welcome />;
  return (
    <Stack>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="score" options={{ title: 'Scoring' }} />
      <Stack.Screen name="box" options={{ title: 'Box score', headerBackTitle: 'Back' }} />
      <Stack.Screen name="play" options={{ title: 'Play', headerBackTitle: 'Playbook' }} />
      <Stack.Screen name="player" options={modal('Player')} />
      <Stack.Screen name="season" options={modal('Season')} />
      <Stack.Screen name="game" options={modal('Game')} />
      <Stack.Screen name="season-roster" options={modal('Season roster')} />
      <Stack.Screen name="account" options={modal('Account')} />
    </Stack>
  );
}
