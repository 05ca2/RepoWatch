import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { createServer } from '../src/http/server';
import { AppDatabase } from '../src/store/db';
import { EventStore } from '../src/store/eventStore';
import { Registry } from '../src/registry';
import { createRepository, temporaryDirectory } from './helpers';
import { FileTokenStore } from '../src/secrets/fileTokenStore';
import type { MirrorManager } from '../src/mirror/mirrorManager';
import type { MirrorState } from '../src/mirror/mirrorPaths';

let app: FastifyInstance, home: string, repo: string, store: EventStore, registry: Registry, db: AppDatabase;
const get = (url: string) => app.inject({ method: 'GET', url, headers: { host: '127.0.0.1:6500' } });
const headers = { host: '127.0.0.1:6500', origin: 'http://127.0.0.1:6500' };
async function post(url: string, body: unknown) { return app.inject({ method: 'POST', url, headers: { ...headers, 'content-type': 'application/json' }, payload: body as object }); }
async function register(): Promise<{ id: string }> {
  const response = await post('/api/repos', { type: 'local', path: repo });
  expect(response.statusCode).toBe(201);
  return response.json();
}
beforeEach(async () => {
  home = await temporaryDirectory(); repo = await createRepository();
  db = new AppDatabase(path.join(home, 'events.db'));
  store = new EventStore(db, path.join(home, 'events.jsonl'));
  registry = new Registry(db, path.join(home, 'config.json'));
  // Registration must not kick off real mirror clones in this suite: a stub
  // manager keeps every ensureMirror/pull/sync a harmless no-op.
  const noopMirror = {
    ensureMirror: async (_id: string): Promise<MirrorState> => ({ status: 'error', lastSyncedAt: null, message: 'disabled' }),
    pull: async (_id: string): Promise<MirrorState> => ({ status: 'error', lastSyncedAt: null, message: 'disabled' }),
    sync: (_id: string): MirrorState => ({ status: 'error', lastSyncedAt: null, message: 'disabled' }),
    status: (_id: string): MirrorState => ({ status: 'error', lastSyncedAt: null, message: 'disabled' }),
    dirFor: (id: string) => path.join(home, 'mirrors', id),
  } as unknown as MirrorManager;
  app = await createServer({ store, registry, configFile: path.join(home, 'config.json'), tokenStore: new FileTokenStore(home), mirrorManager: noopMirror, watcherState: () => 'running' });
});
afterEach(async () => {
  await app.close(); store.close();
  fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
});

describe('Phase 2 REST API', () => {
  it('registers, deduplicates, archives/restores, scans and filters events', async () => {
    const { id } = await register();
    expect((await get('/api/repos')).json()).toHaveLength(1);
    expect((await post('/api/repos', { type: 'local', path: repo })).json().error.code).toBe('REPO_ALREADY_EXISTS');
    for (let i = 0; i < 3; i++) await store.append({ repoId: id, category: 'file', action: 'add', filePath: `file-${i}.txt`, source: 'local-fs', detail: { action: 'add', sizeBytes: i, isBinary: false } });
    await store.append({ repoId: id, category: 'git', action: 'tag', source: 'local-git', detail: { action: 'tag', refName: 'v1', op: 'create' } });
    const page = (await get(`/api/repos/${id}/events?category=file&q=file-&page=1&pageSize=2`)).json();
    expect(page.items.map((e: { seq: number }) => e.seq)).toEqual([3, 2]);
    expect(page.total).toBe(3);
    expect((await get(`/api/repos/${id}/events?category=git&action=tag`)).json().items).toHaveLength(1);
    const all = (await get(`/api/repos/${id}/events?pageSize=50`)).json().items as { seq: number; timestamp: string }[];
    const cutoff = all[1].timestamp;
    const ranged = (await get(`/api/repos/${id}/events?from=${encodeURIComponent(cutoff)}&to=${encodeURIComponent(all[0].timestamp)}`)).json();
    expect(ranged.items.every((item: { timestamp: string }) => item.timestamp >= cutoff && item.timestamp <= all[0].timestamp)).toBe(true);
    expect((await app.inject({ method: 'DELETE', url: `/api/repos/${id}`, headers })).statusCode).toBe(204);
    expect((await get(`/api/repos/${id}/events`)).statusCode).toBe(200);
    expect((await get(`/api/repos/${id}/files`)).statusCode).toBe(410);
    expect((await post('/api/repos', { type: 'local', path: repo })).statusCode).toBe(200);
    const parent = await temporaryDirectory();
    const scannedRepo = path.join(parent, 'child');
    await fs.promises.rename(repo, scannedRepo);
    repo = scannedRepo;
    const scan = await post('/api/repos/scan', { parentPath: parent });
    expect(scan.statusCode, scan.body).toBe(200);
    expect(scan.json().found).toEqual([{ path: scannedRepo, name: 'child' }]);
    expect((await get(`/api/repos/${crypto.randomUUID()}/events`)).statusCode).toBe(404);
  });

  it('enforces Host and Origin, including development whitelist', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/repos', headers: { host: 'evil.example' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/repos', headers: { ...headers, origin: 'https://evil.example' }, payload: {} })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/repos', headers: { host: headers.host, 'content-type': 'application/json' }, payload: {} })).statusCode).toBe(403);
    process.env.NODE_ENV = 'development';
    expect((await app.inject({ method: 'POST', url: '/api/repos', headers: { ...headers, origin: 'http://localhost:5173' }, payload: { type: 'local', path: repo } })).statusCode).toBe(201);
    delete process.env.NODE_ENV;
  });

  it('validates cloud SSRF allowlist and the real cloud listing endpoint', async () => {
    // Phase 4 replaced the 501 stub: without a credential the listing is 404.
    const noCredential = await get('/api/cloud/repos?platform=github');
    expect(noCredential.statusCode).toBe(404);
    expect(noCredential.json().error.code).toBe('CREDENTIAL_NOT_FOUND');
    const credential = await post('/api/credentials', { platform: 'github', token: 'test-token' });
    expect((await post('/api/repos', { type: 'github', remoteUrl: 'https://evil.example/a/b', credentialId: credential.json().id })).statusCode).toBe(422);
    expect((await post('/api/repos', { type: 'github', remoteUrl: 'https://github.com/owner/repo', credentialId: credential.json().id })).statusCode).toBe(201);
    // Phase 4 §3.0/§6: GitLab subgroups are out of scope → 422.
    const glCredential = (await post('/api/credentials', { platform: 'gitlab', token: 'gl' })).json().id;
    const subgroup = await post('/api/repos', { type: 'gitlab', remoteUrl: 'https://gitlab.com/group/sub/project', credentialId: glCredential });
    expect(subgroup.statusCode).toBe(422); expect(subgroup.json().error.code).toBe('VALIDATION_FAILED');
    const created = await post('/api/repos', { type: 'gitlab', remoteUrl: 'https://gitlab.com/group/project', credentialId: glCredential });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ cloudId: 'group/project', remoteUrl: 'https://gitlab.com/group/project' });
    expect((await post('/api/repos', { type: 'gitlab', remoteUrl: 'https://gitlab.com/group/project', credentialId: glCredential })).statusCode).toBe(409);
    await app.inject({ method: 'DELETE', url: `/api/repos/${created.json().id}`, headers });
    const restored = await post('/api/repos', { type: 'gitlab', remoteUrl: 'https://gitlab.com/group/project', credentialId: glCredential });
    expect(restored.statusCode).toBe(200); expect(restored.json().cloudId).toBe('group/project');
    // A gitlab credential must never be used for a github repository.
    const gitlab = await post('/api/credentials', { platform: 'gitlab', token: 'gl-token' });
    const mismatch = await post('/api/repos', { type: 'github', remoteUrl: 'https://github.com/owner/other', credentialId: gitlab.json().id });
    expect(mismatch.statusCode).toBe(400); expect(mismatch.json().error.code).toBe('VALIDATION_FAILED');
  });

  it('maps local registration and scan validation failures to 400/422, never 500', async () => {
    const plainFile = path.join(home, 'plain.txt');
    fs.writeFileSync(plainFile, 'not a directory');
    const relative = await post('/api/repos', { type: 'local', path: 'relative/path' });
    expect(relative.statusCode).toBe(400); expect(relative.json().error.code).toBe('VALIDATION_FAILED');
    const file = await post('/api/repos', { type: 'local', path: plainFile });
    expect(file.statusCode).toBe(400); expect(file.json().error.code).toBe('VALIDATION_FAILED');
    const missing = await post('/api/repos', { type: 'local', path: path.join(home, 'does-not-exist') });
    expect(missing.statusCode).toBe(400); expect(missing.json().error.code).toBe('VALIDATION_FAILED');
    const nul = await post('/api/repos', { type: 'local', path: '/tmp/a\u0000b' });
    expect(nul.statusCode).toBe(422); expect(nul.json().error.code).toBe('PATH_NOT_ALLOWED');

    const scanMissing = await post('/api/repos/scan', { parentPath: '/nonexistent-xyz' });
    expect(scanMissing.statusCode).toBe(400); expect(scanMissing.json().error.code).toBe('VALIDATION_FAILED');
    const scanFile = await post('/api/repos/scan', { parentPath: plainFile });
    expect(scanFile.statusCode).toBe(400); expect(scanFile.json().error.code).toBe('VALIDATION_FAILED');
    const scanRelative = await post('/api/repos/scan', { parentPath: 'relative' });
    expect(scanRelative.statusCode).toBe(400); expect(scanRelative.json().error.code).toBe('VALIDATION_FAILED');

    const credential = await post('/api/credentials', { platform: 'gitlab', token: 'gl-token' });
    const badUrl = await post('/api/repos', { type: 'gitlab', remoteUrl: 'not-a-url', credentialId: credential.json().id });
    expect(badUrl.statusCode).toBe(400); expect(badUrl.json().error.code).toBe('VALIDATION_FAILED');
  });
});
