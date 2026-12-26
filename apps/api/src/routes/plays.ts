import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { error, play, playCreate, playListItem, playUpdate, type Role } from '@exo/shared';
import { idParam, json } from '../openapi.ts';
import { db } from '../db/client.ts';
import { plays } from '../db/schema.ts';
import { HttpError, requireRole } from '../auth.ts';

const tags = ['plays'];
const teamParam = json(z.object({ teamId: z.uuid() }));

/** The play, after checking the caller has at least `min` on its team. */
async function loadPlay(req: FastifyRequest, id: string, min: Role) {
  const [p] = await db.select().from(plays).where(eq(plays.id, id));
  if (!p) throw new HttpError(404, 'play not found');
  await requireRole(req, p.teamId, min);
  return p;
}

export async function playRoutes(app: FastifyInstance) {
  app.get<{ Params: { teamId: string } }>('/v1/teams/:teamId/plays', {
    schema: { tags, params: teamParam, response: { 200: json(z.array(playListItem), 'output'), 404: json(error) } },
  }, async (req) => {
    await requireRole(req, req.params.teamId, 'player');
    return db
      .select({
        id: plays.id, teamId: plays.teamId, name: plays.name, kind: plays.kind,
        tags: plays.tags, version: plays.version, updatedAt: plays.updatedAt,
      })
      .from(plays)
      .where(eq(plays.teamId, req.params.teamId))
      .orderBy(plays.name);
  });

  app.post<{ Params: { teamId: string } }>('/v1/teams/:teamId/plays', {
    schema: { tags, params: teamParam, body: json(playCreate), response: { 201: json(play, 'output'), 404: json(error) } },
  }, async (req, reply) => {
    await requireRole(req, req.params.teamId, 'coach');
    const body = playCreate.parse(req.body);
    const [p] = await db.insert(plays).values({ ...body, teamId: req.params.teamId }).returning();
    return reply.code(201).send(p);
  });

  app.get<{ Params: { id: string } }>('/v1/plays/:id', {
    schema: { tags, params: idParam, response: { 200: json(play, 'output'), 404: json(error) } },
  }, async (req) => loadPlay(req, req.params.id, 'player'));

  app.patch<{ Params: { id: string } }>('/v1/plays/:id', {
    schema: { tags, params: idParam, body: json(playUpdate), response: { 200: json(play, 'output'), 404: json(error), 409: json(error) } },
  }, async (req) => {
    const current = await loadPlay(req, req.params.id, 'coach');
    const { version, ...body } = playUpdate.parse(req.body);
    if (Object.keys(body).length === 0) throw new HttpError(400, 'nothing to update');
    // The version check is part of the update, so of two concurrent saves only one matches.
    const [p] = await db
      .update(plays)
      .set({ ...body, version: sql`${plays.version} + 1`, updatedAt: sql`now()` })
      .where(and(eq(plays.id, current.id), eq(plays.version, version)))
      .returning();
    if (!p) throw new HttpError(409, 'the play has changed since you opened it');
    return p;
  });

  app.delete<{ Params: { id: string } }>('/v1/plays/:id', {
    schema: { tags, params: idParam, response: { 204: { type: 'null' }, 404: json(error) } },
  }, async (req, reply) => {
    const current = await loadPlay(req, req.params.id, 'coach');
    await db.delete(plays).where(eq(plays.id, current.id));
    return reply.code(204).send();
  });
}
