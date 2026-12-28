import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { createServer } from '../src/http/server';
import { AppDatabase } from '../src/store/db';
import { EventStore } from '../src/store/eventStore';
import { Registry } from '../src/registry';
import { temporaryDirectory } from './helpers';
import type { FetchLike } from '../src/cloud/cloudClient';
import { FileTokenStore } from '../src/secrets/fileTokenStore';

let app: FastifyInstance, home: string, store: EventStore, calls: string[];
const headers = { host: '127.0.0.1:6500', origin: 'http://127.0.0.1:6500' };
const json = (body: unknown, init: { status?: number; headers?: Record<string, string> } = {}) =>
  new Response(JSON.stringify(body), { status: init.status ?? 200, headers: { 'content-type': 'application/json', ...(init.headers ?? {}) } });
function transport(handler: (url: string) => Response): FetchLike {
  return { fetch: (async (url: string | URL | Request) => { calls.push(String(url)); return handler(String(url)); }) as typeof fetch, now: () => Date.now() };
}
async function post(url: string, body: unknown) { return app.inject({ method: 'POST', url, headers: { ...headers, 'content-type': 'application/json' }, payload: body as object }); }

beforeEach(async () => {
  home = await temporaryDirectory(); calls = [];
  const db = new AppDatabase(path.join(home, 'events.db'));
  store = new EventStore(db, path.join(home, 'events.jsonl'));
});
afterEach(() => { fs.rmSync(home, { recursive: true, force: true }); });

describe('GET /api/cloud/repos', () => {
  it('pages through every GitHub page, sorts by name and validates URLs', async () => {
    app = await createServer({
      store, registry: new Registry(store.database, path.join(home, 'config.json')), configFile: path.join(home, 'config.json'),
      tokenStore: new FileTokenStore(home),
      transport: transport(url => url.includes('page=2')
        ? json([{ full_name: 'o/alpha', name: 'alpha', html_url: 'https://github.com/o/alpha' }], { headers: { link: '' } })
        : json([{ full_name: 'o/zeta', name: 'zeta', html_url: 'https://github.com/o/zeta' }, { full_name: 'bad', name: 'bad', html_url: 'https://evil.example/bad' }], { headers: { link: '<https://api.github.com/user/repos?per_page=100&page=2>; rel="next"' } })),
    });
    await post('/api/credentials', { platform: 'github', token: 'gh-token' });
    const response = await app.inject({ method: 'GET', url: '/api/cloud/repos?platform=github', headers });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual([
      { id: 'o/alpha', name: 'alpha', url: 'https://github.com/o/alpha' },
      { id: 'o/zeta', name: 'zeta', url: 'https://github.com/o/zeta' },
    ]);
    expect(calls).toHaveLength(2);
    expect(response.body).not.toContain('gh-token');
    await app.close(); store.close();
  });

  it('pages GitLab projects by x-next-page and rejects subgroups', async () => {
    app = await createServer({
      store, registry: new Registry(store.database, path.join(home, 'config.json')), configFile: path.join(home, 'config.json'),
      tokenStore: new FileTokenStore(home),
      transport: transport(url => url.includes('page=2')
        ? json([{ path_with_namespace: 'g/two', name: 'two', web_url: 'https://gitlab.com/g/two' }], { headers: { 'x-next-page': '' } })
        : json([{ path_with_namespace: 'g/sub/deep', name: 'deep', web_url: 'https://gitlab.com/g/sub/deep' }], { headers: { 'x-next-page': '2' } })),    });
    await post('/api/credentials', { platform: 'gitlab', token: 'gl-token' });
    const response = await app.inject({ method: 'GET', url: '/api/cloud/repos?platform=gitlab', headers });
    expect(response.json()).toEqual([{ id: 'g/two', name: 'two', url: 'https://gitlab.com/g/two' }]);
    await app.close(); store.close();
  });

  it('maps platform/credential/upstream failures to the Phase 4 status table', async () => {
    app = await createServer({
      store, registry: new Registry(store.database, path.join(home, 'config.json')), configFile: path.join(home, 'config.json'), tokenStore: new FileTokenStore(home),
      transport: transport(() => json({ message: 'x' }, { status: 401 })),
    });
    const missing = await app.inject({ method: 'GET', url: '/api/cloud/repos', headers });
    expect(missing.statusCode).toBe(400); expect(missing.json().error.code).toBe('VALIDATION_FAILED');
    const invalid = await app.inject({ method: 'GET', url: '/api/cloud/repos?platform=bitbucket', headers });
    expect(invalid.statusCode).toBe(400);
    const noCredential = await app.inject({ method: 'GET', url: '/api/cloud/repos?platform=github', headers });
    expect(noCredential.statusCode).toBe(404); expect(noCredential.json().error.code).toBe('CREDENTIAL_NOT_FOUND');

    await post('/api/credentials', { platform: 'github', token: 'gh-token' });
    const unauthorized = await app.inject({ method: 'GET', url: '/api/cloud/repos?platform=github', headers });
    expect(unauthorized.statusCode).toBe(401); expect(unauthorized.json().error.code).toBe('CREDENTIAL_INVALID');
    expect(unauthorized.body).not.toContain('gh-token');
    await app.close(); store.close();

    const cases: [Response, number, string][] = [
      [json([], { status: 403, headers: { 'x-ratelimit-remaining': '0' } }), 429, 'CLOUD_RATE_LIMITED'],
      [json([], { status: 403, headers: { 'retry-after': '30' } }), 429, 'CLOUD_RATE_LIMITED'],
      [json([], { status: 403 }), 403, 'FORBIDDEN'],
      [json([], { status: 404 }), 404, 'REPO_NOT_FOUND'],
      [json([], { status: 429, headers: { 'retry-after': '5' } }), 429, 'CLOUD_RATE_LIMITED'],
    ];
    for (const [upstream, status, code] of cases) {
      const db = new AppDatabase(path.join(home, 'events.db'));
      const local = new EventStore(db, path.join(home, 'events.jsonl'));
      const server = await createServer({
        store: local, registry: new Registry(db, path.join(home, 'config.json')), configFile: path.join(home, 'config.json'), tokenStore: new FileTokenStore(home),
        transport: transport(() => upstream.clone()),
      });
      await server.inject({ method: 'POST', url: '/api/credentials', headers: { ...headers, 'content-type': 'application/json' }, payload: { platform: 'github', token: 't' } });
      const response = await server.inject({ method: 'GET', url: '/api/cloud/repos?platform=github', headers });
      expect([status, code]).toEqual([response.statusCode, response.json().error.code]);
      if (status === 429 && upstream.headers.get('retry-after')) expect(response.json().error.details.retryAfterMs).toBe(Number(upstream.headers.get('retry-after')) * 1000);
      await server.close(); local.close();
    }
  });
});
