import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { DEFAULT_RULES, type SeasonRules } from '@exo/shared';
import { api, useSession } from '../src/session';
import { useTheme } from '../src/theme';
import { Button, Choice, Field, Loading, Notice, apiError, orOffline } from '../src/ui';

// The first four are required: the API would silently replace a missing one with its default.
const NUMBERS = [
  ['gameTo', 'Game to'],
  ['halfAt', 'Half at'],
  ['timeoutsPerHalf', 'Timeouts per half'],
  ['playersOnField', 'Players on field'],
  ['softCapMinutes', 'Soft cap, minutes (optional)'],
  ['hardCapMinutes', 'Hard cap, minutes (optional)'],
] as const;
type NumberKey = (typeof NUMBERS)[number][0];
type Ratio = 'none' | 'abba:FMP' | 'abba:MMP' | 'offense_choice';

const toText = (r: SeasonRules) => Object.fromEntries(NUMBERS.map(([k]) => [k, r[k]?.toString() ?? ''])) as Record<NumberKey, string>;

/** Create a season (no id) or edit one. Only coaches and owners reach this screen. */
export default function SeasonScreen() {
  const t = useTheme();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { team } = useSession();
  const [ready, setReady] = useState(!id);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [startsOn, setStartsOn] = useState('');
  const [endsOn, setEndsOn] = useState('');
  const [numbers, setNumbers] = useState(() => toText(DEFAULT_RULES));
  const [ratio, setRatio] = useState<Ratio>('none');

  useEffect(() => {
    if (!id) return;
    // shortcut: no single-season endpoint, so read it from the list.
    orOffline(api.GET('/v1/teams/{teamId}/seasons', { params: { path: { teamId: team!.id } } })).then((r) => {
      if (r.error) return setError(apiError(r.error));
      const s = r.data?.find((x) => x.id === id);
      if (!s) return setError('Season not found.');
      setName(s.name);
      setStartsOn(s.startsOn);
      setEndsOn(s.endsOn ?? '');
      setNumbers(toText(s.rules));
      const rule = s.rules.ratioRule;
      setRatio(rule.kind === 'abba' ? `abba:${rule.first}` : rule.kind);
      setReady(true);
    });
  }, [id, team]);

  const save = async () => {
    const num = (k: NumberKey) => (numbers[k] ? Number(numbers[k]) : undefined);
    const rules: SeasonRules = {
      gameTo: num('gameTo')!,
      halfAt: num('halfAt')!,
      timeoutsPerHalf: num('timeoutsPerHalf')!,
      playersOnField: num('playersOnField')!,
      softCapMinutes: num('softCapMinutes'),
      hardCapMinutes: num('hardCapMinutes'),
      ratioRule: ratio.startsWith('abba:')
        ? { kind: 'abba', first: ratio.slice(5) as 'MMP' | 'FMP' }
        : { kind: ratio as 'none' | 'offense_choice' },
    };
    const body = { name: name.trim(), startsOn: startsOn.trim(), rules };
    if (id) {
      const res = await orOffline(api.PATCH('/v1/seasons/{id}', { params: { path: { id } }, body: { ...body, endsOn: endsOn.trim() || null } }));
      if (res.error) return setError(apiError(res.error));
      return router.back();
    }
    const res = await orOffline(api.POST('/v1/teams/{teamId}/seasons', {
      params: { path: { teamId: team!.id } },
      body: { ...body, endsOn: endsOn.trim() || undefined },
    }));
    if (!res.data) return setError(apiError(res.error));
    router.dismissTo({ pathname: '/games', params: { season: res.data.id } });
  };

  if (!ready) return error ? <View style={{ padding: 20 }}><Notice>{error}</Notice></View> : <Loading />;
  return (
    <ScrollView style={{ backgroundColor: t.bg }} contentContainerStyle={{ padding: 20, gap: 16 }} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="on-drag">
      <Field label="Season name" value={name} onChangeText={setName} maxLength={80} />
      <Field label="Starts (YYYY-MM-DD)" value={startsOn} onChangeText={setStartsOn} placeholder="2027-03-01" keyboardType="numbers-and-punctuation" />
      <Field label="Ends (optional)" value={endsOn} onChangeText={setEndsOn} keyboardType="numbers-and-punctuation" />
      {NUMBERS.map(([key, label]) => (
        <Field
          key={key}
          label={label}
          value={numbers[key]}
          onChangeText={(v) => setNumbers((cur) => ({ ...cur, [key]: v.replace(/\D/g, '').slice(0, 3) }))}
          keyboardType="number-pad"
        />
      ))}
      {team!.division === 'mixed' && (
        <Choice
          label="Gender ratio"
          options={[['none', 'No rule'], ['abba:FMP', 'ABBA, FMP first'], ['abba:MMP', 'ABBA, MMP first'], ['offense_choice', 'Offense chooses']] as const}
          value={ratio}
          onChange={setRatio}
        />
      )}
      {error && <Notice>{error}</Notice>}
      <Button label={id ? 'Save' : 'Create season'} primary disabled={!name.trim() || !startsOn.trim() || NUMBERS.slice(0, 4).some(([k]) => !numbers[k])} onPress={save} />
    </ScrollView>
  );
}
