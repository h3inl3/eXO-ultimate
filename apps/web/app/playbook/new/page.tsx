import { redirect } from 'next/navigation';
import { isStaff, session } from '../../../lib/session';
import { PlayEditor } from '../editor';

export default async function NewPlay() {
  const s = await session();
  if (!s) redirect('/auth/login?returnTo=/playbook/new');
  if (!s.team) redirect('/');
  if (!isStaff(s.team.role)) redirect('/playbook');
  return <PlayEditor teamId={s.team.id} editable />;
}
