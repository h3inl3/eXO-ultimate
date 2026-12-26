import { notFound, redirect } from 'next/navigation';
import type { GameEvent } from '@exo/shared';
import { session } from '../../../lib/session';
import { card, PlayerTable, sortKey, teamTiles, Tiles } from '../../stats/table';
import { LocalTime } from '../client';
import { LiveCard } from '../live';

export default async function BoxScore({
  params, searchParams,
}: { params: Promise<{ id: string }>; searchParams: Promise<{ sort?: string }> }) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const s = await session();
  if (!s) redirect(`/auth/login?returnTo=/games/${encodeURIComponent(id)}`);
  if (!s.team) redirect('/');

  const summary = await s.client.GET('/v1/games/{id}/summary', { params: { path: { id } } });
  if (summary.response.status === 404) notFound();
  if (!summary.data) return <p role="alert">Couldn&apos;t load this game. Reload the page.</p>;
  const { game, stats } = summary.data;

  // The game can belong to another of the user's teams than the one selected, so names come from its season's team.
  const teams = await Promise.all(
    s.teams.map(async (t) => ({ t, seasons: (await s.client.GET('/v1/teams/{teamId}/seasons', { params: { path: { teamId: t.id } } })).data })),
  );
  const own = teams.find((x) => x.seasons?.some((season) => season.id === game.seasonId));
  const team = own?.t ?? s.team;
  const rules = own?.seasons?.find((season) => season.id === game.seasonId)?.rules;
  const [roster, events] = await Promise.all([
    s.client.GET('/v1/teams/{teamId}/players', { params: { path: { teamId: team.id }, query: { includeInactive: 'true' } } }),
    game.status === 'live' ? s.client.GET('/v1/games/{id}/events', { params: { path: { id } } }) : undefined,
  ]);
  const players = roster.data ?? [];
  const names = new Map(players.map((p) => [p.id, p.name]));
  const live = rules && events?.data;
  const sort = sortKey(query.sort);

  return (
    <div style={{ maxWidth: 960, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 24 }}>
      <a href={`/games?season=${game.seasonId}`}>← Games</a>
      <div>
        <h1 style={{ margin: 0, fontSize: 36 }}>
          {live ? `${team.name} vs ${game.opponent}` : `${team.name} ${stats.final.us}–${stats.final.them} ${game.opponent}`}
        </h1>
        <p style={{ margin: 0, color: 'var(--muted)' }}>
          <LocalTime iso={game.startsAt} />
          {game.location && ` · ${game.location}`}
          {game.status === 'live' && ' · Still in progress'}
        </p>
      </div>
      {live && (
        <LiveCard gameId={game.id} us={team.name} them={game.opponent} rules={rules} initial={live as GameEvent[]} names={Object.fromEntries(names)} />
      )}
      <section style={card}>
        <h2 style={{ margin: 0, fontSize: 20 }}>Team</h2>
        <Tiles items={teamTiles(stats.team)} />
      </section>
      <section style={card}>
        <h2 style={{ margin: 0, fontSize: 20 }}>Box score</h2>
        <PlayerTable
          lines={Object.values(stats.players)}
          names={names}
          sort={sort}
          href={(by) => `/games/${game.id}?sort=${by}`}
          you={players.find((p) => p.userId === s.me.id)?.id}
        />
      </section>
    </div>
  );
}
