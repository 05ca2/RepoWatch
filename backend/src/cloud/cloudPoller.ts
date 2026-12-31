import { deterministicEventId } from '../git/eventId';
import { listGithubEvents, type UpstreamEvent } from './github';
import { listGitlabEvents } from './gitlab';
import { CloudHttpError, readRateLimit, type FetchLike } from './cloudClient';
import { cloudDedupIdentity } from './mapping';
import type { EventStore } from '../store/eventStore';
import type { EventDetail, NewEvent } from '@repo-watch/shared';
import type { AppDatabase } from '../store/db';

export interface CloudState { lastEventId: string | null; etag: string | null; lastPollAt: string | null; backoffUntil: string | null; backoffAttempt: number; }
export interface CloudPollerOptions {
  intervalMs?: number;
  /** Phase 16 §3.5: dynamic interval (daemon passes the settings-backed getter). */
  getIntervalMs?: () => number;
  backoff?: { baseMs: number; maxMs: number; lowRemaining: number };
  /** Observability hook: daemon maps this to lastSyncedAt and watcherState. */
  onResult?: (result: { ok: boolean; status: number | null }) => void;
}

const ZERO_HASH = '0'.repeat(40);
export type CloudAction = 'cloud_push' | 'pr_open' | 'pr_merge' | 'pr_close' | 'issue_open' | 'issue_close';
export interface MappedCloudEvent { id: string; event: NewEvent & { action: CloudAction; category: 'cloud'; source: 'github' | 'gitlab' }; }
const DEFAULT_BACKOFF = { baseMs: 60_000, maxMs: 30 * 60_000, lowRemaining: 10 };

function text(value: unknown, fallback = ''): string { return value === null || value === undefined ? fallback : String(value); }
function numberOf(value: unknown): number { const n = Number(value); return Number.isFinite(n) ? n : 0; }

export function mapGithubEvent(event: UpstreamEvent, repoId: string): MappedCloudEvent | null {
  const raw = event.raw;
  const payload = (raw.payload ?? {}) as Record<string, unknown>;
  const actor = (raw.actor ?? {}) as Record<string, unknown>;
  const timestamp = text(raw.created_at, new Date(0).toISOString());
  const base = { repoId, category: 'cloud' as const, source: 'github' as const, timestamp };
  const type = text(raw.type);
  let action: CloudAction | null = null;
  let detail: Record<string, unknown> | null = null;
  if (type === 'PushEvent') {
    action = 'cloud_push';
    // Events API exposes neither size nor the commit list reliably (§3.3):
    // commitCount stays 0 (unknown, never fabricated); payload.head is the
    // real afterHash field here — payload.after does not exist on this shape.
    detail = { action, ref: text(payload.ref), beforeHash: text(payload.before, ZERO_HASH), afterHash: text(payload.head), commitCount: 0, pusher: text(actor.login) };
  } else if (type === 'PullRequestEvent' && (payload.action === 'opened' || payload.action === 'closed')) {
    const pull = (payload.pull_request ?? {}) as Record<string, unknown>;
    action = payload.action === 'opened' ? 'pr_open' : 'pr_close';
    // Polling knows nothing about merged → closed is always pr_close (§3.3);
    // the dedup identity below collapses with the webhook's pr_merge anyway.
    // Real Events API payloads carry no title/user/html_url on pull_request:
    // degrade per §3.3 (title='', author=actor.login, constructed url).
    const number = numberOf(pull.number);
    detail = { action, number, title: text(pull.title), author: text(actor.login), url: text(pull.html_url) || `https://github.com/${eventRepoName(event)}/pull/${number}` };
  } else if (type === 'IssuesEvent' && (payload.action === 'opened' || payload.action === 'closed')) {
    const issue = (payload.issue ?? {}) as Record<string, unknown>;
    const user = (issue.user ?? {}) as Record<string, unknown>;
    action = payload.action === 'opened' ? 'issue_open' : 'issue_close';
    detail = { action, number: numberOf(issue.number), title: text(issue.title), author: text(user.login), url: text(issue.html_url) };
  }
  if (!action || !detail) return null;
  return { id: dedupId(event, repoId, action), event: { ...base, action, detail: detail as EventDetail } };
}

/** Events API events carry a top-level repo object; its `name` is "owner/repo". */
function eventRepoName(event: UpstreamEvent): string {
  const repo = event.raw.repo;
  if (typeof repo === 'object' && repo !== null && !Array.isArray(repo)) {
    return text((repo as Record<string, unknown>).name);
  }
  return text(repo);
}

/** §3.4 semantic identity: source-independent so poller and webhook dedup. */
function dedupId(event: UpstreamEvent, repoId: string, action: CloudAction): string {
  const payload = (event.raw.payload ?? {}) as Record<string, unknown>;
  const pull = (payload.pull_request ?? {}) as Record<string, unknown>;
  const issue = (payload.issue ?? {}) as Record<string, unknown>;
  const identity = action === 'cloud_push'
    ? cloudDedupIdentity({ kind: 'push', ref: text(payload.ref), afterHash: text(payload.head) })
    : action === 'pr_open'
      ? cloudDedupIdentity({ kind: 'pr', number: numberOf(pull.number), action: 'opened' })
      : action === 'pr_close' || action === 'pr_merge'
        ? cloudDedupIdentity({ kind: 'pr', number: numberOf(pull.number), action: 'closed' })
        : cloudDedupIdentity({ kind: 'issue', number: numberOf(issue.number), action: action === 'issue_open' ? 'opened' : 'closed' });
  return deterministicEventId('cloud', `github:${repoId}:${identity}`);
}

export function mapGitlabEvent(event: UpstreamEvent, repoId: string, remoteUrl: string): MappedCloudEvent | null {
  const raw = event.raw;
  const timestamp = text(raw.created_at, new Date(0).toISOString());
  const base = { repoId, category: 'cloud' as const, source: 'gitlab' as const, timestamp };
  const targetType = raw.target_type === null || raw.target_type === undefined ? null : String(raw.target_type);
  const actionName = text(raw.action_name);
  let action: CloudAction | null = null;
  let detail: Record<string, unknown> | null = null;
  let identity: string | null = null;
  if (actionName === 'pushed' && targetType === null) {
    const push = (raw.push_data ?? {}) as Record<string, unknown>;
    action = 'cloud_push';
    const ref = push.ref === null || push.ref === undefined ? '' : String(push.ref);
    const afterHash = push.commit_to === null || push.commit_to === undefined ? '' : String(push.commit_to);
    detail = { action, ref, beforeHash: push.commit_from === null || push.commit_from === undefined ? '' : String(push.commit_from), afterHash, commitCount: push.commit_count === null || push.commit_count === undefined ? 0 : numberOf(push.commit_count), pusher: text(raw.author_username) };
    identity = cloudDedupIdentity({ kind: 'push', ref, afterHash });
  } else if (targetType === 'MergeRequest' && ['opened', 'closed', 'merged'].includes(actionName)) {
    const iid = numberOf(raw.target_iid);
    action = actionName === 'opened' ? 'pr_open' : actionName === 'merged' ? 'pr_merge' : 'pr_close';
    detail = { action, number: iid, title: text(raw.target_title), author: text(raw.author_username), url: `${remoteUrl}/-/merge_requests/${iid}` };
    // §3.4: merged and closed share one identity so the webhook's pr_merge
    // and the poller's pr_close/pr_merge collapse onto a single event.
    identity = cloudDedupIdentity({ kind: 'pr', number: iid, action: actionName === 'opened' ? 'opened' : 'closed' });
  } else if (targetType === 'Issue' && ['opened', 'closed'].includes(actionName)) {
    const iid = numberOf(raw.target_iid);
    action = actionName === 'opened' ? 'issue_open' : 'issue_close';
    detail = { action, number: iid, title: text(raw.target_title), author: text(raw.author_username), url: `${remoteUrl}/-/issues/${iid}` };
    identity = cloudDedupIdentity({ kind: 'issue', number: iid, action: actionName as 'opened' | 'closed' });
  }
  if (!action || !detail || !identity) return null;
  return { id: deterministicEventId('cloud', `gitlab:${repoId}:${identity}`), event: { ...base, action, detail: detail as EventDetail } };
}

export class CloudPoller {
  private timer?: NodeJS.Timeout;
  private running = false;
  private stopped = false;
  private lastError: { status: number } | null = null;
  private readonly intervalMs: number;
  private readonly getIntervalMs?: () => number;
  private readonly backoff = DEFAULT_BACKOFF;
  private readonly onResult?: (result: { ok: boolean; status: number | null }) => void;
  constructor(private readonly repository: { id: string; type: 'github' | 'gitlab'; remoteUrl?: string; cloudId?: string }, private readonly token: () => Promise<string | null>, private readonly store: EventStore, private readonly database: AppDatabase, private readonly transport: FetchLike, options: CloudPollerOptions = {}) {
    this.intervalMs = options.intervalMs ?? 180_000; // Phase 16: default 3 minutes
    this.getIntervalMs = options.getIntervalMs;
    this.backoff = { ...DEFAULT_BACKOFF, ...options.backoff };
    this.onResult = options.onResult;
  }

  get errored(): boolean { return this.lastError?.status === 401; }
  state(): CloudState { return this.database.getState<CloudState>(this.repository.id) ?? { lastEventId: null, etag: null, lastPollAt: null, backoffUntil: null, backoffAttempt: 0 }; }
  private save(state: CloudState): void { this.database.saveState(this.repository.id, state); }

  async start(): Promise<void> {
    this.stopped = false;
    try { await this.poll(); }
    catch (error) {
      // An upstream rate limit or auth failure is a state, not a startup abort:
      // the poller stays scheduled so the next tick can recover.
      if (!(error instanceof CloudHttpError)) throw error;
    }
    this.schedule();
  }

  private schedule(): void {
    if (this.stopped) return;
    const state = this.state();
    const until = state.backoffUntil ? Date.parse(state.backoffUntil) : 0;
    const delay = Math.max(this.getIntervalMs?.() ?? this.intervalMs, until - this.transport.now());
    this.timer = setTimeout(() => { void this.poll().then(() => this.schedule(), () => this.schedule()); }, delay);
    this.timer.unref?.();
  }

  async poll(): Promise<void> {
    if (this.running || this.stopped) return;
    this.running = true;
    try {
      // Phase 9 §3.3: the provider may be async (keychain read).
      const token = await this.token();
      if (!token) { this.lastError = { status: 401 }; this.onResult?.({ ok: false, status: 401 }); return; }
      const state = this.state();
      const baseline = state.lastPollAt === null;
      const cloudId = this.repository.cloudId;
      if (!cloudId) return;
      const isGithub = this.repository.type === 'github';
      const result: { events: UpstreamEvent[]; rateLimit: ReturnType<typeof readRateLimit>; etag?: string | null; notModified?: boolean } = isGithub
        ? await listGithubEvents(this.transport, token, cloudId, state.lastEventId, state.etag)
        : await listGitlabEvents(this.transport, token, cloudId, state.lastEventId);
      this.lastError = null;
      const events = result.events;
      // Newest id is the numeric maximum, never the positional last element.
      const newest = events.reduce<string | null>((max, event) => max === null || BigInt(event.id) > BigInt(max) ? event.id : max, state.lastEventId);
      const next: CloudState = { ...state, lastEventId: newest, etag: result.etag ?? null, lastPollAt: new Date(this.transport.now()).toISOString() };
      // Baseline: the first poll records the checkpoint and replays no history.
      if (!baseline && !result.notModified) {
        for (const upstream of events) {
          const mapped = isGithub ? mapGithubEvent(upstream, this.repository.id) : mapGitlabEvent(upstream, this.repository.id, this.repository.remoteUrl ?? '');
          if (mapped) await this.store.append({ ...mapped.event, id: mapped.id });
        }
      }
      // 304 does not change the backoff state (spec 3.3a); it still records lastPollAt.
      if (!result.notModified) this.applyBackoff(next, result.rateLimit);
      this.save(next);
      this.onResult?.({ ok: true, status: null });
    } catch (error) {
      if (error instanceof CloudHttpError) {
        this.lastError = { status: error.status };
        this.onResult?.({ ok: false, status: error.status });
        const state = this.state();
        if (error.status === 429 || (error.status === 403 && (readRateLimit(error.headers).remaining === 0 || error.headers.get('retry-after') !== null))) {
          const attempt = state.backoffAttempt + 1;
          this.save({ ...state, backoffAttempt: attempt, backoffUntil: new Date(this.transport.now() + this.delayFor(attempt, readRateLimit(error.headers))).toISOString() });
        }
      }
      throw error;
    } finally { this.running = false; }
  }

  private delayFor(attempt: number, rate: ReturnType<typeof readRateLimit>): number {
    const exponential = Math.min(this.backoff.maxMs, this.backoff.baseMs * 2 ** (attempt - 1));
    if (rate.retryAfterMs !== null) return rate.retryAfterMs;
    if (rate.resetAt !== null) {
      const resetDelay = Date.parse(rate.resetAt) - this.transport.now();
      if (Number.isFinite(resetDelay) && resetDelay > 0) return Math.min(this.backoff.maxMs, resetDelay);
    }
    return exponential;
  }

  private applyBackoff(state: CloudState, rateLimit: ReturnType<typeof readRateLimit>): void {
    if (rateLimit.remaining !== null && rateLimit.remaining < this.backoff.lowRemaining) {
      const attempt = state.backoffAttempt + 1;
      state.backoffAttempt = attempt;
      state.backoffUntil = new Date(this.transport.now() + this.delayFor(attempt, rateLimit)).toISOString();
      return;
    }
    // Any successful poll clears the backoff entirely.
    state.backoffAttempt = 0;
    state.backoffUntil = null;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    while (this.running) await new Promise(resolve => setTimeout(resolve, 10));
  }

  /** Phase 16 §3.5: re-arm the timer with the current interval (no immediate poll). */
  reschedule(): void {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.schedule();
  }
}
