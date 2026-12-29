import { notFound, redirect } from 'next/navigation';
import type { PlayDiagram } from '@exo/shared';
import { isStaff, session } from '../../../lib/session';
import { deletePlay } from '../../actions';
import { ConfirmForm } from '../../ui';
import { PlayEditor } from '../editor';

export default async function Play({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await session();
  if (!s) redirect(`/auth/login?returnTo=/playbook/${encodeURIComponent(id)}`);
  const res = await s.client.GET('/v1/plays/{id}', { params: { path: { id } } });
  if (res.response.status === 404) notFound();
  if (!res.data) return <p role="alert">Couldn&apos;t load this play. Reload the page.</p>;
  // openapi-fetch widens the [x, y] pairs to number[]; the API has already validated them.
  const play = { ...res.data, diagram: res.data.diagram as PlayDiagram };
  // The play can belong to another of the user's teams than the one selected.
  const editable = isStaff(s.teams.find((t) => t.id === play.teamId)?.role);

  return (
    <>
      <PlayEditor key={play.id} teamId={play.teamId} play={play} editable={editable} />
      {editable && (
        <div style={{ maxWidth: 960, margin: '24px auto 0' }}>
          <ConfirmForm action={deletePlay} label="Delete play" note="This can’t be undone." button="Delete for good">
            <input type="hidden" name="id" value={play.id} />
          </ConfirmForm>
        </div>
      )}
    </>
  );
}
