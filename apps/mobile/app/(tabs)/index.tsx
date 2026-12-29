import { Ionicons } from '@expo/vector-icons';
import { Link, router, type Href } from 'expo-router';
import { useCallback, useState, type ComponentProps } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View, type TextStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { currentSeason, gameChip, HERO_ORANGE, homeGames, nextBatch, ON_ORANGE, resultChip, type SeasonRules } from '@exo/shared';
import { Chip, Hero, LiveCard } from '../../src/LiveCard';
import { readLog, type Season } from '../../src/store';
import { useTheme } from '../../src/theme';
import { isStaff, useSession } from '../../src/session';
import { Menu, Notice, useBigText } from '../../src/ui';
import { useSeason } from '../../src/useSeason';

type Icon = ComponentProps<typeof Ionicons>['name'];
const display: TextStyle = { fontWeight: '700', fontVariant: ['tabular-nums'] };

const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const pickCurrent = (list: Season[]) => currentSeason(list, day(new Date()));
const time = (d: Date) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

// Team home (docs/design/MobileHome.dc.html).
export default function Home() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { team, teams, me, setTeam } = useSession();
  const staff = isStaff(team!.role);
  const { seasons, season, shown, loading, error, load } = useSeason(pickCurrent);
  const [pulled, setPulled] = useState(false); // the spinner is only for a pull, not every visit
  const refresh = useCallback(() => void load(), [load]);
  const now = Date.now();
  // A game this phone started scoring with no signal is live before the server knows.
  const games = (shown?.games ?? []).map((g) => (g.status === 'scheduled' && nextBatch(readLog(g.id)) ? { ...g, status: 'live' as const } : g));
  const { live, next, schedule } = homeGames(games, now);
  const role = { owner: 'Owner', coach: 'Coach', stat_keeper: 'Stat keeper', player: 'Player' }[team!.role];
  const division = team!.division[0]!.toUpperCase() + team!.division.slice(1);
  const [switching, setSwitching] = useState(false);
  const big = useBigText();
  const gamesTab: Href = season ? { pathname: '/games', params: { season: season.id } } : '/games';
  const actions: Array<[string, Icon, string, string, Href]> = [
    ['Add player', 'person-add-outline', t.chipBlue, t.link, '/roster'],
    ['New game', 'disc-outline', t.orange, ON_ORANGE, gamesTab],
    ['Season', 'calendar-outline', t.chipGreen, t.green, gamesTab],
    ['New play', 'create-outline', t.surface2, t.text, '/playbook'],
  ];
  const card = { backgroundColor: t.surface, borderColor: t.line, borderWidth: 1 } as const;

  return (
    <ScrollView
      style={{ backgroundColor: t.bg }}
      contentContainerStyle={{ paddingTop: insets.top + 12, padding: 20, gap: 20 }}
      refreshControl={
        <RefreshControl
          refreshing={pulled && loading}
          onRefresh={() => {
            setPulled(true);
            void load().finally(() => setPulled(false));
          }}
        />
      }
    >
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${team!.name}, ${division}, ${role}`}
          accessibilityHint="Switches team"
          onPress={() => setSwitching(true)}
          style={{
            ...card,
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            minHeight: 48,
            padding: 6,
            paddingRight: 12,
            borderRadius: 14,
          }}
        >
          <View
            style={{
              width: 36,
              height: 36,
              borderRadius: 10,
              backgroundColor: t.blue,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text maxFontSizeMultiplier={1.2} style={{ color: t.onBlue, fontWeight: '700', fontSize: 13 }}>eXO</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ color: t.text, fontWeight: '700', fontSize: 16 }}>{team!.name}</Text>
            <Text style={{ color: t.muted, fontSize: 12 }}>{division} · {role}</Text>
          </View>
          <Ionicons name="chevron-down" size={20} color={t.text} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Account"
          onPress={() => router.push('/account')}
          style={{
            ...card,
            width: 48,
            height: 48,
            borderRadius: 14,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name="person-circle-outline" size={24} color={t.text} />
        </Pressable>
      </View>

      {switching && (
        <Menu
          title="Switch team"
          items={teams.map((x) => ({ label: x.name, selected: x.id === team!.id, onPress: () => setTeam(x.id) }))}
          onClose={() => setSwitching(false)}
        />
      )}

      {error && <Notice>{error}</Notice>}
      {seasons?.length === 0 && (
        <Text style={{ color: t.muted, fontSize: 15 }}>
          {staff ? 'No season yet. Create one on the Games tab to add games.' : 'No season yet. Games show up here once your coach adds them.'}
        </Text>
      )}

      {live && season && shown ? (
        <LiveCard key={live.id} gameId={live.id} them={live.opponent} rules={shown.rules as SeasonRules} onScore={refresh}>
          {team!.role !== 'player' && (
            <HeroButton label="Resume scoring" primary onPress={() => router.push({ pathname: '/score', params: { seasonId: season.id, gameId: live.id } })} />
          )}
          {/* A game started with no signal has nothing to follow until it uploads. */}
          {shown.games.some((g) => g.id === live.id && g.status === 'live') && <HeroButton label="Follow live" primary={team!.role === 'player'} onPress={() => router.push({ pathname: '/box', params: { gameId: live.id } })} />}
        </LiveCard>
      ) : next ? (
        <Hero>
          <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '600' }}>Next game</Text>
          <Text style={{ color: '#FFFFFF', fontSize: 28, fontWeight: '700' }}>vs {next.opponent}</Text>
          <Text style={{ color: '#FFFFFF', fontSize: 15 }}>
            {new Date(next.startsAt).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}, {time(new Date(next.startsAt))}
            {next.location ? ` · ${next.location}` : ''}
          </Text>
        </Hero>
      ) : null}

      {staff && <View style={{ flexDirection: 'row', flexWrap: big ? 'wrap' : 'nowrap', gap: 10 }}>
        {actions.map(([label, icon, bg, fg, href]) => (
          <Link key={label} href={href} asChild>
            <Pressable
              style={{
                ...card,
                flexGrow: 1,
                flexBasis: big ? '40%' : 0,
                alignItems: 'center',
                gap: 8,
                paddingVertical: 12,
                paddingHorizontal: 4,
                borderRadius: 16,
              }}
            >
              <View
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 12,
                  backgroundColor: bg,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons name={icon} size={22} color={fg} />
              </View>
              <Text style={{ color: t.text, fontSize: 12, fontWeight: '600', textAlign: 'center' }}>{label}</Text>
            </Pressable>
          </Link>
        ))}
      </View>}

      {season && shown && (
        <View style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <Text style={{ color: t.text, fontSize: 20, fontWeight: '700' }}>Schedule</Text>
            <Link href={gamesTab} style={{ color: t.link, fontSize: 14, fontWeight: '600' }}>
              See all
            </Link>
          </View>
          <View style={{ ...card, borderRadius: 16 }}>
            {schedule.length === 0 && <Text style={{ color: t.muted, padding: 16 }}>No games coming up.</Text>}
            {schedule.map((g, i) => {
              const at = new Date(g.startsAt);
              const result = gameChip(g, now);
              const colors = result && resultChip(t, result.kind);
              return (
                <Pressable
                  key={g.id}
                  accessibilityRole={g.status === 'scheduled' ? undefined : 'button'}
                  disabled={g.status === 'scheduled'}
                  onPress={() => router.push({ pathname: '/box', params: { gameId: g.id } })}
                  style={{
                    flexDirection: 'row', flexWrap: big ? 'wrap' : 'nowrap', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 16,
                    borderTopWidth: i ? 1 : 0, borderTopColor: t.line,
                  }}
                >
                  <View style={{ minWidth: 44, alignItems: 'center' }}>
                    <Text style={{ color: t.muted, fontSize: 11, fontWeight: '700', textTransform: 'uppercase' }}>
                      {at.toLocaleDateString(undefined, { month: 'short' })}
                    </Text>
                    <Text style={{ ...display, color: t.text, fontSize: 20 }}>{at.getDate()}</Text>
                  </View>
                  <View style={{ flex: 1, minWidth: big ? '100%' : 0 }}>
                    <Text style={{ color: t.text, fontWeight: '600' }}>vs {g.opponent}</Text>
                    <Text style={{ color: t.muted, fontSize: 13 }}>
                      {at.toLocaleDateString(undefined, { weekday: 'short' })} {time(at)}
                      {g.location ? ` · ${g.location}` : ''}
                    </Text>
                  </View>
                  {result && colors && <Chip label={result.label} bg={colors.bg} fg={colors.fg} />}
                </Pressable>
              );
            })}
          </View>
        </View>
      )}
    </ScrollView>
  );
}

function HeroButton({ label, primary, onPress }: { label: string; primary?: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={{ minHeight: 52, padding: 8, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: primary ? HERO_ORANGE : 'rgba(255,255,255,0.16)' }}
    >
      <Text style={{ color: primary ? ON_ORANGE : '#FFFFFF', fontWeight: '700', fontSize: 16, textAlign: 'center' }}>{label}</Text>
    </Pressable>
  );
}
