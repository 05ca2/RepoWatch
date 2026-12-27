import type { CloudEventInput, CloudPlatform } from './mapping';

function text(value: unknown, fallback = ''): string {
  return value === null || value === undefined ? fallback : String(value);
}
function numberOf(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}
function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/** GitHub webhook payload → CloudEventInput (§3.3 webhook column). */
export function normalizeGithubWebhook(eventType: string, payload: Record<string, unknown>): CloudEventInput | null {
  const platform: CloudPlatform = 'github';
  const repoFullName = text(record(payload.repository).full_name);
  if (!repoFullName) return null;
  if (eventType === 'push') {
    return {
      platform, repoFullName, kind: 'push',
      ref: text(payload.ref),
      beforeHash: text(payload.before),
      afterHash: text(payload.after),
      commitCount: Array.isArray(payload.commits) ? payload.commits.length : 0,
      pusher: text(record(payload.sender).login),
    };
  }
  if (eventType === 'pull_request') {
    const action = text(payload.action);
    const pull = record(payload.pull_request);
    if (action !== 'opened' && action !== 'closed') return null;
    return {
      platform, repoFullName, kind: 'pr', action: pull.merged === true ? 'merged' : action as 'opened' | 'closed',
      number: numberOf(pull.number),
      title: text(pull.title),
      author: text(record(pull.user).login),
      url: text(pull.html_url),
    };
  }
  if (eventType === 'issues') {
    const action = text(payload.action);
    const issue = record(payload.issue);
    if (action !== 'opened' && action !== 'closed') return null;
    return {
      platform, repoFullName, kind: 'issue', action: action as 'opened' | 'closed',
      number: numberOf(issue.number),
      title: text(issue.title),
      author: text(record(issue.user).login),
      url: text(issue.html_url),
    };
  }
  return null; // ping and everything else → 200, not stored
}

/** GitLab webhook payload → CloudEventInput (§3.3 webhook column). */
export function normalizeGitlabWebhook(eventType: string, payload: Record<string, unknown>): CloudEventInput | null {
  const platform: CloudPlatform = 'gitlab';
  const repoFullName = text(record(payload.project).path_with_namespace);
  if (!repoFullName) return null;
  const kind = eventType === 'push' ? 'push' : eventType === 'merge_request' ? 'pr' : eventType === 'issue' ? 'issue' : null;
  if (!kind) return null;
  if (kind === 'push') {
    return {
      platform, repoFullName, kind,
      ref: text(payload.ref),
      beforeHash: text(payload.before),
      afterHash: text(payload.after),
      commitCount: numberOf(payload.total_commits_count),
      pusher: text(payload.user_username),
    };
  }
  const attributes = record(payload.object_attributes);
  const action = text(attributes.action);
  const normalized = kind === 'pr'
    ? action === 'open' ? 'opened' : action === 'merge' ? 'merged' : action === 'close' ? 'closed' : null
    : action === 'open' ? 'opened' : action === 'close' ? 'closed' : null;
  if (!normalized) return null;
  return {
    platform, repoFullName, kind, action: normalized,
    number: numberOf(attributes.iid),
    title: text(attributes.title),
    // MR/Issue Hook payloads carry a top-level user object (no user_username:
    // that key only exists on Push/Tag hooks).
    author: text(record(payload.user).username),
    url: text(attributes.url),
  };
}
