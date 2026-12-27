import type { EventDetail } from '@repo-watch/shared';
import { deterministicEventId } from '../git/eventId';

export type CloudPlatform = 'github' | 'gitlab';

/**
 * Unified intermediate structure (Phase 7 §3.3): both the poller payloads and
 * the webhook payloads normalize into this shape; mapping.ts is the only
 * consumer that turns it into a stored Event + semantic dedup id.
 */
export interface CloudEventInput {
  platform: CloudPlatform;
  repoFullName: string;
  kind: 'push' | 'pr' | 'issue';
  action?: 'opened' | 'closed' | 'merged';
  number?: number;
  ref?: string;
  beforeHash?: string;
  afterHash?: string;
  commitCount?: number;
  pusher?: string;
  title?: string;
  author?: string;
  url?: string;
}

export interface MappedCloudEvent {
  id: string;
  event: { repoId: string; category: 'cloud'; source: CloudPlatform; timestamp: string; action: EventDetail['action']; detail: EventDetail };
}

/**
 * Semantic dedup identity (§3.4), source independent so poller and webhook
 * collapse onto one stored event:
 * - push: ref is included so a branch deletion (after = all zeros) cannot
 *   collide with another deletion on a different ref.
 * - pr/issue: normalized to opened|closed; `merged` maps to `closed` so a
 *   merged PR lands once regardless of which intake arrives first.
 */
export function cloudDedupIdentity(input: Pick<CloudEventInput, 'kind' | 'number' | 'ref' | 'action' | 'afterHash'>): string {
  if (input.kind === 'push') return `push:${input.ref ?? ''}:${input.afterHash ?? ''}`;
  const normalized = input.kind === 'pr' && input.action === 'merged' ? 'closed' : input.action ?? '';
  return `${input.kind}:${input.number ?? 0}:${normalized}`;
}

const ZERO_HASH = '0'.repeat(40);

/**
 * CloudEventInput → Event detail + semantic dedup id (§3.3/§3.4). Pure: the
 * caller owns persistence and is expected to fire-and-forget with .catch().
 */
export function mapCloudEvent(input: CloudEventInput, repoId: string, timestamp: string): MappedCloudEvent | null {
  let action: EventDetail['action'];
  let detail: EventDetail;
  if (input.kind === 'push') {
    action = 'cloud_push';
    detail = {
      action,
      ref: input.ref ?? '',
      beforeHash: input.beforeHash ?? ZERO_HASH,
      afterHash: input.afterHash ?? '',
      commitCount: input.commitCount ?? 0,
      pusher: input.pusher ?? '',
    };
  } else if (input.kind === 'pr') {
    // A merged PR is stored as pr_merge when the source knows (webhook), but
    // its identity is normalized to closed so the poller's pr_close cannot
    // duplicate it (§3.4).
    action = input.action === 'opened' ? 'pr_open' : input.action === 'merged' ? 'pr_merge' : 'pr_close';
    detail = { action, number: input.number ?? 0, title: input.title ?? '', author: input.author ?? '', url: input.url ?? '' };
  } else if (input.kind === 'issue') {
    action = input.action === 'opened' ? 'issue_open' : 'issue_close';
    detail = { action, number: input.number ?? 0, title: input.title ?? '', author: input.author ?? '', url: input.url ?? '' };
  } else {
    return null;
  }
  return {
    id: deterministicEventId('cloud', `${input.platform}:${repoId}:${cloudDedupIdentity(input)}`),
    event: { repoId, category: 'cloud', source: input.platform, timestamp, action, detail },
  };
}

/** Registry lookup: full_name/path_with_namespace ↔ cloudId, case-insensitive. */
export function findRepoByCloudName(repositories: { id: string; type: string; cloudId?: string; archived: boolean }[], platform: CloudPlatform, repoFullName: string): { id: string } | null {
  const needle = repoFullName.toLowerCase();
  const found = repositories.find(repo => repo.type === platform && !repo.archived && (repo.cloudId ?? '').toLowerCase() === needle);
  return found ? { id: found.id } : null;
}
