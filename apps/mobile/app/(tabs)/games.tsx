import { Link, router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { paths } from '@exo/api-client';
import { api, isStaff, useSession } from '../../src/session';
import { useTheme } from '../../src/theme';
import { Button, Choice, Notice, apiError } from '../../src/ui';

type Season = paths['/v1/teams/{teamId}/seasons']['get']['responses'][200]['content']['application/json'][number];
type Game = paths['/v1/seasons/{id}/games']['get']['responses'][200]['content']['application/json'][number];
type Entry = { playerId: string; name: string; jersey: number | null };

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export default function Games() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { team } = useSession();
  const staff = isStaff(team!.role);
  const picked = useLocalSearchParams<{ season?: string }>().season;
  const [seasons, setSeasons] = useState<Season[] | null>(null);
  // Tagged with their season, so switching never shows one season's games under another.
  const [data, setData] = useState<{ seasonId: string; games: Game[]; roster: Entry[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const s = await api.GET('/v1/teams/{teamId}/seasons', { params: { path: { teamId: team!.id } } });
    const season = s.data?.find((x) => x.id === picked) ?? s.data?.[0];
    setSeasons(s.data ?? null);
    let failed: unknown = s.error;
    if (season) {
      const path = { id: season.id };
      const [games, roster, players] = await Promise.all([
        api.GET('/v1/seasons/{id}/games', { params: { path } }),
        api.GET('/v1/seasons/{id}/roster', { params: { path } }),
        api.GET('/v1/teams/{teamId}/players', { params: { path: { teamId: team!.id }, query: { includeInactive: 'true' } } }),
      ]);
      failed = games.error ?? roster.error ?? players.error;
      if (games.data && roster.data && players.data) {
        const names = new Map(players.data.map((p) => [p.id, p.name]));
        setData({
          seasonId: season.id,
          games: games.data,
          roster: roster.data
            .map((r) => ({ playerId: r.playerId, name: names.get(r.playerId) ?? '', jersey: r.jerseyNumber }))
            .sort((a, b) => a.name.localeCompare(b.name)),
        });
      }
    }
    setError(failed ? apiError(failed) : null);
    setLoading(false);
  }, [team, picked]);
  useFocusEffect(useCallback(() => void load(), [load])); // refreshes after an edit screen closes

  const season = seasons?.find((x) => x.id === picked) ?? seasons?.[0];
  const shown = data && data.seasonId === season?.id ? data : null;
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
              return staff ? (
                <Link key={g.id} href={{ pathname: '/game', params: { seasonId: season.id, id: g.id } }} asChild>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Edit game against ${g.opponent}`}>{content}</Pressable>
                </Link>
              ) : (
                <View key={g.id}>{content}</View>
              );
            })}
          </View>

          <View style={header}>
            <Text style={heading}>Season roster</Text>
            {staff && <Button label="Edit" onPress={open({ pathname: '/season-roster', params: { seasonId: season.id } })} />}
          </View>
          <View style={card}>
            {shown?.roster.length === 0 && <Text style={{ color: t.muted, padding: 16 }}>No players on this season yet.</Text>}
            {shown?.roster.map((p, i) => (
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
