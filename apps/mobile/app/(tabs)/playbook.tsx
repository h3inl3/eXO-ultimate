import * as Crypto from 'expo-crypto';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PLAY_KINDS } from '@exo/shared';
import { api, isStaff, useSession } from '../../src/session';
import { cachedPlay, cachePlay, forget, load as stored, playDrafts, save, type Play, type PlayItem } from '../../src/store';
import { useTheme } from '../../src/theme';
import { Button, Notice, apiError } from '../../src/ui';

/** The team's plays. Every diagram is saved on the phone, so any play opens with no signal. */
export default function Playbook() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { team } = useSession();
  const staff = isStaff(team!.role);
  const [plays, setPlays] = useState<PlayItem[] | null>(null);
  const [drafts, setDrafts] = useState<ReturnType<typeof playDrafts>>(new Map());
  const [pulled, setPulled] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const key = `plays:${team!.id}`;
    const saved = stored<PlayItem[]>(key);
    setPlays(saved);
    setDrafts(playDrafts(team!.id));
    try {
      const res = await api.GET('/v1/teams/{teamId}/plays', { params: { path: { teamId: team!.id } } });
      if (!res.data) throw res.error;
      const list = res.data;
      save(key, list);
      setPlays(list);
      for (const p of saved ?? []) if (!list.some((x) => x.id === p.id)) forget(`play:${p.id}`);
      for (const p of list) {
        if (cachedPlay(p.id)?.version === p.version) continue;
        const full = await api.GET('/v1/plays/{id}', { params: { path: { id: p.id } } });
        if (full.data) cachePlay(full.data as Play);
      }
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? 'No signal. Showing the copy saved on this phone.' : apiError(e));
    }
  }, [team]);
  useFocusEffect(useCallback(() => void load(), [load])); // refreshes after the editor closes; no spinner, which iOS leaves half open when it's this brief

  const mine = plays?.filter((p) => p.teamId === team!.id); // a slow reply can belong to the team shown before
  const rows = [
    // Work with no play behind it: a new sketch, or one whose play was deleted by someone else.
    ...[...drafts].filter(([id]) => !mine?.some((p) => p.id === id)).map(([id, d]) => ({ id, name: d.name, kind: d.kind, tags: [] as string[] })),
    ...(mine ?? []).map((p) => ({ ...p, name: drafts.get(p.id)?.name ?? p.name })),
  ];
  const chip = { color: t.text, fontSize: 12, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, overflow: 'hidden' } as const;
  const open = (id: string, fresh?: 'yes') => router.push({ pathname: '/play', params: { id, fresh } });

  return (
    <ScrollView
      style={{ backgroundColor: t.bg }}
      contentContainerStyle={{ paddingTop: insets.top + 12, padding: 20, gap: 16 }}
      refreshControl={<RefreshControl refreshing={pulled} onRefresh={() => { setPulled(true); void load().finally(() => setPulled(false)); }} />}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <Text style={{ color: t.text, fontSize: 28, fontWeight: '700' }}>Playbook</Text>
        {staff && <Button label="New play" primary onPress={() => open(Crypto.randomUUID(), 'yes')} />}
      </View>
      {error && <Notice>{error}</Notice>}
      {mine && !rows.length && <Text style={{ color: t.muted }}>No plays yet.</Text>}
      {!!rows.length && (
        <View style={{ backgroundColor: t.surface, borderColor: t.line, borderWidth: 1, borderRadius: 16 }}>
          {rows.map((p, i) => (
            <Pressable
              key={p.id}
              accessibilityRole="button"
              onPress={() => open(p.id)}
              style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', alignContent: 'center', gap: 8, minHeight: 60, paddingHorizontal: 16, paddingVertical: 8, borderTopWidth: i ? 1 : 0, borderTopColor: t.line }}
            >
              <Text style={{ color: t.text, flexGrow: 1, flexShrink: 1, fontSize: 16, fontWeight: '600' }}>{p.name.trim() || 'Untitled play'}</Text>
              {drafts.has(p.id) && <Text style={{ color: t.muted, fontSize: 12 }}>Not uploaded</Text>}
              {p.tags.map((tag) => <Text key={tag} style={{ ...chip, backgroundColor: t.surface2 }}>{tag}</Text>)}
              <Text style={{ ...chip, backgroundColor: t.chipBlue }}>{PLAY_KINDS[p.kind]}</Text>
            </Pressable>
          ))}
        </View>
      )}
    </ScrollView>
  );
}
