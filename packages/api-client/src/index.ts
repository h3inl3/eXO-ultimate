import createClient from 'openapi-fetch';
import type { paths } from './schema.d.ts';

export type { paths, components } from './schema.d.ts';

const REQUEST_TIMEOUT_MS = 30_000;

/**
 * Typed client for the eXO API. Regenerate types with `pnpm api:generate` after changing routes.
 * `getToken` is called before each request (mobile refreshes its access token there).
 */
export function createApiClient(
  baseUrl: string,
  headers?: Record<string, string>,
  getToken?: () => Promise<string | null>,
) {
  const client = createClient<paths>({
    baseUrl,
    headers,
    // Give up after 30 s, the API's own limit. The signal goes on the Request, because passing it as a
    // fetch option turns off Next.js request sharing. Hermes may lack AbortSignal.timeout.
    fetch: (request) => {
      const abort = new AbortController();
      setTimeout(() => abort.abort(), REQUEST_TIMEOUT_MS);
      // `never`: React Native and Node describe the same Request with clashing types.
      return fetch(new Request(request as never, { signal: abort.signal }) as never);
    },
  });
  if (getToken) {
    client.use({
      async onRequest({ request }) {
        const token = await getToken();
        if (token) request.headers.set('authorization', `Bearer ${token}`);
        return request;
      },
    });
  }
  return client;
}
