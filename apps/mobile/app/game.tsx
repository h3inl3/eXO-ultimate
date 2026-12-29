import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';
import { parseLocalDateTime } from '@exo/shared';
import { api } from '../src/session';
import { useTheme } from '../src/theme';
import { Button, Field, Loading, Notice, apiError, orOffline } from '../src/ui';

const two = (n: number) => String(n).padStart(2, '0');

/** Add a game (no id) or edit one. Only coaches and owners reach this screen. */
export default function GameScreen() {
  const t = useTheme();
  const { seasonId, id } = useLocalSearchParams<{ seasonId: string; id?: string }>();
  const [ready, setReady] = useState(!id);
  const [error, setError] = useState<string | null>(null);
  const [opponent, setOpponent] = useState('');
  // shortcut: typed date and time; a native picker needs a new dev-client build.
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [location, setLocation] = useState('');
  const [status, setStatus] = useState('scheduled');

  useEffect(() => {
    if (!id) return;
    orOffline(api.GET('/v1/seasons/{id}/games', { params: { path: { id: seasonId } } })).then((r) => {
      if (r.error) return setError(apiError(r.error));
      const g = r.data?.find((x) => x.id === id);
      if (!g) return setError('Game not found.');
      const d = new Date(g.startsAt);
      setOpponent(g.opponent);
      setDate(`${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`);
      setTime(`${two(d.getHours())}:${two(d.getMinutes())}`);
      setLocation(g.location ?? '');
      setStatus(g.status);
      setReady(true);
    });
  }, [id, seasonId]);

  const finish = async (request: Promise<{ error?: unknown }>) => {
    const res = await orOffline(request);
    if (res.error) setError(apiError(res.error));
    else router.back();
  };
  const save = async () => {
    const startsAt = parseLocalDateTime(date, time);
    if (!startsAt) return setError('Enter the date as 2027-04-10 and the time as 2:30 PM or 14:30.');
    const body = { opponent: opponent.trim(), startsAt: startsAt.toISOString() };
    await finish(
      id
        ? api.PATCH('/v1/games/{id}', { params: { path: { id } }, body: { ...body, location: location.trim() || null } })
        : api.POST('/v1/seasons/{id}/games', { params: { path: { id: seasonId } }, body: { ...body, location: location.trim() || undefined } }),
    );
  };
  const toggleCancelled = () =>
    finish(api.PATCH('/v1/games/{id}', { params: { path: { id: id! } }, body: { status: status === 'cancelled' ? 'scheduled' : 'cancelled' } }));
  const remove = () =>
    Alert.alert('Delete game?', `The game against ${opponent} will be removed from the schedule.`, [
      { text: 'Keep', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void finish(api.DELETE('/v1/games/{id}', { params: { path: { id: id! } } })) },
    ]);

  if (!ready) return error ? <View style={{ padding: 20 }}><Notice>{error}</Notice></View> : <Loading />;
  return (
    <ScrollView style={{ backgroundColor: t.bg }} contentContainerStyle={{ padding: 20, gap: 16 }} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="on-drag">
      <Field label="Opponent" value={opponent} onChangeText={setOpponent} maxLength={80} />
      <Field label="Date (YYYY-MM-DD)" value={date} onChangeText={setDate} placeholder="2027-04-10" keyboardType="numbers-and-punctuation" />
      <Field label="Time" value={time} onChangeText={setTime} placeholder="2:30 PM" />
      <Field label="Location (optional)" value={location} onChangeText={setLocation} maxLength={200} />
      {error && <Notice>{error}</Notice>}
      <Button label={id ? 'Save' : 'Add game'} primary disabled={!opponent.trim()} onPress={save} />
      {id && (status === 'scheduled' || status === 'cancelled') && (
        <>
          <Button label={status === 'cancelled' ? 'Restore game' : 'Cancel game'} onPress={toggleCancelled} />
          <Button label="Delete game" onPress={remove} />
        </>
      )}
    </ScrollView>
  );
}
