import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { MonitoringService } from '../src/daemon';
import { createServer } from '../src/http/server';
import { temporaryDirectory } from './helpers';
import type { FetchLike } from '../src/cloud/cloudClient';
import { FileTokenStore } from '../src/secrets/fileTokenStore';

let home: string;
const json = (body: unknown, headers: Record<string, string> = {}, status = 200) =>
  status === 304 ? new Response(null, { status, headers }) : new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
// head varies per id: identical pushes share a dedup identity by design (§3.4).
const push = (id: string) => ({ id, type: 'PushEvent', created_at: '2026-01-01T00:00:00Z', actor: { login: 'octo' }, payload: { ref: 'refs/heads/main', before: 'a'.repeat(40), head: (40 - Number(id)).toString(16).padStart(2, '0').repeat(20) } });
function fakeTransport(payload: () => unknown, calls: string[] = []): FetchLike {
  return { fetch: (async (url: string | URL | Request) => { calls.push(String(url)); return json(payload()); }) as typeof fetch, now: () => Date.parse('2026-01-01T00:00:00.000Z') };
}
async function serviceWithCloudRepo(payload: () => unknown, calls: string[] = []): Promise<{ service: MonitoringService; repoId: string }> {
  const service = new MonitoringService(home); service.tokenStoreOverride = new FileTokenStore(home);
  service.transport = fakeTransport(payload, calls);
  service.cloudPollerOptions = { intervalMs: 60_000 };
  await service.credentials.create('github', 'gh-token');
  const { repository } = await service.registry.registerCloud({ type: 'github', remoteUrl: 'https://github.com/o/r', credentialId: 'x' });
  await service.startRepository(repository.id);
  return { service, repoId: repository.id };
}
beforeEach(async () => { home = await temporaryDirectory(); });
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

describe('daemon cloud integration', () => {
  it('starts a cloud poller (no local short-circuit) and updates lastSyncedAt on success', async () => {
    const calls: string[] = [];
    const { service, repoId } = await serviceWithCloudRepo(() => [push('1')], calls);
    expect(service.watcherState(repoId)).toBe('running');
    expect(service.registry.get(repoId)?.lastSyncedAt).not.toBeNull();
    expect(calls[0]).toContain('https://api.github.com/repos/o/r/events');
    await service.stop();
  });

  it('stops the poller through HTTP DELETE /api/credentials/:id', async () => {
    const { service, repoId } = await serviceWithCloudRepo(() => [push('1')]);
    const credential = (await service.credentials.list())[0];
    const app = await createServer({
      store: service.store, registry: service.registry, configFile: path.join(home, 'config.json'),
      tokenStore: new FileTokenStore(home),
      watcherState: id => service.watcherState(id),
      onRepositoryStart: id => service.startRepository(id),
      onRepositoryStop: id => service.stopRepository(id),
      // This mirrors exactly what runDaemon wires up; a missing callback here
      // would let the poller keep scheduling after the token is gone.
      onCredentialDeleted: platform => service.credentialDeleted(platform),
    });
    const before = await app.inject({ method: 'GET', url: '/api/status', headers: { host: '127.0.0.1:6500' } });
    expect(before.json().repos.find((r: { id: string }) => r.id === repoId).watcherState).toBe('running');
    const deleted = await app.inject({ method: 'DELETE', url: `/api/credentials/${credential.id}`, headers: { host: '127.0.0.1:6500', origin: 'http://127.0.0.1:6500' } });
    expect(deleted.statusCode).toBe(204);
    const after = await app.inject({ method: 'GET', url: '/api/status', headers: { host: '127.0.0.1:6500' } });
    expect(after.json().repos.find((r: { id: string }) => r.id === repoId).watcherState).toBe('error');
    await app.close();
    await service.stop();
  });

  it('stops the poller and reports error when the credential is deleted', async () => {
    const { service, repoId } = await serviceWithCloudRepo(() => [push('1')]);
    const credential = (await service.credentials.list())[0];
    await service.credentials.delete(credential.id);
    await service.credentialDeleted('github');
    expect(service.watcherState(repoId)).toBe('error');
    await service.stop();
  });

  it('resumes the checkpoint across a daemon restart without replay or loss', async () => {
    const calls: string[] = [];
    let payload: unknown[] = [push('1'), push('2')];
    const first = await serviceWithCloudRepo(() => payload, calls);
    expect(first.service.store.query({ repoId: first.repoId, page: 1, pageSize: 50 }).items).toHaveLength(0); // baseline only
    await first.service.stop();

    const restarted = new MonitoringService(home); restarted.tokenStoreOverride = new FileTokenStore(home);
    restarted.transport = fakeTransport(() => payload, calls);
    restarted.cloudPollerOptions = { intervalMs: 60_000 };
    await restarted.start();
    expect(restarted.store.query({ repoId: first.repoId, page: 1, pageSize: 50 }).items).toHaveLength(0); // no history replay
    payload = [push('4'), push('3'), push('2')]; // newest first, as upstream returns
    await restarted.stop();

    const third = new MonitoringService(home); third.tokenStoreOverride = new FileTokenStore(home);
    third.transport = fakeTransport(() => payload, calls);
    third.cloudPollerOptions = { intervalMs: 60_000 };
    const pollerCalls = calls.length;
    await third.start();
    expect(third.store.query({ repoId: first.repoId, page: 1, pageSize: 50 }).items).toHaveLength(2); // only new events
    expect(calls.slice(pollerCalls)).toHaveLength(1);
    await third.stop();
  });

  it('never exposes the token in events, state or config outside the 600 file', async () => {
    const { service, repoId } = await serviceWithCloudRepo(() => [push('1')]);
    const state = service.database.getState<Record<string, unknown>>(repoId);
    expect(JSON.stringify(state)).not.toContain('gh-token');
    expect(JSON.stringify(service.registry.list(true))).not.toContain('gh-token');
    const configFile = path.join(home, 'config.json');
    expect(fs.statSync(configFile).mode & 0o777).toBe(0o600);
    // Phase 9 §5.6: config.json is secret-free; the token lives in TokenStore.
    expect(fs.readFileSync(configFile, 'utf8')).not.toContain('gh-token');
    const credential = (await service.credentials.list())[0];
    expect(await service.tokens.get(`credential:${credential.id}`)).toBe('gh-token');
    await service.stop();
  });

  it('keeps watcherState running during a 429 backoff and error on 401', async () => {
    const service = new MonitoringService(home); service.tokenStoreOverride = new FileTokenStore(home);
    service.transport = { fetch: (async () => json([], { 'retry-after': '60' }, 429)) as typeof fetch, now: () => Date.parse('2026-01-01T00:00:00.000Z') };
    service.cloudPollerOptions = { intervalMs: 60_000 };
    await service.credentials.create('github', 'gh-token');
    const { repository } = await service.registry.registerCloud({ type: 'github', remoteUrl: 'https://github.com/o/r', credentialId: 'x' });
    await service.startRepository(repository.id).catch(() => undefined);
    expect(service.watcherState(repository.id)).toBe('running');
    await service.stop();

    const unauthorized = new MonitoringService(home); unauthorized.tokenStoreOverride = new FileTokenStore(home);
    unauthorized.transport = { fetch: (async () => json([], {}, 401)) as typeof fetch, now: () => Date.parse('2026-01-01T00:00:00.000Z') };
    unauthorized.cloudPollerOptions = { intervalMs: 60_000 };
    await unauthorized.startRepository(repository.id).catch(() => undefined);
    expect(unauthorized.watcherState(repository.id)).toBe('error');
    await unauthorized.stop();
  });

  it('does not start a poller when cloudPoll is disabled', async () => {
    const service = new MonitoringService(home); service.tokenStoreOverride = new FileTokenStore(home);
    service.transport = fakeTransport(() => []);
    await service.credentials.create('github', 'gh-token');
    const { repository } = await service.registry.registerCloud({ type: 'github', remoteUrl: 'https://github.com/o/r', credentialId: 'x' });
    const stored = service.registry.get(repository.id)!;
    stored.watchOptions.cloudPoll = false;
    service.database.saveRepo(stored);
    await service.startRepository(repository.id);
    expect(service.watcherState(repository.id)).toBe('stopped');
    await service.stop();
  });
});
