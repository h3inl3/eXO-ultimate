import Constants from 'expo-constants';
import * as Linking from 'expo-linking';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { olderThan } from '@exo/shared';
import { API_URL, WEB_URL } from './session';
import { useTheme } from './theme';
import { Button } from './ui';

/** Whether the server no longer supports this version. Asked once per launch; a slow answer is ignored, so it can't interrupt scoring. */
export function useOutdated() {
  const [outdated, setOutdated] = useState(false);
  useEffect(() => {
    const asked = Date.now();
    fetch(`${API_URL}/v1/meta`)
      .then((r) => r.json() as Promise<{ minClientVersion: string }>)
      .then((m) => setOutdated(Date.now() - asked < 5000 && olderThan(Constants.expoConfig!.version!, m.minClientVersion)))
      .catch(() => {}); // no signal: carry on
  }, []);
  return outdated;
}

export function UpdateRequired() {
  const t = useTheme();
  return (
    <View style={{ flex: 1, justifyContent: 'center', padding: 24, gap: 16, backgroundColor: t.bg }}>
      <Text accessibilityRole="header" style={{ color: t.text, fontSize: 32, fontWeight: '700' }}>Update eXO Ultimate</Text>
      <Text style={{ color: t.muted, fontSize: 16 }}>
        This version is too old to keep working. Games you scored on this phone are safe and upload after the update.
      </Text>
      {/* A page of ours, because installed versions can't learn a new address. */}
      <Button label="Get the update" primary onPress={() => void Linking.openURL(`${WEB_URL}/update`)} />
    </View>
  );
}
