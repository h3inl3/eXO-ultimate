import { Link, router, useLocalSearchParams, type Href } from 'expo-router';
import { useCallback } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { nextBatch } from '@exo/shared';
import { isStaff, useSession } from '../../src/session';
import { readLog, type Season } from '../../src/store';
import { useTheme } from '../../src/theme';
import { Button, Choice, Notice, Title, useBigText } from '../../src/ui';
import { useSeason } from '../../src/useSeason';

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export default function Games() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const big = useBigText();
  const { team } = useSession();
  const staff = isStaff(team!.role);
  const scorer = team!.role !== 'player';
  const picked = useLocalSearchParams<{ season?: string }>().season;
  const { seasons, season, shown, loading, error, load } = useSeason(
    useCallback((list: Season[]) => list.find((x) => x.id === picked) ?? list[0], [picked]),
  );
  const names = new Map(shown?.players.map((p) => [p.id, p.name]));
  const roster = shown?.roster
    .map((r) => ({ playerId: r.playerId, name: names.get(r.playerId) ?? '', jersey: r.jerseyNumber }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const card = { backgroundColor: t.surface, borderColor: t.line, borderWidth: 1, borderRadius: 16 } as const;
  const row = { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingHorizontal: 16, paddingVertical: 8 } as const;
  const heading = { color: t.text, fontSize: 20, fontWeight: '700' } as const;
  const header = { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 } as const;
  const open = (href: Href) => () => router.push(href);

  return (
    <ScrollView
      style={{ backgroundColor: t.bg }}
      contentContainerStyle={{ paddingTop: insets.top + 12, padding: 20, gap: 16 }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}
    >
      <View style={header}>
        <Title>Games</Title>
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
                <View style={{ ...row, flexWrap: big ? 'wrap' : 'nowrap', opacity: g.status === 'cancelled' ? 0.55 : 1 }}>
                  <View style={{ flex: 1, minWidth: big ? '100%' : 0 }}>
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
                <View key={g.id} style={{ flexDirection: big ? 'column' : 'row', alignItems: big ? 'stretch' : 'center', borderTopWidth: i ? 1 : 0, borderTopColor: t.line }}>
                  {staff ? (
                    <Link href={{ pathname: '/game', params: { seasonId: season.id, id: g.id } }} asChild>
                      <Pressable style={{ flex: big ? undefined : 1 }} accessibilityRole="button" accessibilityLabel={`Edit game against ${g.opponent}`}>{content}</Pressable>
                    </Link>
                  ) : (
                    <View style={{ flex: big ? undefined : 1 }}>{content}</View>
                  )}
                  {(canScore || hasBox) && (
                    <View style={{ paddingRight: 12, paddingLeft: big ? 12 : 0, paddingVertical: 8, alignItems: 'stretch', gap: 6 }}>
                      {hasBox && (
                        <Button label={g.status === 'live' ? 'Follow' : 'Box score'} onPress={open({ pathname: '/box', params: { gameId: g.id } })} />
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
                <Text style={{ color: t.text, minWidth: 32, fontSize: 18, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{p.jersey ?? '–'}</Text>
                <Text style={{ color: t.text, flex: 1, fontSize: 16, fontWeight: '600' }}>{p.name}</Text>
              </View>
            ))}
          </View>
        </>
      )}
    </ScrollView>
  );
}
