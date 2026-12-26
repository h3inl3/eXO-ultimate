import { NextResponse } from 'next/server';
import { api } from '../../../../lib/session';

// Signed-in data: no browser or CDN may keep it.
const headers = { 'cache-control': 'private, no-store' };

/** The game's events for a browser following it live; the sign-in cookie is out of the page's reach. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const client = await api();
  if (!client) return NextResponse.json({ error: 'unauthenticated' }, { status: 401, headers });
  const res = await client.GET('/v1/games/{id}/events', { params: { path: { id: (await params).id } } });
  return res.data ? NextResponse.json(res.data, { headers }) : NextResponse.json(res.error ?? { error: 'internal' }, { status: res.response.status, headers });
}
