import { ScrollView } from 'react-native';
import { Account } from '../src/Account';
import { useTheme } from '../src/theme';

export default function AccountScreen() {
  return (
    <ScrollView style={{ backgroundColor: useTheme().bg }} contentContainerStyle={{ padding: 20 }}>
      <Account />
    </ScrollView>
  );
}
