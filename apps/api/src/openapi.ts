import type { FastifyInstance } from 'fastify';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { z } from 'zod';

/**
 * Zod → JSON Schema for route `schema` blocks. These only document the API (and drive
 * client generation): handlers still validate with Zod, and responses are sent as-is.
 */
export function json(schema: z.ZodType, io: 'input' | 'output' = 'input') {
  const { $schema: _, ...rest } = z.toJSONSchema(schema, { io, unrepresentable: 'any' });
  return rest;
}

export const idParam = json(z.object({ id: z.uuid() }));

export function registerOpenApi(app: FastifyInstance) {
  app.setValidatorCompiler(() => (data) => ({ value: data }));
  app.setSerializerCompiler(() => (data) => JSON.stringify(data));
  app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: 'eXO Ultimate API', version: '1' },
      components: {
        securitySchemes: {
          cognito: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'Cognito access token' },
          devUser: { type: 'apiKey', in: 'header', name: 'x-dev-user', description: 'Local dev only (DEV_AUTH=true)' },
        },
      },
      security: [{ cognito: [] }, { devUser: [] }],
    },
  });
  // The spec lists every route and shape, so it is only served outside production.
  if (process.env.NODE_ENV !== 'production') app.register(swaggerUi, { routePrefix: '/docs' });
}
