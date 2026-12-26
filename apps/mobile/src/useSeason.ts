import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { api, useSession } from './session';
import { cachedSeason, load as stored, save, type Season, type SeasonData } from './store';
import { fetchSeason, syncAll } from './sync';
import { apiError } from './ui';

/** The team's seasons and everything about the one `pick` chooses: the copy saved on the phone first, then the server's. */
export function useSeason(pick: (seasons: Season[]) => Season | undefined) {
  const { team } = useSession();
  const [list, setList] = useState<{ teamId: string; seasons: Season[] } | null>(null);
  // Tagged with their season, so switching never shows one season's games under another.
  const [data, setData] = useState<(SeasonData & { seasonId: string }) | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const latest = useRef(0);

  const load = useCallback(async () => {
    const run = ++latest.current;
    const old = () => run !== latest.current; // the team or season changed while this was loading
    setLoading(true);
    const key = `seasons:${team!.id}`;
    const show = (seasons: Season[] | null) => {
      setList(seasons && { teamId: team!.id, seasons });
      const season = seasons && pick(seasons);
      const saved = season && cachedSeason(season.id);
      if (saved) setData({ ...saved, seasonId: season.id });
    };
    show(stored<Season[]>(key)); // the saved copy first, so the schedule opens with no signal
    try {
      await syncAll(); // anything scored offline goes up before the game list is read
      const s = await api.GET('/v1/teams/{teamId}/seasons', { params: { path: { teamId: team!.id } } });
      if (old()) return;
      if (!s.data) throw s.error;
      save(key, s.data);
      show(s.data);
      const season = pick(s.data);
      const fresh = season && (await fetchSeason(team!.id, season));
      if (old()) return;
      if (fresh) setData({ ...fresh, seasonId: season.id });
      setError(null);
    } catch (e) {
      if (old()) return;
      setError(e instanceof Error ? 'No signal. Showing the copy saved on this phone.' : apiError(e));
    }
    setLoading(false);
  }, [team, pick]);
  useFocusEffect(useCallback(() => void load(), [load])); // refreshes after an edit screen closes

  const seasons = list?.teamId === team!.id ? list.seasons : null;
  const season = seasons ? pick(seasons) : undefined;
  return { seasons, season, shown: data && data.seasonId === season?.id ? data : null, loading, error, load };
}
