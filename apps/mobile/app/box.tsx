import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { type SeasonRules, type StatKey } from '@exo/shared';
import { LiveCard } from '../src/LiveCard';
import { api, useSession } from '../src/session';
import { cachedSeason, load as stored, save, type BoxData } from '../src/store';
import { SORTS, StatRows, teamTiles, Tiles } from '../src/StatRows';
import { useTheme } from '../src/theme';
import { Choice, Notice, apiError } from '../src/ui';

/** One game's numbers, saved on the phone so they open with no signal. */
export default function Box() {
  const t = useTheme();
  const { gameId } = useLocalSearchParams<{ gameId: string }>();
  const { team, me } = useSession();
  const key = `box:${gameId}`;
  const [data, setData] = useState<BoxData | null>(() => stored<BoxData>(key));
  const [sort, setSort] = useState<StatKey>('plusMinus');
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    void (async () => {
      try {
        const [box, players] = await Promise.all([
          api.GET('/v1/games/{id}/summary', { params: { path: { id: gameId } } }),
          api.GET('/v1/teams/{teamId}/players', { params: { path: { teamId: team!.id }, query: { includeInactive: 'true' } } }),
        ]);
        if (!box.data || !players.data) throw box.error ?? players.error;
        save(key, { box: box.data, players: players.data });
        setData({ box: box.data, players: players.data });
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? 'No signal. Showing the copy saved on this phone.' : apiError(e));
      }
    })();
  }, [gameId, key, team]);
  useFocusEffect(refresh);

  const card = { backgroundColor: t.surface, borderColor: t.line, borderWidth: 1, borderRadius: 16 } as const;
  const heading = { color: t.text, fontSize: 20, fontWeight: '700' } as const;
  const names = new Map(data?.players.map((p) => [p.id, p.name]));
  const mine = data?.players.find((p) => p.userId === me?.id);
  const game = data?.box.game;
  const rules = game?.status === 'live' ? (cachedSeason(game.seasonId)?.rules as SeasonRules | undefined) : undefined;
  return (
    <ScrollView style={{ backgroundColor: t.bg }} contentContainerStyle={{ padding: 20, gap: 16 }}>
      <Stack.Screen options={{ title: data ? `vs ${data.box.game.opponent}` : 'Box score' }} />
      {error && <Notice>{error}</Notice>}
      {!data && !error && <Text style={{ color: t.muted }}>Loading…</Text>}
      {data && (
        <>
          {rules ? (
            <LiveCard gameId={gameId} them={data.box.game.opponent} rules={rules} names={names} onScore={refresh} />
          ) : (
            <Text style={{ color: t.text, fontSize: 32, fontWeight: '700' }}>
              {data.box.stats.final.us}–{data.box.stats.final.them}
              {data.box.game.status === 'live' ? '  in progress' : ''}
            </Text>
          )}
          <View style={{ ...card, padding: 16, gap: 8 }}>
            <Text style={heading}>Team</Text>
            <Tiles items={teamTiles(data.box.stats.team)} />
          </View>
          <Choice label="Rank by" options={SORTS} value={sort} onChange={setSort} />
          <View style={card}>
            <StatRows lines={Object.values(data.box.stats.players)} names={names} sort={sort} you={mine?.id} />
          </View>
        </>
      )}
    </ScrollView>
  );
}
