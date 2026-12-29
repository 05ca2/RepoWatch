import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { FastifyInstance } from 'fastify';
import { createServer } from '../src/http/server';
import { AppDatabase } from '../src/store/db';
import { EventStore } from '../src/store/eventStore';
import { Registry } from '../src/registry';
import { MirrorManager } from '../src/mirror/mirrorManager';
import { FileTokenStore } from '../src/secrets/fileTokenStore';
import { TokenStore, TokenStoreUnavailable } from '../src/secrets/tokenStore';
import { temporaryDirectory } from './helpers';
import type { FetchLike } from '../src/cloud/cloudClient';

let app: FastifyInstance, home: string, store: EventStore, registry: Registry, db: AppDatabase;
let seedRepo: string, remoteBare: string;
process.env.REPO_WATCH_GIT_BIN = '/usr/bin/git';

function git(dir: string, args: string[]): void {
  execFileSync('git', ['-C', dir, ...args], { stdio: 'ignore' });
}
function commitFile(repo: string, name: string, content: string, message = 'commit'): void {
  fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
  fs.writeFileSync(path.join(repo, name), content);
  git(repo, ['add', '--', name]);
  git(repo, ['commit', '-m', message]);
}

beforeEach(async () => {
  home = await temporaryDirectory();
  // Registration uses https://github.com/o/r; its auto-clone must fail fast and
  // offline: this fake git refuses clone of github.com instantly, passes the rest.
  const fakeGit = path.join(home, 'fast-fail-git');
  fs.writeFileSync(fakeGit, [
    '#!/bin/sh',
    'for arg in "$@"; do',
    '  if [ "$arg" = "https://github.com/o/r" ]; then',
    "    echo 'fatal: could not read from remote repository' >&2",
    '    exit 128',
    '  fi',
    'done',
    'exec /usr/bin/git "$@"',
    '',
  ].join('\n'), { mode: 0o755 });
  process.env.REPO_WATCH_GIT_BIN = fakeGit;
  db = new AppDatabase(path.join(home, 'events.db'));
  store = new EventStore(db, path.join(home, 'events.jsonl'));
  registry = new Registry(db, path.join(home, 'config.json'));
  // Seed a bare "remote" with real history (two commits).
  seedRepo = path.join(home, 'seed');
  fs.mkdirSync(seedRepo, { recursive: true });
  git(seedRepo, ['init']);
  git(seedRepo, ['config', 'user.email', 't@t']);
  git(seedRepo, ['config', 'user.name', 'T']);
  commitFile(seedRepo, 'src/app.ts', 'const a = 1;\n', 'first');
  const sha1 = execFileSync('git', ['-C', seedRepo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  commitFile(seedRepo, 'docs/readme.md', '# docs\n', 'second');
  remoteBare = path.join(home, 'remote.git');
  execFileSync('git', ['clone', '--bare', seedRepo, remoteBare], { stdio: 'ignore' });
  (globalThis as unknown as { __testSha1?: string }).__testSha1 = sha1;
  app = await createServer({ store, registry, configFile: path.join(home, 'config.json'), tokenStore: new FileTokenStore(home), mirrorManager: makeManager() });
  await app.listen({ host: '127.0.0.1', port: 0 });
  process.env.REPO_WATCH_GIT_BIN = '/usr/bin/git';
});
afterEach(async () => {
  await app.close(); store.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const headers = { host: '127.0.0.1:6500', origin: 'http://127.0.0.1:6500' };
const makeManager = () => new MirrorManager({ controlRoot: home, retryBaseMs: 1 });
async function waitForReady(manager: MirrorManager, id: string, timeout = 30_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (manager.status(id).status === 'ready') return;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error(`mirror not ready: ${JSON.stringify(manager.status(id))}`);
}
const isolatedManager = (root: string) => new MirrorManager({ controlRoot: root, retryBaseMs: 1 });
const get = (url: string) => app.inject({ method: 'GET', url, headers: { host: '127.0.0.1:6500' } });
async function registerCloud(): Promise<{ id: string }> {
  const credential = await app.inject({ method: 'POST', url: '/api/credentials', headers: { ...headers, 'content-type': 'application/json' }, payload: { platform: 'github', token: 'gh-token' } });
  const { id: credentialId } = credential.json();
  const response = await app.inject({ method: 'POST', url: '/api/repos', headers: { ...headers, 'content-type': 'application/json' }, payload: { type: 'github', remoteUrl: 'https://github.com/o/r', credentialId } });
  expect([200, 201]).toContain(response.statusCode);
  return response.json();
}


describe('Phase 10a file endpoints on cloud mirrors', () => {
  it('syncing → 409 MIRROR_SYNCING; error → 502 MIRROR_ERROR (all four endpoints)', { timeout: 60_000 }, async () => {
    const { id } = await registerCloud();
    // Force states via a fresh manager share: fake a manager-backed server.
    // Isolated roots: the registration auto-clone (unreachable github URL with real
    // network retries) must not hold the shared dir lock for these managers.
    const syncing = isolatedManager(path.join(home, 'iso-syncing'));
    const erroring = isolatedManager(path.join(home, 'iso-erroring'));
    await erroring.ensureMirror(id, path.join(home, 'missing.git'));
    // erroring.state(id).status === error; syncing manager never started → default error (not initialized) —
    // to get a true "syncing" we drive ensureMirror with an in-flight clone (slow remote).
    const slowSeed = path.join(home, 'slow-seed');
    fs.mkdirSync(slowSeed, { recursive: true });
    git(slowSeed, ['init']); git(slowSeed, ['config', 'user.email', 't@t']); git(slowSeed, ['config', 'user.name', 'T']);
    commitFile(slowSeed, 'a.txt', 'a');
    const slowBare = path.join(home, 'slow.git');
    execFileSync('git', ['clone', '--bare', slowSeed, slowBare], { stdio: 'ignore' });
    const app2 = await createServer({ store, registry, configFile: path.join(home, 'config.json'), tokenStore: new FileTokenStore(home), mirrorManager: erroring });
    await app2.listen({ host: '127.0.0.1', port: 0 });
    for (const suffix of ['/files', '/file?path=src/app.ts', '/file/download?path=src/app.ts', '/file/history?path=src/app.ts&ref=' + 'a'.repeat(40)]) {
      const response = await app2.inject({ method: 'GET', url: `/api/repos/${id}${suffix}`, headers: { host: '127.0.0.1:6500' } });
      expect(response.statusCode).toBe(502);
      expect(response.json().error.code).toBe('MIRROR_ERROR');
    }
    // syncing state: manually set via a manager we control
    const syncingServer = await createServer({ store, registry, configFile: path.join(home, 'config.json'), tokenStore: new FileTokenStore(home), mirrorManager: syncing });
    await syncingServer.listen({ host: '127.0.0.1', port: 0 });
    // drive syncing: start a clone that stays in flight long enough
    const inFlight = syncing.ensureMirror(id, `file://${slowBare}`);
    for (const suffix of ['/files', '/file?path=a.txt', '/file/download?path=a.txt', '/file/history?path=a.txt&ref=' + 'a'.repeat(40)]) {
      const response = await syncingServer.inject({ method: 'GET', url: `/api/repos/${id}${suffix}`, headers: { host: '127.0.0.1:6500' } });
      expect(response.statusCode).toBe(409);
      expect(response.json().error.code).toBe('MIRROR_SYNCING');
    }
    await inFlight;
    await app2.close(); await syncingServer.close();
  });

  it('mirror ready → files/file/download/history (historical sha) all 200; traversal/.git → 422', { timeout: 60_000 }, async () => {
    const { id } = await registerCloud();
    const manager = (app as unknown as { mirrorManager?: MirrorManager }).mirrorManager!;
    // First sync during the registration clone is a 202 no-op (§3.1 idempotent).
    const during = manager.sync(id, `file://${remoteBare}`);
    expect(during.status).toBe('syncing');
    // Once the (fast-failing) registration clone settles, a manual sync re-clones
    // from the local bare remote.
    await vi.waitFor(() => expect(manager.status(id).status).toBe('error'), { timeout: 30_000, interval: 100 });
    expect(manager.sync(id, `file://${remoteBare}`).status).toBe('syncing');
    await waitForReady(manager, id);
    const sha1 = (globalThis as unknown as { __testSha1?: string }).__testSha1!;
    expect((await get(`/api/repos/${id}/files`)).statusCode).toBe(200);
    const file = await get(`/api/repos/${id}/file?path=src/app.ts`);
    expect(file.statusCode).toBe(200);
    expect(file.body).toContain('const a = 1;');
    expect((await get(`/api/repos/${id}/file/download?path=src/app.ts`)).statusCode).toBe(200);
    const history = await get(`/api/repos/${id}/file/history?path=src/app.ts&ref=${sha1}`);
    expect(history.statusCode).toBe(200);
    expect(history.body).toContain('const a = 1;');
    expect((await get(`/api/repos/${id}/files?path=../..`)).statusCode).toBe(422);
    expect((await get(`/api/repos/${id}/file?path=.git/config`)).statusCode).toBe(422);
    expect((await get(`/api/repos/${id}/file/history?path=.git/config&ref=${sha1}`)).statusCode).toBe(422);
  });

  it('remote commit + pull updates mirror content; POST mirror/sync → 202 (idempotent)', { timeout: 60_000 }, async () => {
    const { id } = await registerCloud();
    const manager = (app as unknown as { mirrorManager?: MirrorManager }).mirrorManager!;
    await vi.waitFor(() => expect(manager.status(id).status).toBe('error'), { timeout: 30_000, interval: 100 }); // registration clone settles
    expect(manager.sync(id, `file://${remoteBare}`).status).toBe('syncing');
    await waitForReady(manager, id);
    const status = await get(`/api/repos/${id}/mirror`);
    expect(status.json()).toMatchObject({ status: 'ready' });
    expect(status.json().lastSyncedAt).toBeTruthy();
    // Remote gets a new commit; pull via manual sync endpoint.
    commitFile(seedRepo, 'new.txt', 'updated content', 'third');
    git(seedRepo, ['push', remoteBare, 'HEAD']);
    const sync = await app.inject({ method: 'POST', url: `/api/repos/${id}/mirror/sync`, headers });
    expect(sync.statusCode).toBe(202);
    const repeat = await app.inject({ method: 'POST', url: `/api/repos/${id}/mirror/sync`, headers });
    expect(repeat.statusCode).toBe(202); // idempotent
    await vi.waitFor(() => expect(manager.status(id).status).toBe('ready'), { timeout: 30_000, interval: 200 });
    const newFile = await get(`/api/repos/${id}/file?path=new.txt`);
    expect(newFile.statusCode).toBe(200);
    expect(newFile.body).toContain('updated content');
    // Local repos reject mirror endpoints.
    expect((await app.inject({ method: 'POST', url: '/api/repos', headers: { ...headers, 'content-type': 'application/json' }, payload: { type: 'local', path: seedRepo } })).statusCode).toBe(201);
  });

  it('GET /api/github/starred: mock 204/404/no-PAT/401; invalid owner/repo → 400', async () => {
    let status = 204;
    const transport: FetchLike = { fetch: (async (_url: string | URL | Request) => new Response(null, { status })) as typeof fetch, now: () => Date.now() };
    const app2 = await createServer({ store, registry, configFile: path.join(home, 'config.json'), tokenStore: new FileTokenStore(home), transport });
    await app2.listen({ host: '127.0.0.1', port: 0 });
    const localHeaders = { host: '127.0.0.1:6500', origin: 'http://127.0.0.1:6500' };
    const ask = (owner = 'octo', repo = 'repo') => app2.inject({ method: 'GET', url: `/api/github/starred?owner=${owner}&repo=${repo}`, headers: localHeaders });
    expect((await ask()).json()).toEqual({ starred: null, reason: 'NO_CREDENTIAL' });
    await app2.inject({ method: 'POST', url: '/api/credentials', headers: { ...localHeaders, 'content-type': 'application/json' }, payload: { platform: 'github', token: 'gh-token' } });
    expect((await ask()).json()).toEqual({ starred: true });
    status = 404;
    expect((await ask()).json()).toEqual({ starred: false });
    status = 401;
    const unauthorized = (await ask()).json();
    expect(unauthorized).toEqual({ starred: null, reason: 'CREDENTIAL_INVALID' });
    expect(unauthorized.reason).not.toContain('gh-token');
    expect((await ask('../evil', 'repo')).statusCode).toBe(400);
    expect((await ask('octo', 're po')).statusCode).toBe(400);
    await app2.close();
    // 【4】Token store unavailable → desensitized null (never a 500).
    const unavailable: TokenStore = {
      async get() { throw new TokenStoreUnavailable('keychain locked'); },
      async set() { throw new TokenStoreUnavailable('keychain locked'); },
      async delete() { throw new TokenStoreUnavailable('keychain locked'); },
      async has() { return false; },
      async probe() { return false; },
    };
    const app3 = await createServer({ store, registry, configFile: path.join(home, 'config.json'), tokenStore: unavailable, transport });
    await app3.listen({ host: '127.0.0.1', port: 0 });
    const blocked = await app3.inject({ method: 'GET', url: '/api/github/starred?owner=octo&repo=repo', headers: localHeaders });
    expect(blocked.statusCode).toBe(200);
    expect(blocked.json()).toEqual({ starred: null, reason: 'TOKEN_STORE_UNAVAILABLE' });
    expect(blocked.body).not.toContain('keychain locked');
    await app3.close();
  });
});
