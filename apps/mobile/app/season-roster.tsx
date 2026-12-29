import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, Switch, Text, TextInput, View } from 'react-native';
import { api, useSession } from '../src/session';
import { useTheme } from '../src/theme';
import { Button, Loading, Notice, apiError, orOffline } from '../src/ui';

type Row = { playerId: string; name: string; on: boolean; jersey: string };

/** Pick who plays this season. Only coaches and owners reach this screen. */
export default function SeasonRosterScreen() {
  const t = useTheme();
  const { seasonId } = useLocalSearchParams<{ seasonId: string }>();
  const { team } = useSession();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      orOffline(api.GET('/v1/seasons/{id}/roster', { params: { path: { id: seasonId } } })),
      orOffline(api.GET('/v1/teams/{teamId}/players', { params: { path: { teamId: team!.id }, query: { includeInactive: 'true' } } })),
    ]).then(([roster, players]) => {
      // Saving replaces the whole roster, so never show the form on a failed load.
      if (!roster.data || !players.data) return setError(apiError(roster.error ?? players.error));
      const onSeason = new Map(roster.data.map((r) => [r.playerId, r.jerseyNumber]));
      setRows(
        players.data
          .filter((p) => p.active || onSeason.has(p.id))
          .map((p) => ({
            playerId: p.id,
            name: p.name,
            on: onSeason.has(p.id),
            jersey: (onSeason.has(p.id) ? onSeason.get(p.id) : p.number)?.toString() ?? '',
          })),
      );
    });
  }, [seasonId, team]);

  const change = (playerId: string, patch: Partial<Row>) =>
    setRows((cur) => cur!.map((r) => (r.playerId === playerId ? { ...r, ...patch } : r)));
  const save = async () => {
    const players = rows!.filter((r) => r.on).map((r) => ({ playerId: r.playerId, jerseyNumber: r.jersey ? Number(r.jersey) : null }));
    const res = await orOffline(api.PUT('/v1/seasons/{id}/roster', { params: { path: { id: seasonId } }, body: { players } }));
    if (res.error) return setError(apiError(res.error));
    router.back();
  };

  if (!rows) return error ? <View style={{ padding: 20 }}><Notice>{error}</Notice></View> : <Loading />;
  return (
    <ScrollView style={{ backgroundColor: t.bg }} contentContainerStyle={{ padding: 20, gap: 12 }} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="on-drag">
      {rows.length === 0 && <Text style={{ color: t.muted }}>Add players on the Roster tab first.</Text>}
      {rows.map((r) => (
        <View key={r.playerId} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52 }}>
          <Switch value={r.on} onValueChange={(on) => change(r.playerId, { on })} accessibilityLabel={r.name} />
          <Text style={{ color: t.text, flex: 1, fontSize: 16, fontWeight: '600' }}>{r.name}</Text>
          <TextInput
            value={r.jersey}
            onChangeText={(v) => change(r.playerId, { jersey: v.replace(/\D/g, '').slice(0, 2) })}
            keyboardType="number-pad"
            accessibilityLabel={`Jersey number for ${r.name}`}
            placeholder="#"
            placeholderTextColor={t.muted}
            style={{ minWidth: 64, minHeight: 44, textAlign: 'center', borderRadius: 12, borderWidth: 1, borderColor: t.line, backgroundColor: t.surface, color: t.text, fontSize: 16 }}
          />
        </View>
      ))}
      {error && <Notice>{error}</Notice>}
      <Button label="Save season roster" primary onPress={save} />
    </ScrollView>
  );
}
