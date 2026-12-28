import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createHmac } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { createServer } from '../src/http/server';
import { AppDatabase } from '../src/store/db';
import { EventStore } from '../src/store/eventStore';
import { Registry } from '../src/registry';
import { temporaryDirectory } from './helpers';
import { writeJsonAtomic } from '../src/config';
import { TokenStore, TokenStoreUnavailable } from '../src/secrets/tokenStore';
import type { Event } from '@repo-watch/shared';
import { FileTokenStore } from '../src/secrets/fileTokenStore';

let app: FastifyInstance, home: string, store: EventStore, registry: Registry, db: AppDatabase, port: number;
const ZERO_HASH = '0'.repeat(40);
let SECRET = ''; // set by rotateSecret(); rotation makes it the only valid token

async function rotateSecret(): Promise<string> {
  const response = await app.inject({ method: 'POST', url: '/api/webhook/secret/rotate', headers: { host: '127.0.0.1:6500', origin: 'http://127.0.0.1:6500' } });
  expect(response.statusCode).toBe(201);
  SECRET = response.json().secret;
  return SECRET;
}

beforeEach(async () => {
  home = await temporaryDirectory();
  db = new AppDatabase(path.join(home, 'events.db'));
  store = new EventStore(db, path.join(home, 'events.jsonl'));
  writeJsonAtomic(path.join(home, 'config.json'), {}); // 0600 config file exists as in production
  registry = new Registry(db, path.join(home, 'config.json'));
  app = await createServer({ store, registry, configFile: path.join(home, 'config.json'), tokenStore: new FileTokenStore(home) });
  await app.listen({ host: '127.0.0.1', port: 0 });
  port = (app.server.address() as { port: number }).port;
});
afterEach(async () => {
  await app.close(); store.close();
  fs.rmSync(home, { recursive: true, force: true });
});

function githubSignature(raw: string, secret = SECRET): string {
  return `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
}
/** Webhook requests travel over a real socket: inject bypasses the raw-buffer parser. */
async function postRaw(url: string, headers: Record<string, string>, body: string): Promise<{ statusCode: number; body: string }> {
  const response = await fetch(`http://127.0.0.1:${port}${url}`, { method: 'POST', headers, body });
  return { statusCode: response.status, body: await response.text() };
}
const allEvents = (): Event[] => store.archive.readAll();
const registerGithub = async (full = 'octo/repo') => registry.registerCloud({ type: 'github', remoteUrl: `https://github.com/${full}`, credentialId: 'x' }).catch(() => null);

describe('Phase 7 webhook endpoints', () => {
  it('403 when no secret configured (before any signature check)', async () => {
    const raw = JSON.stringify({ zen: 'x' });
    const github = await postRaw('/api/webhooks/github', { 'content-type': 'application/json', 'x-hub-signature-256': githubSignature(raw), 'x-github-event': 'ping' }, raw);
    expect(github.statusCode).toBe(403);
    const gitlab = await postRaw('/api/webhooks/gitlab', { 'content-type': 'application/json', 'x-gitlab-token': 'anything' }, raw);
    expect(gitlab.statusCode).toBe(403);
  });

  it('verifies GitHub signature on the raw body; bad/missing/wrong-prefix → 401', async () => {
    await rotateSecret();
    const raw = JSON.stringify({ zen: 'x' });
    const ok = await postRaw('/api/webhooks/github', { 'content-type': 'application/json', 'x-hub-signature-256': githubSignature(raw), 'x-github-event': 'ping' }, raw);
    expect(ok.statusCode).toBe(200);
    const bad = await postRaw('/api/webhooks/github', { 'content-type': 'application/json', 'x-hub-signature-256': githubSignature(raw, 'wrong'), 'x-github-event': 'ping' }, raw);
    expect(bad.statusCode).toBe(401);
    const missing = await postRaw('/api/webhooks/github', { 'content-type': 'application/json', 'x-github-event': 'ping' }, raw);
    expect(missing.statusCode).toBe(401);
    const wrongPrefix = await postRaw('/api/webhooks/github', { 'content-type': 'application/json', 'x-hub-signature-256': `sha1=${githubSignature(raw).slice(7)}`, 'x-github-event': 'ping' }, raw);
    expect(wrongPrefix.statusCode).toBe(401);
    expect(allEvents()).toHaveLength(0); // ping → 200, not stored
  });

  it('verifies GitLab token; wrong/missing → 401', async () => {
    await rotateSecret();
    const raw = JSON.stringify({ object_kind: 'push' });
    const ok = await postRaw('/api/webhooks/gitlab', { 'content-type': 'application/json', 'x-gitlab-token': SECRET }, raw);
    expect(ok.statusCode).toBe(200);
    const bad = await postRaw('/api/webhooks/gitlab', { 'content-type': 'application/json', 'x-gitlab-token': 'nope' }, raw);
    expect(bad.statusCode).toBe(401);
    const missing = await postRaw('/api/webhooks/gitlab', { 'content-type': 'application/json' }, raw);
    expect(missing.statusCode).toBe(401);
  });

  it('400 for non-json content type and invalid JSON', async () => {
    await rotateSecret();
    const text = await postRaw('/api/webhooks/github', { 'content-type': 'text/plain', 'x-github-event': 'push' }, '{}');
    expect(text.statusCode).toBe(400);
    const invalid = await postRaw('/api/webhooks/gitlab', { 'content-type': 'application/json', 'x-gitlab-token': SECRET }, '{nope');
    expect(invalid.statusCode).toBe(400);
  });

  it('Host/Origin exemption: tunnel Host + no Origin + valid signature → 200, bad signature → 401; other routes still guarded', async () => {
    await rotateSecret();
    const raw = JSON.stringify({ zen: 'x' });
    const ok = await postRaw('/api/webhooks/github', { host: 'tunnel.example.com', 'content-type': 'application/json', 'x-hub-signature-256': githubSignature(raw), 'x-github-event': 'ping' }, raw);
    expect(ok.statusCode).toBe(200);
    const bad = await postRaw('/api/webhooks/github', { host: 'tunnel.example.com', 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=' + '0'.repeat(64), 'x-github-event': 'ping' }, raw);
    expect(bad.statusCode).toBe(401);
    const guarded = await app.inject({ method: 'GET', url: '/api/status', headers: { host: 'tunnel.example.com' } });
    expect(guarded.statusCode).toBe(403);
  });

  it('maps GitHub push/PR webhooks to events with correct details', async () => {
    await rotateSecret();
    await registerGithub('Octo/Repo');
    const send = (event: string, payload: object) => {
      const raw = JSON.stringify(payload);
      return postRaw('/api/webhooks/github', { 'content-type': 'application/json', 'x-hub-signature-256': githubSignature(raw), 'x-github-event': event }, raw);
    };
    expect((await send('push', { ref: 'refs/heads/main', before: 'a'.repeat(40), after: 'b'.repeat(40), commits: [{ id: '1' }, { id: '2' }], sender: { login: 'octo' }, repository: { full_name: 'Octo/Repo' } })).statusCode).toBe(200);
    expect((await send('pull_request', { action: 'opened', pull_request: { number: 7, title: 'Add thing', user: { login: 'u' }, html_url: 'https://github.com/Octo/Repo/pull/7' }, repository: { full_name: 'octo/repo' } })).statusCode).toBe(200);
    expect((await send('issues', { action: 'opened', issue: { number: 3, title: 'Bug', user: { login: 'v' }, html_url: 'https://github.com/Octo/Repo/issues/3' }, repository: { full_name: 'Octo/Repo' } })).statusCode).toBe(200);
    await store.flush();
    const stored = allEvents();
    expect(stored).toHaveLength(3);
    expect(stored.find(e => e.action === 'cloud_push')!.detail).toMatchObject({ action: 'cloud_push', ref: 'refs/heads/main', afterHash: 'b'.repeat(40), commitCount: 2, pusher: 'octo' });
    expect(stored.find(e => e.action === 'pr_open')!.detail).toMatchObject({ action: 'pr_open', number: 7, title: 'Add thing', author: 'u', url: 'https://github.com/Octo/Repo/pull/7' });
    expect(stored.find(e => e.action === 'issue_open')!.detail).toMatchObject({ action: 'issue_open', number: 3, title: 'Bug', author: 'v' });
    expect(stored.every(e => e.source === 'github' && e.category === 'cloud')).toBe(true);
    expect(stored.every(e => /^\d{4}-\d{2}-\d{2}T/.test(e.timestamp))).toBe(true);
  });

  it('maps GitLab Push/MR/Issue hooks (header dispatch, object_kind fallback)', async () => {
    await rotateSecret();
    await registry.registerCloud({ type: 'gitlab', remoteUrl: 'https://gitlab.com/group/repo', credentialId: 'x' }).catch(() => null);
    const send = (payload: object, headers: Record<string, string> = {}) => {
      const raw = JSON.stringify(payload);
      return postRaw('/api/webhooks/gitlab', { 'content-type': 'application/json', 'x-gitlab-token': SECRET, ...headers }, raw);
    };
    expect((await send({ ref: 'refs/heads/main', before: 'a'.repeat(40), after: 'b'.repeat(40), total_commits_count: 5, user_username: 'dev', project: { path_with_namespace: 'Group/Repo' } }, { 'x-gitlab-event': 'Push Hook' })).statusCode).toBe(200);
    expect((await send({ object_kind: 'push', ref: 'refs/heads/feature', before: ZERO_HASH, after: 'c'.repeat(40), total_commits_count: 1, user_username: 'dev', project: { path_with_namespace: 'group/repo' } })).statusCode).toBe(200);
    await store.flush();
    const stored = allEvents();
    expect(stored).toHaveLength(2);
    expect(stored[0].detail).toMatchObject({ action: 'cloud_push', ref: 'refs/heads/main', commitCount: 5, pusher: 'dev' });
    expect(stored[1].detail).toMatchObject({ action: 'cloud_push', ref: 'refs/heads/feature', beforeHash: ZERO_HASH });
    // Real MR Hook shape: author lives in the top-level user object.
    const mrRaw = { object_kind: 'merge_request', user: { username: 'dev' }, project: { path_with_namespace: 'group/repo' }, object_attributes: { iid: 9, title: 'MR', url: 'https://gitlab.com/group/repo/-/merge_requests/9', action: 'merge' } };
    expect((await send(mrRaw, { 'x-gitlab-event': 'Merge Request Hook' })).statusCode).toBe(200);
    const issueRaw = { object_kind: 'issue', user: { username: 'dev' }, project: { path_with_namespace: 'group/repo' }, object_attributes: { iid: 4, title: 'Issue', url: 'https://gitlab.com/group/repo/-/issues/4', action: 'close' } };
    expect((await send(issueRaw, { 'x-gitlab-event': 'Issue Hook' })).statusCode).toBe(200);
    await store.flush();
    const now = allEvents();
    expect(now.find(e => e.action === 'pr_merge')!.detail).toMatchObject({ number: 9, title: 'MR', author: 'dev' });
    expect(now.find(e => e.action === 'issue_close')!.detail).toMatchObject({ number: 4, title: 'Issue' });
    expect(now.every(e => e.source === 'gitlab')).toBe(true);
  });

  it('200 without storing: ping, unknown events, unmatched repo, archived repo', async () => {
    await rotateSecret();
    await registerGithub();
    await app.inject({ method: 'DELETE', url: `/api/repos/${(await app.inject({ method: 'GET', url: '/api/repos?includeArchived=1', headers: { host: '127.0.0.1:6500' } })).json()[0].id}`, headers: { host: '127.0.0.1:6500', origin: 'http://127.0.0.1:6500' } });
    const send = (event: string, payload: object) => {
      const raw = JSON.stringify(payload);
      return postRaw('/api/webhooks/github', { 'content-type': 'application/json', 'x-hub-signature-256': githubSignature(raw), 'x-github-event': event }, raw);
    };
    expect((await send('ping', { zen: 'x', repository: { full_name: 'octo/repo' } })).statusCode).toBe(200);
    expect((await send('fork', { repository: { full_name: 'octo/repo' } })).statusCode).toBe(200);
    expect((await send('push', { ref: 'refs/heads/main', after: 'b'.repeat(40), sender: { login: 'x' }, repository: { full_name: 'other/repo' } })).statusCode).toBe(200);
    expect((await send('push', { ref: 'refs/heads/main', after: 'b'.repeat(40), sender: { login: 'x' }, repository: { full_name: 'octo/repo' } })).statusCode).toBe(200);
    expect(allEvents()).toHaveLength(0); // archived / unmatched → never stored
  });

  it('dedups: webhook push then poller push → one event; branch deletions on different refs never collide; PR close/reopen/close deduped', async () => {
    await rotateSecret();
    await registerGithub();
    const send = (event: string, payload: object) => {
      const raw = JSON.stringify(payload);
      return postRaw('/api/webhooks/github', { 'content-type': 'application/json', 'x-hub-signature-256': githubSignature(raw), 'x-github-event': event }, raw);
    };
    const hash = 'c'.repeat(40);
    await send('push', { ref: 'refs/heads/main', before: 'a'.repeat(40), after: hash, commits: [], sender: { login: 'o' }, repository: { full_name: 'octo/repo' } });
    // The poller later observes the same push (identity = ref + afterHash).
    const { mapGithubEvent } = await import('../src/cloud/cloudPoller');
    const repoId = allEvents()[0].repoId;
    const polled = mapGithubEvent({ id: '99', raw: { id: '99', type: 'PushEvent', created_at: new Date().toISOString(), actor: { login: 'o' }, payload: { ref: 'refs/heads/main', before: 'a'.repeat(40), head: hash } } }, repoId)!;
    await store.append({ ...polled.event, id: polled.id });
    await send('push', { ref: 'refs/heads/feature', before: 'a'.repeat(40), after: ZERO_HASH, commits: [], sender: { login: 'o' }, repository: { full_name: 'octo/repo' } });
    await send('push', { ref: 'refs/heads/other', before: 'a'.repeat(40), after: ZERO_HASH, commits: [], sender: { login: 'o' }, repository: { full_name: 'octo/repo' } });
    await send('pull_request', { action: 'closed', pull_request: { number: 5, user: { login: 'u' }, html_url: 'https://github.com/octo/repo/pull/5' }, repository: { full_name: 'octo/repo' } });
    await send('pull_request', { action: 'opened', pull_request: { number: 5, title: 'x', user: { login: 'u' }, html_url: 'https://github.com/octo/repo/pull/5' }, repository: { full_name: 'octo/repo' } });
    await send('pull_request', { action: 'closed', pull_request: { number: 5, user: { login: 'u' }, html_url: 'https://github.com/octo/repo/pull/5' }, repository: { full_name: 'octo/repo' } });
    await store.flush();
    const stored = allEvents();
    expect(stored.filter(e => e.action === 'cloud_push')).toHaveLength(3); // push + 2 deletions, poller copy deduped
    // close→reopen→close: both closes share one identity (known dedup
    // semantics, §3.4), the reopen is its own event.
    const prEvents = stored.filter(e => e.action.startsWith('pr_'));
    expect(prEvents).toHaveLength(2);
    expect(prEvents.map(e => e.action).sort()).toEqual(['pr_close', 'pr_open']);
  });

  it('responds 200 fast and survives a failing store append (logged, no crash)', async () => {
    await rotateSecret();
    await registerGithub();
    const failing = new EventStore(new AppDatabase(path.join(home, 'fail.db')), path.join(home, 'fail.jsonl'));
    failing.append = (_input: Parameters<EventStore['append']>[0]) => Promise.reject(new Error('disk full'));
    const app2 = await createServer({ store: failing, registry, tokenStore: new FileTokenStore(home), configFile: path.join(home, 'config.json') });
    await app2.listen({ host: '127.0.0.1', port: 0 });
    const port2 = (app2.server.address() as { port: number }).port;
    const raw = JSON.stringify({ ref: 'refs/heads/main', after: 'b'.repeat(40), commits: [], sender: { login: 'o' }, repository: { full_name: 'octo/repo' } });
    const started = Date.now();
    const response = await fetch(`http://127.0.0.1:${port2}/api/webhooks/github`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': githubSignature(raw), 'x-github-event': 'push' }, body: raw });
    expect(response.status).toBe(200);
    expect(Date.now() - started).toBeLessThan(200);
    await app2.close(); failing.close();
  });

  it('body over 1MB → 413', async () => {
    await rotateSecret();
    const raw = JSON.stringify({ blob: 'x'.repeat(1024 * 1024 + 10) });
    const response = await postRaw('/api/webhooks/github', { 'content-type': 'application/json', 'x-hub-signature-256': githubSignature(raw), 'x-github-event': 'push' }, raw);
    expect(response.statusCode).toBe(413);
  });

  it('secret lifecycle: rotate returns plaintext once, config never echoes, old secret dies', async () => {
    const localHeaders = { host: '127.0.0.1:6500', origin: 'http://127.0.0.1:6500' };
    const staleToken = 'whsec-test-secret';
    const before = await app.inject({ method: 'GET', url: '/api/webhook/config', headers: localHeaders });
    expect(before.json()).toMatchObject({ secretConfigured: false, githubUrl: 'http://127.0.0.1:6500/api/webhooks/github', gitlabUrl: 'http://127.0.0.1:6500/api/webhooks/gitlab' });
    expect(before.json().tunnelHint).toContain('/api/webhooks');
    const secret = await rotateSecret();
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    const config = await app.inject({ method: 'GET', url: '/api/webhook/config', headers: localHeaders });
    expect(config.json().secretConfigured).toBe(true);
    expect(config.body).not.toContain(secret);
    expect(fs.statSync(path.join(home, 'config.json')).mode & 0o777).toBe(0o600);
    const raw = JSON.stringify({ zen: 'x' });
    const oldSecret = await postRaw('/api/webhooks/github', { 'content-type': 'application/json', 'x-hub-signature-256': githubSignature(raw, staleToken), 'x-github-event': 'ping' }, raw);
    expect(oldSecret.statusCode).toBe(401);
    const newSecret = await postRaw('/api/webhooks/github', { 'content-type': 'application/json', 'x-hub-signature-256': githubSignature(raw, secret), 'x-github-event': 'ping' }, raw);
    expect(newSecret.statusCode).toBe(200);
  });

  it('rotation preserves sibling config keys (repositories/credentials)', async () => {
    await registerGithub();
    await app.inject({ method: 'POST', url: '/api/webhook/secret/rotate', headers: { host: '127.0.0.1:6500', origin: 'http://127.0.0.1:6500' } });
    const config = JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8'));
    expect(config.repositories).toHaveLength(1);
    // Phase 9 §5.6: webhookSecret no longer in config.json; key stored in TokenStore.
    expect(config).not.toHaveProperty('webhookSecret');
    const stored = await new FileTokenStore(home).get('webhook-secret');
    expect(typeof stored).toBe('string');
    const raw = JSON.stringify({ zen: 'x' });
    const ok = await postRaw('/api/webhooks/gitlab', { 'content-type': 'application/json', 'x-gitlab-token': stored ?? '' }, raw);
    expect(ok.statusCode).toBe(200);
  });

  it('Phase 9 §3.1: TokenStoreUnavailable → webhook 403 (never 500), credentials CRUD 503 desensitized', async () => {
    const unavailable: TokenStore = {
      async get() { throw new TokenStoreUnavailable('keychain locked'); },
      async set() { throw new TokenStoreUnavailable('keychain locked'); },
      async delete() { throw new TokenStoreUnavailable('keychain locked'); },
      async has() { return false; },
      async probe() { return false; },
    };
    const localHeaders = { host: '127.0.0.1:6500', origin: 'http://127.0.0.1:6500' };
    const broken = await createServer({ store, registry, configFile: path.join(home, 'config.json'), tokenStore: unavailable });
    await broken.listen({ host: '127.0.0.1', port: 0 });
    const brokenPort = (broken.server.address() as { port: number }).port;
    const raw = JSON.stringify({ zen: 'x' });
    const gh = await fetch(`http://127.0.0.1:${brokenPort}/api/webhooks/github`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': githubSignature(raw), 'x-github-event': 'ping' }, body: raw,
    });
    expect(gh.status).toBe(403);
    const gl = await fetch(`http://127.0.0.1:${brokenPort}/api/webhooks/gitlab`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-gitlab-token': 'anything' }, body: raw,
    });
    expect(gl.status).toBe(403);
    const created = await broken.inject({ method: 'POST', url: '/api/credentials', headers: { ...localHeaders, 'content-type': 'application/json' }, payload: { platform: 'github', token: 'top-secret-pat' } });
    expect(created.body).not.toContain('top-secret-pat');
    expect(created.statusCode).toBe(503);
    expect(created.body).not.toContain('keychain locked');
    const rotated = await broken.inject({ method: 'POST', url: '/api/webhook/secret/rotate', headers: localHeaders });
    expect(rotated.statusCode).toBe(503);
    const webhookConfig = await broken.inject({ method: 'GET', url: '/api/webhook/config', headers: localHeaders });
    expect(webhookConfig.statusCode).toBe(200);
    expect(webhookConfig.json().secretConfigured).toBe(false);
    await broken.close();
  });
});
