import { Stack, router } from 'expo-router';
import { useEffect } from 'react';
import { AppState, Pressable, Text } from 'react-native';
import { SessionProvider, useSession } from '../src/session';
import { syncAll } from '../src/sync';
import { useTheme } from '../src/theme';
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

function Cancel() {
  return (
    <Pressable accessibilityRole="button" onPress={() => router.back()} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 }}>
      <Text maxFontSizeMultiplier={1.3} style={{ color: useTheme().link, fontSize: 17 }}>Cancel</Text>
    </Pressable>
  );
}
const modal = (title: string) => ({ title, presentation: 'modal' as const, headerLeft: () => <Cancel /> });

function Gate() {
  const t = useTheme();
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
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: t.surface },
        headerTintColor: t.link,
        headerTitleStyle: { color: t.text },
        contentStyle: { backgroundColor: t.bg },
      }}
    >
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
