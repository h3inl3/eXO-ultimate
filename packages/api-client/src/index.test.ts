import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApiClient } from './index.ts';

test('a request the server never answers is given up after 30 s, with its body and token sent', async () => {
  let body = '';
  let arrived!: (auth?: string) => void;
  const received = new Promise<string | undefined>((resolve) => (arrived = resolve));
  const server = createServer((req) => {
    req.on('data', (d) => (body += d)).on('end', () => arrived(req.headers.authorization)); // never replies
  }).listen(0);
  await new Promise((r) => server.once('listening', r));
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const api = createApiClient(
      `http://localhost:${(server.address() as AddressInfo).port}`,
      undefined,
      async () => 't0k',
    );
    const failed = assert.rejects(
      api.POST('/v1/teams', { body: { name: 'eXO', division: 'mixed' } as never }),
      { name: 'AbortError' },
    );
    assert.equal(await received, 'Bearer t0k');
    assert.equal(JSON.parse(body).name, 'eXO');
    mock.timers.tick(30_000);
    await failed;
  } finally {
    mock.timers.reset();
    server.closeAllConnections();
    server.close();
  }
});
