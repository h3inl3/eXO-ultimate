import { Link, router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { nextBatch } from '@exo/shared';
import { api, isStaff, useSession } from '../../src/session';
import { cachedSeason, load as stored, readLog, save, type Season, type SeasonData } from '../../src/store';
import { fetchSeason, syncAll } from '../../src/sync';
import { useTheme } from '../../src/theme';
import { Button, Choice, Notice, apiError } from '../../src/ui';

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export default function Games() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { team } = useSession();
  const staff = isStaff(team!.role);
  const scorer = team!.role !== 'player';
  const picked = useLocalSearchParams<{ season?: string }>().season;
  const [seasons, setSeasons] = useState<Season[] | null>(null);
  // Tagged with their season, so switching never shows one season's games under another.
  const [data, setData] = useState<(SeasonData & { seasonId: string }) | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const key = `seasons:${team!.id}`;
    const pick = (list: Season[] | null) => list?.find((x) => x.id === picked) ?? list?.[0];
    const show = (list: Season[] | null) => {
      setSeasons(list);
      const season = pick(list);
      const saved = season && cachedSeason(season.id);
      if (saved) setData({ ...saved, seasonId: season.id });
    };
    show(stored<Season[]>(key)); // the saved copy first, so the schedule opens with no signal
    try {
      await syncAll(); // anything scored offline goes up before the game list is read
      const s = await api.GET('/v1/teams/{teamId}/seasons', { params: { path: { teamId: team!.id } } });
      if (!s.data) throw s.error;
      save(key, s.data);
      show(s.data);
      const season = pick(s.data);
      if (season) setData({ ...(await fetchSeason(team!.id, season)), seasonId: season.id });
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? 'No signal. Showing the copy saved on this phone.' : apiError(e));
    }
    setLoading(false);
  }, [team, picked]);
  useFocusEffect(useCallback(() => void load(), [load])); // refreshes after an edit screen closes

  const season = seasons?.find((x) => x.id === picked) ?? seasons?.[0];
  const shown = data && data.seasonId === season?.id ? data : null;
  const names = new Map(shown?.players.map((p) => [p.id, p.name]));
  const roster = shown?.roster
    .map((r) => ({ playerId: r.playerId, name: names.get(r.playerId) ?? '', jersey: r.jerseyNumber }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const card = { backgroundColor: t.surface, borderColor: t.line, borderWidth: 1, borderRadius: 16 } as const;
  const row = { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingHorizontal: 16, paddingVertical: 8 } as const;
  const heading = { color: t.text, fontSize: 20, fontWeight: '700' } as const;
  const header = { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 } as const;
  const open = (href: Href) => () => router.push(href);

  return (
    <ScrollView
      style={{ backgroundColor: t.bg }}
      contentContainerStyle={{ paddingTop: insets.top + 12, padding: 20, gap: 16 }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}
    >
      <View style={header}>
        <Text style={{ color: t.text, fontSize: 28, fontWeight: '700' }}>Games</Text>
        {staff && <Button label="New season" onPress={open('/season')} />}
      </View>
      {error && <Notice>{error}</Notice>}
      {seasons?.length === 0 && <Text style={{ color: t.muted }}>No seasons yet.</Text>}
      {seasons && seasons.length > 1 && (
        <Choice label="Season" options={seasons.map((x) => [x.id, x.name] as const)} value={season!.id} onChange={(id) => router.setParams({ season: id })} />
      )}

      {season && (
        <>
          <View style={{ ...card, padding: 16, gap: 8 }}>
            <Text style={heading}>{season.name}</Text>
            <Text style={{ color: t.muted }}>
              {season.startsOn}
              {season.endsOn ? ` to ${season.endsOn}` : ''} · games to {season.rules.gameTo}, half at {season.rules.halfAt}
            </Text>
            {staff && <Button label="Edit season and rules" onPress={open({ pathname: '/season', params: { id: season.id } })} />}
          </View>

          <View style={header}>
            <Text style={heading}>Schedule</Text>
            {staff && <Button label="Add game" primary onPress={open({ pathname: '/game', params: { seasonId: season.id } })} />}
          </View>
          <View style={card}>
            {shown?.games.length === 0 && <Text style={{ color: t.muted, padding: 16 }}>No games yet.</Text>}
            {shown?.games.map((g, i) => {
              const content = (
                <View style={{ ...row, borderTopWidth: i ? 1 : 0, borderTopColor: t.line, opacity: g.status === 'cancelled' ? 0.55 : 1 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: t.text, fontSize: 16, fontWeight: '600' }}>vs {g.opponent}</Text>
                    <Text style={{ color: t.muted, fontSize: 13 }}>
                      {when(g.startsAt)}
                      {g.location ? ` · ${g.location}` : ''}
                    </Text>
                  </View>
                  {g.status === 'final' && <Text style={{ color: t.text, fontSize: 18, fontWeight: '700' }}>{g.finalUs}–{g.finalThem}</Text>}
                  {g.status !== 'scheduled' && <Text style={{ color: t.muted, fontSize: 13, textTransform: 'capitalize' }}>{g.status}</Text>}
                </View>
              );
              const waiting = !!nextBatch(readLog(g.id));
              const canScore = scorer && g.status !== 'cancelled';
              const hasBox = g.status === 'live' || g.status === 'final';
              return (
                <View key={g.id} style={{ flexDirection: 'row', alignItems: 'center' }}>
                  {staff ? (
                    <Link href={{ pathname: '/game', params: { seasonId: season.id, id: g.id } }} asChild>
                      <Pressable style={{ flex: 1 }} accessibilityRole="button" accessibilityLabel={`Edit game against ${g.opponent}`}>{content}</Pressable>
                    </Link>
                  ) : (
                    <View style={{ flex: 1 }}>{content}</View>
                  )}
                  {(canScore || hasBox) && (
                    <View style={{ paddingRight: 12, paddingVertical: 8, alignItems: 'stretch', gap: 6 }}>
                      {hasBox && (
                        <Button label="Box score" onPress={open({ pathname: '/box', params: { gameId: g.id } })} />
                      )}
                      {canScore && (
                        <Button
                          label={g.status === 'scheduled' ? 'Score' : g.status === 'live' ? 'Resume' : 'Fix'}
                          onPress={open({ pathname: '/score', params: { seasonId: season.id, gameId: g.id } })}
                        />
                      )}
                      {waiting && <Text style={{ color: t.muted, fontSize: 11 }}>Not uploaded</Text>}
                    </View>
                  )}
                </View>
              );
            })}
          </View>

          <View style={header}>
            <Text style={heading}>Season roster</Text>
            {staff && <Button label="Edit" onPress={open({ pathname: '/season-roster', params: { seasonId: season.id } })} />}
          </View>
          <View style={card}>
            {roster?.length === 0 && <Text style={{ color: t.muted, padding: 16 }}>No players on this season yet.</Text>}
            {roster?.map((p, i) => (
              <View key={p.playerId} style={{ ...row, minHeight: 48, borderTopWidth: i ? 1 : 0, borderTopColor: t.line }}>
                <Text style={{ color: t.text, width: 32, fontSize: 18, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{p.jersey ?? '–'}</Text>
                <Text style={{ color: t.text, flex: 1, fontSize: 16, fontWeight: '600' }}>{p.name}</Text>
              </View>
            ))}
          </View>
        </>
      )}
    </ScrollView>
  );
}
