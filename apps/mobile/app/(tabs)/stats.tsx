import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { completionPct, MIN_THROWS_TO_RANK, type StatKey } from '@exo/shared';
import { api, useSession } from '../../src/session';
import { load as stored, save, type Season, type StatsData } from '../../src/store';
import { pct, SORTS, StatRows, teamTiles, Tiles } from '../../src/StatRows';
import { syncAll } from '../../src/sync';
import { useTheme } from '../../src/theme';
import { Choice, Notice, apiError } from '../../src/ui';

export default function Stats() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { team, me } = useSession();
  const picked = useLocalSearchParams<{ season?: string }>().season;
  const [seasons, setSeasons] = useState<Season[] | null>(null);
  // Tagged with their season, so switching never shows one season's numbers under another.
  const [data, setData] = useState<(StatsData & { seasonId: string }) | null>(null);
  const [sort, setSort] = useState<StatKey>('plusMinus');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const key = `seasons:${team!.id}`;
    const pick = (list: Season[] | null) => list?.find((x) => x.id === picked) ?? list?.[0];
    const show = (list: Season[] | null) => {
      setSeasons(list);
      const season = pick(list);
      const saved = season && stored<StatsData>(`stats:${season.id}`);
      if (saved) setData({ ...saved, seasonId: season.id });
    };
    show(stored<Season[]>(key)); // the saved copy first, so stats open with no signal
    try {
      await syncAll(); // games scored offline go up first, so they count
      const s = await api.GET('/v1/teams/{teamId}/seasons', { params: { path: { teamId: team!.id } } });
      if (!s.data) throw s.error;
      save(key, s.data);
      show(s.data);
      const season = pick(s.data);
      if (season) {
        const [stats, players] = await Promise.all([
          api.GET('/v1/seasons/{id}/stats', { params: { path: { id: season.id } } }),
          api.GET('/v1/teams/{teamId}/players', { params: { path: { teamId: team!.id }, query: { includeInactive: 'true' } } }),
        ]);
        if (!stats.data || !players.data) throw stats.error ?? players.error;
        const fresh = { stats: stats.data, players: players.data };
        save(`stats:${season.id}`, fresh);
        setData({ ...fresh, seasonId: season.id });
      }
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? 'No signal. Showing the copy saved on this phone.' : apiError(e));
    }
    setLoading(false);
  }, [team, picked]);
  useFocusEffect(useCallback(() => void load(), [load]));

  const season = seasons?.find((x) => x.id === picked) ?? seasons?.[0];
  const shown = data && data.seasonId === season?.id ? data : null;
  const names = new Map(shown?.players.map((p) => [p.id, p.name]));
  const mine = shown?.players.find((p) => p.userId === me?.id);
  const my = mine && shown?.stats.players[mine.id];
  const card = { backgroundColor: t.surface, borderColor: t.line, borderWidth: 1, borderRadius: 16 } as const;
  const heading = { color: t.text, fontSize: 20, fontWeight: '700' } as const;

  return (
    <ScrollView
      style={{ backgroundColor: t.bg }}
      contentContainerStyle={{ paddingTop: insets.top + 12, padding: 20, gap: 16 }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}
    >
      <Text style={{ color: t.text, fontSize: 28, fontWeight: '700' }}>Stats</Text>
      {error && <Notice>{error}</Notice>}
      {seasons?.length === 0 && <Text style={{ color: t.muted }}>No seasons yet.</Text>}
      {seasons && seasons.length > 1 && (
        <Choice label="Season" options={seasons.map((x) => [x.id, x.name] as const)} value={season!.id} onChange={(id) => router.setParams({ season: id })} />
      )}
      {season && !shown && !error && <Text style={{ color: t.muted }}>Loading…</Text>}
      {season && shown && (
        <>
          {my && (
            <View style={{ ...card, padding: 16, gap: 8 }}>
              <Text style={heading}>You</Text>
              <Tiles items={[['Games', my.games], ['Goals', my.goals], ['Assists', my.assists], ['Ds', my.ds], ['Completion', pct(completionPct(my))], ['Plus/minus', my.plusMinus]]} />
            </View>
          )}
          <View style={{ ...card, padding: 16, gap: 8 }}>
            <Text style={heading}>Team</Text>
            <Tiles items={[['Games', shown.stats.games], ...teamTiles(shown.stats.team)]} />
          </View>
          <Text style={heading}>Leaderboard</Text>
          <Choice label="Rank by" options={SORTS} value={sort} onChange={setSort} />
          <View style={card}>
            <StatRows lines={Object.values(shown.stats.players)} names={names} sort={sort} you={mine?.id} />
          </View>
          <Text style={{ color: t.muted, fontSize: 13 }}>Cmp% ranks players with at least {MIN_THROWS_TO_RANK} throws. T is turnovers.</Text>
        </>
      )}
    </ScrollView>
  );
}
