import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { CloudPoller, mapGithubEvent, mapGitlabEvent } from '../src/cloud/cloudPoller';
import { EventSchema } from '@repo-watch/shared';
import { AppDatabase } from '../src/store/db';
import { EventStore } from '../src/store/eventStore';
import { temporaryDirectory } from './helpers';
import type { FetchLike } from '../src/cloud/cloudClient';

let home: string, store: EventStore, db: AppDatabase;
const repoId = crypto.randomUUID();
const json = (body: unknown, headers: Record<string, string> = {}, status = 200) =>
  status === 304 ? new Response(null, { status, headers }) : new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
function transport(handler: (url: string, init?: RequestInit) => Response, clock = () => Date.parse('2026-01-01T00:00:00.000Z')): FetchLike {
  return { fetch: (async (url: string | URL | Request, init?: RequestInit) => handler(String(url), init)) as typeof fetch, now: clock };
}
function headerOf(init: RequestInit | undefined, name: string): string | undefined {
  const headers = init?.headers as Record<string, string> | undefined;
  if (!headers) return undefined;
  const key = Object.keys(headers).find(candidate => candidate.toLowerCase() === name);
  return key ? headers[key] : undefined;
}
// Events API PushEvent carries `head` (never `after`) and no commit data:
// commitCount is unknown → 0 (§3.3). head is derived from id so distinct
// events have distinct dedup identities.
const hash = (seed: string) => { let h = ''; for (let i = 0; i < 40; i++) h += ((seed.charCodeAt(i % seed.length) + i) % 16).toString(16); return h; };
const githubPush = (id: string) => ({ id, type: 'PushEvent', created_at: '2026-01-01T00:00:00Z', actor: { login: 'octo' }, payload: { ref: 'refs/heads/main', before: 'a'.repeat(40), head: hash(id) } });
const events = () => store.query({ repoId, page: 1, pageSize: 200 }).items;

beforeEach(async () => {
  home = await temporaryDirectory();
  db = new AppDatabase(path.join(home, 'events.db'));
  store = new EventStore(db, path.join(home, 'events.jsonl'));
});
afterEach(() => { store.close(); fs.rmSync(home, { recursive: true, force: true }); });

describe('cloud event mapping', () => {
  it('maps GitHub push/PR/issue payloads with deterministic ids', () => {
    const push = mapGithubEvent({ id: '10', raw: githubPush('10') }, repoId)!;
    expect(push.event).toMatchObject({ category: 'cloud', action: 'cloud_push', source: 'github', timestamp: '2026-01-01T00:00:00Z', detail: { action: 'cloud_push', ref: 'refs/heads/main', afterHash: hash('10'), commitCount: 0, pusher: 'octo' } });
    expect(mapGithubEvent({ id: '10', raw: githubPush('10') }, repoId)!.event.detail).toMatchObject({ commitCount: 0 }); // unknown, never fabricated
    // Idealized PR payload (when html_url/user happen to exist):
    const pr = (action: string, merged?: boolean) => mapGithubEvent({ id: '11', raw: { id: '11', type: 'PullRequestEvent', created_at: '2026-01-01T00:00:00Z', payload: { action, pull_request: { number: 7, title: 't', merged, user: { login: 'u' }, html_url: 'https://github.com/o/r/pull/7' } } } }, repoId)!;
    expect(pr('opened').event.action).toBe('pr_open');
    // Polling cannot know merged → closed is pr_close (conservative, §3.3);
    // the dedup identity still collapses with the webhook's pr_merge.
    expect(pr('closed', true).event.action).toBe('pr_close');
    expect(pr('closed', false).event.action).toBe('pr_close');
    expect(mapGithubEvent({ id: '12', raw: { id: '12', type: 'PullRequestEvent', payload: { action: 'synchronize', pull_request: {} } } }, repoId)).toBeNull();
    const issue = (action: string) => mapGithubEvent({ id: '13', raw: { id: '13', type: 'IssuesEvent', created_at: '2026-01-01T00:00:00Z', payload: { action, issue: { number: 2, title: 'i', user: { login: 'v' }, html_url: 'https://github.com/o/r/issues/2' } } } }, repoId)!;
    expect(issue('opened').event.action).toBe('issue_open');
    expect(issue('closed').event.action).toBe('issue_close');
    expect(mapGithubEvent({ id: '14', raw: { id: '14', type: 'IssuesEvent', payload: { action: 'labeled' } } }, repoId)).toBeNull();
    expect(mapGithubEvent({ id: '15', raw: { id: '15', type: 'WatchEvent', payload: {} } }, repoId)).toBeNull();
    expect(push.id).toBe(mapGithubEvent({ id: '10', raw: githubPush('10') }, repoId)!.id);
  });

  it('degrades a real-shaped PullRequestEvent (trimmed: {url,id,number,head,base}) without fabricating data', () => {
    // Real Events API payloads carry only {url,id,number,head,base} on
    // pull_request and a top-level repo object — no title/user/html_url.
    const raw = {
      id: '21', type: 'PullRequestEvent', created_at: '2026-01-01T00:00:00Z',
      actor: { login: 'octocat' },
      repo: { id: 23096959, name: 'golang/go', url: 'https://api.github.com/repos/golang/go' },
      payload: {
        action: 'opened',
        pull_request: { url: 'https://api.github.com/repos/golang/go/pulls/7', id: 1, number: 7, head: {}, base: {} },
      },
    };
    const mapped = mapGithubEvent({ id: '21', raw }, repoId)!;
    expect(mapped.event.action).toBe('pr_open');
    expect(mapped.event.detail).toMatchObject({ action: 'pr_open', number: 7, title: '', author: 'octocat', url: 'https://github.com/golang/go/pull/7' });
    // The degraded detail must still satisfy the shared Event schema.
    expect(() => EventSchema.parse({ ...mapped.event, id: mapped.id, seq: 1 })).not.toThrow();
  });

  it('uses the §3.4 semantic identity: source-independent dedup ids', () => {
    // The id depends on the semantic identity, not the upstream event id:
    // the same push seen twice (webhook first, poller later) dedups to one.
    const pollerClose = mapGithubEvent({ id: '20', raw: { id: '20', type: 'PullRequestEvent', created_at: '2026-01-01T00:00:00Z', payload: { action: 'closed', pull_request: { number: 7, user: { login: 'u' } } } } }, repoId)!;
    expect(pollerClose.event.action).toBe('pr_close');
    expect(mapGithubEvent({ id: '10', raw: githubPush('10') }, repoId)!.id).toBe(mapGithubEvent({ id: '999', raw: githubPush('10') }, repoId)!.id);
  });

  it('maps GitLab events by target_type + action_name with constructed urls', () => {
    const base = { id: 5, created_at: '2026-01-02T00:00:00Z', author_username: 'dev', target_title: 'title', target_iid: 42 };
    const mr = (action_name: string) => mapGitlabEvent({ id: '5', raw: { ...base, target_type: 'MergeRequest', action_name } }, repoId, 'https://gitlab.com/g/r');
    expect(mr('opened')!.event).toMatchObject({ action: 'pr_open', detail: { number: 42, title: 'title', author: 'dev', url: 'https://gitlab.com/g/r/-/merge_requests/42' } });
    expect(mr('merged')!.event.action).toBe('pr_merge');
    expect(mr('closed')!.event.action).toBe('pr_close');
    expect(mr('commented on')).toBeNull();
    expect(mr('approved')).toBeNull();
    const issue = (action_name: string) => mapGitlabEvent({ id: '6', raw: { ...base, id: 6, target_type: 'Issue', action_name } }, repoId, 'https://gitlab.com/g/r');
    expect(issue('opened')!.event.detail).toMatchObject({ url: 'https://gitlab.com/g/r/-/issues/42' });
    expect(issue('closed')!.event.action).toBe('issue_close');
    expect(issue('created')).toBeNull();
    const push = mapGitlabEvent({ id: '7', raw: { id: 7, created_at: '2026-01-02T00:00:00Z', author_username: 'dev', target_type: null, action_name: 'pushed', push_data: { ref: 'refs/heads/main', commit_from: 'a', commit_to: 'b', commit_count: 4 } } }, repoId, 'https://gitlab.com/g/r')!;
    expect(push.event.detail).toEqual({ action: 'cloud_push', ref: 'refs/heads/main', beforeHash: 'a', afterHash: 'b', commitCount: 4, pusher: 'dev' });
    const bulk = mapGitlabEvent({ id: '8', raw: { id: 8, created_at: '2026-01-02T00:00:00Z', author_username: 'dev', target_type: null, action_name: 'pushed', push_data: { ref: null, commit_from: null, commit_to: null, commit_count: null } } }, repoId, 'https://gitlab.com/g/r')!;
    expect(bulk.event.detail).toEqual({ action: 'cloud_push', ref: '', beforeHash: '', afterHash: '', commitCount: 0, pusher: 'dev' });
  });
});

describe('cloud poller', () => {
  const repository = { id: repoId, type: 'github' as const, remoteUrl: 'https://github.com/o/r', cloudId: 'o/r' };
  const poller = (t: FetchLike, token: () => Promise<string | null> = async () => 'gh-token') => new CloudPoller(repository, token, store, db, t, { intervalMs: 60_000 });

  it('establishes a baseline, then stores only newer events once', async () => {
    let payload = [githubPush('9'), githubPush('8')];
    const p = poller(transport(() => json(payload, { etag: '"v1"' })));
    await p.poll();
    expect(events()).toHaveLength(0); // baseline: history is never replayed
    expect(p.state().lastEventId).toBe('9');
    payload = [githubPush('11'), githubPush('10'), githubPush('9')];
    await p.poll();
    expect(events().map(e => e.detail.action === 'cloud_push' && (e.detail as { afterHash: string }).afterHash)).toHaveLength(2);
    expect(p.state().lastEventId).toBe('11');
    await p.poll(); // same upstream ids again: no duplicates
    expect(events()).toHaveLength(2);
    await p.stop();
  });

  it('sends If-None-Match with the stored etag and treats 304 as no change', async () => {
    let status = 200;
    const seen: (string | undefined)[] = [];
    const auth: (string | undefined)[] = [];
    const p = poller(transport((_url, init) => {
      seen.push(headerOf(init, 'if-none-match'));
      auth.push(headerOf(init, 'authorization'));
      return json([githubPush('5')], { etag: '"v1"', 'x-ratelimit-remaining': '5000' }, status);
    }));
    await p.poll();
    expect(seen[0]).toBeUndefined(); // baseline poll has no stored etag yet
    expect(auth[0]).toBe('Bearer gh-token');
    status = 304;
    await p.poll();
    expect(seen[1]).toBe('"v1"'); // the stored etag must reach the request
    expect(events()).toHaveLength(0);
    expect(p.state().lastEventId).toBe('5');
    expect(p.state().etag).toBe('"v1"');
    expect(p.state().backoffAttempt).toBe(0); // 304 must not advance the backoff
    await p.stop();
  });

  it('keeps a low-remaining 304 response from starting a backoff', async () => {
    let status = 200;
    const p = poller(transport(() => json([githubPush('5')], { etag: '"v1"' }, status)));
    await p.poll();
    status = 304;
    const low = poller(transport(() => json(null, { etag: '"v1"', 'x-ratelimit-remaining': '1' }, 304)));
    db.saveState(repoId, p.state()); // same repository checkpoint as the first poll
    await low.poll();
    expect(low.state().backoffAttempt).toBe(0);
    expect(low.state().backoffUntil).toBeNull();
    expect(low.state().lastPollAt).not.toBeNull();
    await p.stop(); await low.stop();
  });

  it('compares ids numerically, not lexicographically', async () => {
    const p = poller(transport(url => url.includes('events') ? json([githubPush('10'), githubPush('9')]) : json([])));
    await p.poll(); // baseline at 10
    const second = poller(transport(() => json([githubPush('11'), githubPush('10'), githubPush('9')])));
    await second.poll();
    expect(events()).toHaveLength(1);
    expect(second.state().lastEventId).toBe('11');
    await p.stop(); await second.stop();
  });

  it('backs off exponentially on low remaining, honours Retry-After and resets on success', async () => {
    let clock = Date.parse('2026-01-01T00:00:00.000Z');
    const remaining = { value: '5' };
    const p = poller(transport(() => json([], { 'x-ratelimit-remaining': remaining.value }), () => clock));
    await p.poll();
    expect(p.state().backoffUntil).toBe(new Date(clock + 60_000).toISOString());
    expect(p.state().backoffAttempt).toBe(1);
    clock += 60_000;
    await p.poll();
    expect(p.state().backoffUntil).toBe(new Date(clock + 120_000).toISOString());
    expect(p.state().backoffAttempt).toBe(2);
    remaining.value = '100';
    clock += 120_000;
    await p.poll();
    expect(p.state().backoffUntil).toBeNull();
    expect(p.state().backoffAttempt).toBe(0);
    await p.stop();
  });

  it('caps the backoff at 30 minutes and prefers Retry-After', async () => {
    const clock = Date.parse('2026-01-01T00:00:00.000Z');
    const p = poller(transport(() => json([], { 'x-ratelimit-remaining': '0' }), () => clock));
    for (let i = 0; i < 10; i++) await p.poll();
    expect(Date.parse(p.state().backoffUntil!) - clock).toBe(30 * 60_000);
    await p.stop();

    const retry = poller(transport(() => json([], { 'retry-after': '90' }, 429), () => clock));
    await expect(retry.poll()).rejects.toThrow('cloud upstream responded 429');
    expect(Date.parse(retry.state().backoffUntil!) - clock).toBe(90_000);
    await retry.stop();
  });

  it('reports credential loss as a 401 error state', async () => {
    const p = poller(transport(() => json([])), async () => null);
    await p.poll();
    expect(p.errored).toBe(true);
    await p.stop();
  });
});
