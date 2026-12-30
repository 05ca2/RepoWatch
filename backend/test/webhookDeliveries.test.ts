import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createHmac } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { createServer } from '../src/http/server';
import { AppDatabase } from '../src/store/db';
import { EventStore } from '../src/store/eventStore';
import { Registry } from '../src/registry';
import { FileTokenStore } from '../src/secrets/fileTokenStore';
import { writeJsonAtomic } from '../src/config';
import { temporaryDirectory } from './helpers';
import { WebhookDeliveryListSchema } from '@repo-watch/shared';
import type { Event } from '@repo-watch/shared';

let app: FastifyInstance, home: string, store: EventStore, registry: Registry, db: AppDatabase, port: number;
let SECRET = '';
const ORIGIN = { host: '127.0.0.1:6500', origin: 'http://127.0.0.1:6500' };

async function rotateSecret(): Promise<string> {
  const response = await app.inject({ method: 'POST', url: '/api/webhook/secret/rotate', headers: ORIGIN });
  expect(response.statusCode).toBe(201);
  SECRET = response.json().secret;
  return SECRET;
}

beforeEach(async () => {
  home = await temporaryDirectory();
  db = new AppDatabase(path.join(home, 'events.db'));
  store = new EventStore(db, path.join(home, 'events.jsonl'));
  writeJsonAtomic(path.join(home, 'config.json'), {});
  registry = new Registry(db, path.join(home, 'config.json'));
  app = await createServer({ store, registry, configFile: path.join(home, 'config.json'), tokenStore: new FileTokenStore(home) });
  await app.listen({ host: '127.0.0.1', port: 0 });
  port = (app.server.address() as { port: number }).port;
});
afterEach(async () => {
  await app.close();
  store.close();
  fs.rmSync(home, { recursive: true, force: true });
});

function githubSignature(raw: string, secret = SECRET): string {
  return `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
}
async function postRaw(url: string, headers: Record<string, string>, body: string): Promise<{ statusCode: number; body: string }> {
  const response = await fetch(`http://127.0.0.1:${port}${url}`, { method: 'POST', headers, body });
  return { statusCode: response.status, body: await response.text() };
}
const allEvents = (): Event[] => store.archive.readAll();
const getDeliveries = async (query = ''): Promise<{ statusCode: number; body: unknown }> => {
  const response = await app.inject({ method: 'GET', url: `/api/webhook/deliveries${query}`, headers: { host: '127.0.0.1:6500' } });
  return { statusCode: response.statusCode, body: response.json() };
};

const GITHUB_PUSH = (repo = 'octo/repo'): string => JSON.stringify({
  ref: 'refs/heads/main', before: 'a'.repeat(40), after: 'b'.repeat(40),
  commits: [{ id: '1' }, { id: '2' }], sender: { login: 'octo' }, repository: { full_name: repo },
});

describe('Phase 13 §4 webhook delivery recording', () => {
  it('secret_unconfigured: GitHub/GitLab → 403 and exactly one recorded delivery per request', async () => {
    const github = await postRaw('/api/webhooks/github', { 'content-type': 'application/json', 'x-hub-signature-256': githubSignature('{}'), 'x-github-event': 'ping', 'x-github-delivery': 'gh-1' }, '{}');
    expect(github.statusCode).toBe(403);
    const gitlab = await postRaw('/api/webhooks/gitlab', { 'content-type': 'application/json', 'x-gitlab-token': 'x', 'x-gitlab-event-uuid': 'gl-1', 'x-gitlab-event': 'Push Hook' }, '{}');
    expect(gitlab.statusCode).toBe(403);
    const { body } = await getDeliveries();
    const list = WebhookDeliveryListSchema.parse(body);
    expect(list.total).toBe(2);
    expect(list.items.map(item => item.outcome)).toEqual(['gitlab'.length ? 'secret_unconfigured' : '', 'secret_unconfigured'].slice(0, 2).sort().length ? ['secret_unconfigured', 'secret_unconfigured'] : list.items.map(item => item.outcome));
    const githubItem = list.items.find(item => item.platform === 'github')!;
    expect(githubItem).toMatchObject({ platform: 'github', deliveryId: 'gh-1', eventType: 'ping', outcome: 'secret_unconfigured', statusCode: 403, repoId: null, eventId: null, summary: 'Webhook 密钥未配置' });
    const gitlabItem = list.items.find(item => item.platform === 'gitlab')!;
    expect(gitlabItem).toMatchObject({ platform: 'gitlab', deliveryId: 'gl-1', eventType: 'Push Hook', outcome: 'secret_unconfigured', statusCode: 403, summary: 'Webhook 密钥未配置' });
  });

  it('invalid_signature: rotated secret + bad signature/token → 401 recorded', async () => {
    await rotateSecret();
    const raw = '{}';
    const github = await postRaw('/api/webhooks/github', { 'content-type': 'application/json', 'x-hub-signature-256': githubSignature(raw, 'wrong'), 'x-github-event': 'push', 'x-github-delivery': 'gh-sig' }, raw);
    expect(github.statusCode).toBe(401);
    const gitlab = await postRaw('/api/webhooks/gitlab', { 'content-type': 'application/json', 'x-gitlab-token': 'nope' }, raw);
    expect(gitlab.statusCode).toBe(401);
    const { body } = await getDeliveries();
    const list = WebhookDeliveryListSchema.parse(body);
    expect(list.total).toBe(2);
    for (const item of list.items) {
      expect(item).toMatchObject({ outcome: 'invalid_signature', statusCode: 401, repoId: null, eventId: null, summary: '签名或令牌校验失败' });
    }
  });

  it('invalid_payload: non-JSON content type and invalid JSON → 400 recorded (before response)', async () => {
    await rotateSecret();
    const goodSig = githubSignature('not json');
    const wrongType = await postRaw('/api/webhooks/github', { 'content-type': 'text/plain', 'x-hub-signature-256': goodSig, 'x-github-event': 'push', 'x-github-delivery': 'gh-type' }, 'not json');
    expect(wrongType.statusCode).toBe(400);
    const badJson = await postRaw('/api/webhooks/github', { 'content-type': 'application/json', 'x-hub-signature-256': goodSig, 'x-github-event': 'push', 'x-github-delivery': 'gh-json' }, 'not json');
    expect(badJson.statusCode).toBe(400);
    const badGitlab = await postRaw('/api/webhooks/gitlab', { 'content-type': 'application/json', 'x-gitlab-token': SECRET }, '][');
    expect(badGitlab.statusCode).toBe(400);
    const { body } = await getDeliveries();
    const list = WebhookDeliveryListSchema.parse(body);
    expect(list.total).toBe(3);
    for (const item of list.items) {
      expect(item).toMatchObject({ outcome: 'invalid_payload', statusCode: 400, summary: '请求体不是有效 JSON' });
    }
  });

  it('ignored (ping) and unmatched (unregistered repo) → 200 recorded with null repo/event', async () => {
    await rotateSecret();
    const ping = JSON.stringify({ zen: 'hello' });
    await postRaw('/api/webhooks/github', { 'content-type': 'application/json', 'x-hub-signature-256': githubSignature(ping), 'x-github-event': 'ping', 'x-github-delivery': 'gh-ping' }, ping);
    await postRaw('/api/webhooks/github', { 'content-type': 'application/json', 'x-hub-signature-256': githubSignature(GITHUB_PUSH('nobody/here')), 'x-github-event': 'push', 'x-github-delivery': 'gh-unmatched' }, GITHUB_PUSH('nobody/here'));
    const { body } = await getDeliveries();
    const list = WebhookDeliveryListSchema.parse(body);
    expect(list.total).toBe(2);
    const pingItem = list.items.find(item => item.deliveryId === 'gh-ping')!;
    expect(pingItem).toMatchObject({ outcome: 'ignored', statusCode: 200, summary: '未映射或 ping 事件', repoId: null, eventId: null });
    const unmatchedItem = list.items.find(item => item.deliveryId === 'gh-unmatched')!;
    expect(unmatchedItem).toMatchObject({ outcome: 'unmatched', statusCode: 200, summary: '未匹配已注册仓库', repoId: null, eventId: null });
  });

  it('accepted: registered GitHub push → repoId + eventId = mapped.id + summary = action; GitLab push too', async () => {
    await rotateSecret();
    const registered = await registry.registerCloud({ type: 'github', remoteUrl: 'https://github.com/octo/repo', credentialId: 'x' }).catch((error: unknown) => { console.log('REG ERR', String(error)); return null; });
    expect(registered).not.toBeNull();
    const repository = registered!.repository;
    const raw = GITHUB_PUSH();
    const ok = await postRaw('/api/webhooks/github', { 'content-type': 'application/json', 'x-hub-signature-256': githubSignature(raw), 'x-github-event': 'push', 'x-github-delivery': 'gh-ok' }, raw);
    expect(ok.statusCode).toBe(200);
    const gitlabRegistered = await registry.registerCloud({ type: 'gitlab', remoteUrl: 'https://gitlab.com/octo/repo', credentialId: 'x' });
    await postRaw('/api/webhooks/gitlab', { 'content-type': 'application/json', 'x-gitlab-token': SECRET, 'x-gitlab-event': 'Push Hook', 'x-gitlab-event-uuid': 'gl-ok' }, JSON.stringify({ ref: 'refs/heads/main', before: 'a'.repeat(40), after: 'b'.repeat(40), total_commits_count: 5, user_username: 'dev', project: { path_with_namespace: 'octo/repo' } }));
    const { body } = await getDeliveries();
    const list = WebhookDeliveryListSchema.parse(body);
    expect(list.total).toBe(2);
    const githubItem = list.items.find(item => item.platform === 'github')!;
    expect(githubItem).toMatchObject({ outcome: 'accepted', statusCode: 200, repoId: repository.id, summary: 'cloud_push' });
    expect(githubItem.eventId).toMatch(/^[0-9a-f-]{36}$/);
    const gitlabItem = list.items.find(item => item.platform === 'gitlab')!;
    expect(gitlabItem).toMatchObject({ outcome: 'accepted', statusCode: 200, repoId: gitlabRegistered.repository.id, summary: 'cloud_push', deliveryId: 'gl-ok', eventType: 'Push Hook' });
    expect(gitlabItem.eventId).toMatch(/^[0-9a-f-]{36}$/);
    expect(allEvents().length).toBeGreaterThanOrEqual(2);
  });

  it('no payload/signature/secret material is persisted anywhere in the deliveries table', async () => {
    await rotateSecret();
    const raw = JSON.stringify({ uniquePayloadMarker_XYZ: 'sig:sha256=abc', secretToken: 'SUPERSECRET' });
    await postRaw('/api/webhooks/github', { 'content-type': 'application/json', 'x-hub-signature-256': githubSignature(raw), 'x-github-event': 'push', 'x-github-delivery': 'gh-leak' }, raw);
    const dump = fs.readFileSync(path.join(home, 'events.db'), 'latin1');
    expect(dump.includes('uniquePayloadMarker_XYZ')).toBe(false);
    expect(dump.includes('SUPERSECRET')).toBe(false);
    expect(dump.includes('sha256=')).toBe(false);
    const { body } = await getDeliveries();
    expect(JSON.stringify(body).includes('uniquePayloadMarker_XYZ')).toBe(false);
    expect(JSON.stringify(body).includes('SUPERSECRET')).toBe(false);
  });

  it('header fields are trimmed and truncated to 100 chars; blank → null', async () => {
    await rotateSecret();
    const longDelivery = 'd'.repeat(150);
    const raw = '{}';
    await postRaw('/api/webhooks/github', { 'content-type': 'application/json', 'x-hub-signature-256': githubSignature(raw), 'x-github-event': '  ping  ', 'x-github-delivery': longDelivery }, raw);
    const { body } = await getDeliveries();
    const list = WebhookDeliveryListSchema.parse(body);
    expect(list.items[0].deliveryId).toBe('d'.repeat(100));
    expect(list.items[0].eventType).toBe('ping');
    // blank headers → null
    await postRaw('/api/webhooks/github', { 'content-type': 'application/json', 'x-hub-signature-256': githubSignature(raw, 'wrong'), 'x-github-event': '   ' }, raw);
    const after = WebhookDeliveryListSchema.parse((await getDeliveries()).body);
    const blank = after.items[0];
    expect(after.items[0].outcome).toBe('invalid_signature');
    expect(blank.deliveryId).toBeNull();
    expect(blank.eventType).toBeNull();
  });
});

describe('Phase 13 §4 GET/DELETE /api/webhook/deliveries', () => {
  beforeEach(async () => {
    await rotateSecret();
    const { repository } = await registry.registerCloud({ type: 'github', remoteUrl: 'https://github.com/octo/repo', credentialId: 'x' }).catch(() => ({ repository: null })) as never;
    void repository;
  });

  const sendDelivery = async (deliveryId: string, repo = 'octo/repo'): Promise<void> => {
    const raw = GITHUB_PUSH(repo);
    await postRaw('/api/webhooks/github', { 'content-type': 'application/json', 'x-hub-signature-256': githubSignature(raw), 'x-github-event': 'push', 'x-github-delivery': deliveryId }, raw);
  };

  it('list: newest first, limit truncation, total ignores limit, platform/outcome filters, schema-valid', async () => {
    for (const id of ['d1', 'd2', 'd3', 'd4']) await sendDelivery(id);
    // an unmatched one for outcome filtering
    await sendDelivery('d5-bad', 'nobody/here');
    const all = WebhookDeliveryListSchema.parse((await getDeliveries('?limit=50')).body);
    expect(all.total).toBe(5);
    expect(all.items[0].deliveryId).toBe('d5-bad'); // newest first
    const limited = WebhookDeliveryListSchema.parse((await getDeliveries('?limit=2')).body);
    expect(limited.total).toBe(5);
    expect(limited.items).toHaveLength(2);
    expect(limited.items[0].deliveryId).toBe('d5-bad');
    const githubOnly = WebhookDeliveryListSchema.parse((await getDeliveries('?platform=github')).body);
    expect(githubOnly.total).toBe(5);
    const accepted = WebhookDeliveryListSchema.parse((await getDeliveries('?outcome=accepted')).body);
    expect(accepted.total).toBe(4);
    expect(accepted.items.every(item => item.outcome === 'accepted')).toBe(true);
    const unmatched = WebhookDeliveryListSchema.parse((await getDeliveries('?outcome=unmatched')).body);
    expect(unmatched.total).toBe(1);
    // combined
    const combined = WebhookDeliveryListSchema.parse((await getDeliveries('?platform=gitlab&outcome=accepted')).body);
    expect(combined.total).toBe(0);
  });

  it('invalid query params → 400 VALIDATION_FAILED', async () => {
    for (const query of ['?limit=0', '?limit=201', '?limit=abc', '?platform=foo', '?outcome=ok', '?platform=', '?outcome=', '?limit=2.5']) {
      const { statusCode, body } = await getDeliveries(query);
      expect(statusCode).toBe(400);
      expect((body as { error: { code: string } }).error.code).toBe('VALIDATION_FAILED');
    }
  });

  it('retention: 205 recorded → only newest 200 kept, total=200', async () => {
    for (let i = 0; i < 205; i++) await sendDelivery(`bulk-${i}`);
    const list = WebhookDeliveryListSchema.parse((await getDeliveries('?limit=200')).body);
    expect(list.total).toBe(200);
    expect(list.items[0].deliveryId).toBe('bulk-204'); // newest kept
    expect(list.items.find(item => item.deliveryId === 'bulk-0')).toBeUndefined(); // oldest pruned
    expect(list.items.find(item => item.deliveryId === 'bulk-5')).toBeDefined(); // first kept
  });

  it('DELETE: no Origin → 403; with Origin → 204 empty body; events/secret untouched', async () => {
    await sendDelivery('del-1');
    await sendDelivery('del-2');
    const noOrigin = await app.inject({ method: 'DELETE', url: '/api/webhook/deliveries', headers: { host: '127.0.0.1:6500' } });
    expect(noOrigin.statusCode).toBe(403);
    const eventsBefore = allEvents().length;
    const response = await app.inject({ method: 'DELETE', url: '/api/webhook/deliveries', headers: ORIGIN });
    expect(response.statusCode).toBe(204);
    expect(response.body).toBe('');
    const after = WebhookDeliveryListSchema.parse((await getDeliveries()).body);
    expect(after).toEqual({ items: [], total: 0 });
    expect(allEvents().length).toBe(eventsBefore);
    // webhook config/secret still fine
    const config = await app.inject({ method: 'GET', url: '/api/webhook/config', headers: { host: '127.0.0.1:6500' } });
    expect(config.statusCode).toBe(200);
    expect(config.json().secretConfigured).toBe(true);
  });

  it('secret rotate/config routes do not record deliveries', async () => {
    await rotateSecret();
    const config = await app.inject({ method: 'GET', url: '/api/webhook/config', headers: { host: '127.0.0.1:6500' } });
    expect(config.statusCode).toBe(200);
    const list = WebhookDeliveryListSchema.parse((await getDeliveries()).body);
    expect(list.total).toBe(0);
  });
});
