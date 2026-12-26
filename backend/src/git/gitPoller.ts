import { deterministicEventId } from './eventId';
import { git, hasHead, head } from './exec';
import type { EventStore } from '../store/eventStore';
import type { AppDatabase } from '../store/db';

export interface ReflogCheckpoint { toHash: string; timestamp: number; }
export interface GitState {
  initialized: boolean;
  headCommit: string | null;
  branches: string[];
  tags: string[];
  remoteReflog: Record<string, ReflogCheckpoint>;
  remoteRefs: Record<string, string>;
}
interface ReflogEntry { toHash: string; subject: string; timestamp: number; selector: string; }

const ZERO_HASH = '0000000000000000000000000000000000000000';

async function refs(repo: string, kind: 'heads' | 'tags'): Promise<string[]> {
  const result = await git(repo, ['for-each-ref', '--format=%(refname:short)', `refs/${kind}`]);
  return result.stdout.split('\n').map(line => line.trim()).filter(Boolean).sort();
}

async function currentBranch(repo: string): Promise<string> {
  const result = await git(repo, ['symbolic-ref', '--short', 'HEAD'], { allowFailure: true });
  return result.code === 0 ? result.stdout.trim() : 'HEAD';
}

async function remoteRefSnapshot(repo: string): Promise<Record<string, string>> {
  const result = await git(repo, ['for-each-ref', '--format=%(refname)%x1f%(objectname)', 'refs/remotes']);
  return Object.fromEntries(result.stdout.split('\n').filter(line => line && !line.endsWith('/HEAD')).map(line => line.split('\x1f') as [string, string]));
}

async function remoteRefs(repo: string): Promise<string[]> {
  const result = await git(repo, ['for-each-ref', '--format=%(refname)', 'refs/remotes']);
  return result.stdout.split('\n').map(line => line.trim()).filter(line => line && !line.endsWith('/HEAD'));
}

async function reflog(repo: string, ref: string): Promise<ReflogEntry[]> {
  const result = await git(repo, ['reflog', 'show', '--format=%H%x1f%gD%x1f%gs%x1f%ct', ref], { allowFailure: true });
  if (result.code !== 0) return [];
  return result.stdout.split('\n').filter(Boolean).map(line => {
    const [toHash, selector, subject, timestamp] = line.split('\x1f');
    return { toHash, selector, subject, timestamp: Number(timestamp) || 0 };
  });
}

async function oldReflogHash(repo: string, entry: ReflogEntry): Promise<string> {
  const match = /@\{(\d+)\}$/.exec(entry.selector);
  if (!match) return ZERO_HASH;
  const next = `${entry.selector.slice(0, match.index)}@{${Number(match[1]) + 1}}`;
  const result = await git(repo, ['rev-parse', '--verify', next], { allowFailure: true });
  return result.code === 0 && /^[0-9a-f]{40}$/.test(result.stdout.trim()) ? result.stdout.trim() : ZERO_HASH;
}

async function newEntries(repo: string, ref: string, checkpoint: ReflogCheckpoint | undefined): Promise<ReflogEntry[]> {
  const entries = await reflog(repo, ref);
  if (!checkpoint) return [];
  const index = entries.findIndex(entry => entry.toHash === checkpoint.toHash && entry.timestamp === checkpoint.timestamp);
  if (index >= 0) return entries.slice(0, index).reverse();
  return entries.filter(entry => entry.timestamp > checkpoint.timestamp).reverse();
}

async function commitStats(repo: string, hash: string): Promise<{ filesChanged: number; insertions: number; deletions: number }> {
  const result = await git(repo, ['show', '--numstat', '--format=', '--no-renames', hash]);
  let filesChanged = 0, insertions = 0, deletions = 0;
  for (const line of result.stdout.split('\n')) {
    const match = /^(\d+|-)\t(\d+|-)\t/.exec(line);
    if (!match) continue;
    filesChanged++;
    if (match[1] !== '-') insertions += Number(match[1]);
    if (match[2] !== '-') deletions += Number(match[2]);
  }
  return { filesChanged, insertions, deletions };
}

export class GitPoller {
  private timer?: NodeJS.Timeout;
  private running = false;
  private stopped = false;
  constructor(private readonly repoId: string, private readonly repoPath: string, private readonly store: EventStore, private readonly database: AppDatabase, private readonly intervalMs = 30_000) {}

  async initialize(): Promise<GitState> {
    const saved = this.database.getState<GitState>(this.repoId);
    if (saved?.initialized) return { ...saved, remoteRefs: saved.remoteRefs ?? {} };
    const state: GitState = {
      initialized: true,
      headCommit: await head(this.repoPath),
      branches: await refs(this.repoPath, 'heads'),
      tags: await refs(this.repoPath, 'tags'),
      remoteReflog: {},
      remoteRefs: await remoteRefSnapshot(this.repoPath),
    };
    for (const ref of await remoteRefs(this.repoPath)) {
      const entries = await reflog(this.repoPath, ref);
      if (entries[0]) state.remoteReflog[ref] = { toHash: entries[0].toHash, timestamp: entries[0].timestamp };
    }
    this.database.saveState(this.repoId, state);
    return state;
  }

  async start(): Promise<void> {
    await this.initialize();
    this.stopped = false;
    await this.poll();
    this.timer = setInterval(() => { void this.poll(); }, this.intervalMs);
  }

  async poll(): Promise<void> {
    if (this.running || this.stopped) return;
    this.running = true;
    try {
      const state = await this.initialize();
      if (!(await hasHead(this.repoPath))) return;
      const nextHead = await head(this.repoPath);
      const branch = await currentBranch(this.repoPath);
      if (nextHead && nextHead !== state.headCommit) {
        const range = state.headCommit ? `${state.headCommit}..${nextHead}` : nextHead;
        const result = await git(this.repoPath, ['log', '--reverse', '--format=%H%x1f%an%x1f%s', range]);
        for (const line of result.stdout.split('\n').filter(Boolean)) {
          const [commitHash, author, message] = line.split('\x1f');
          if (!/^[0-9a-f]{40}$/.test(commitHash)) continue;
          const stats = await commitStats(this.repoPath, commitHash);
          await this.store.append({ id: deterministicEventId('commit', `${this.repoId}:${commitHash}`), repoId: this.repoId, category: 'git', action: 'commit', source: 'local-git', detail: { action: 'commit', commitHash, message, author, branch, ...stats } });
        }
        state.headCommit = nextHead;
        this.database.saveState(this.repoId, state);
      }

      for (const kind of ['branch', 'tag'] as const) {
        const key = kind === 'branch' ? 'branches' : 'tags';
        const before = new Set(state[key]);
        const after = await refs(this.repoPath, kind === 'branch' ? 'heads' : 'tags');
        for (const refName of after) if (!before.has(refName)) await this.store.append({ id: deterministicEventId(kind, `${this.repoId}:${refName}:create`), repoId: this.repoId, category: 'git', action: kind, source: 'local-git', detail: { action: kind, refName, op: 'create' } });
        for (const refName of before) if (!after.includes(refName)) await this.store.append({ id: deterministicEventId(kind, `${this.repoId}:${refName}:delete`), repoId: this.repoId, category: 'git', action: kind, source: 'local-git', detail: { action: kind, refName, op: 'delete' } });
        state[key] = after;
        this.database.saveState(this.repoId, state);
      }

      for (const ref of await remoteRefs(this.repoPath)) {
        const remoteBranch = ref.replace(/^refs\/remotes\/[^/]+\//, '');
        const checkpoint = state.remoteReflog[ref];
        const allEntries = await reflog(this.repoPath, ref);
        const knownRef = Boolean(state.remoteRefs[ref]);
        const entries = checkpoint ? await newEntries(this.repoPath, ref, checkpoint)
          : knownRef ? [] : allEntries.filter(entry => /^update by push\b/.test(entry.subject)).reverse();
        if (!checkpoint) {
          // A newly discovered remote ref must establish its checkpoint; otherwise
          // all of its history would be replayed on the next poll.
          if (allEntries[0]) state.remoteReflog[ref] = { toHash: allEntries[0].toHash, timestamp: allEntries[0].timestamp };
        }
        for (const entry of entries) {
          const fromHash = await oldReflogHash(this.repoPath, entry);
          const subject = entry.subject;
          if (/^update by push\b/.test(subject)) {
            // Align against the pushed branch, not whichever branch is checked out.
            const localBranch = `refs/heads/${remoteBranch}`;
            const exists = await git(this.repoPath, ['show-ref', '--verify', '--hash', localBranch], { allowFailure: true });
            if (exists.code !== 0) continue;
            const aligned = await git(this.repoPath, ['merge-base', '--is-ancestor', entry.toHash, localBranch], { allowFailure: true });
            if (aligned.code !== 0) continue;
            const count = await git(this.repoPath, fromHash === ZERO_HASH
              ? ['rev-list', '--count', entry.toHash]
              : ['rev-list', '--count', `${fromHash}..${entry.toHash}`], { allowFailure: true });
            await this.store.append({ id: deterministicEventId('push', `${this.repoId}:${ref}:${fromHash}:${entry.toHash}`), repoId: this.repoId, category: 'git', action: 'push', source: 'local-git', detail: { action: 'push', branch: remoteBranch, fromHash, toHash: entry.toHash, commitCount: Number(count.stdout.trim()) || 0 } });
          } else if (/^(fetch|pull)\b/.test(subject)) {
            await this.store.append({ id: deterministicEventId('fetch', `${this.repoId}:${ref}:${fromHash}:${entry.toHash}`), repoId: this.repoId, category: 'git', action: 'fetch', source: 'local-git', detail: { action: 'fetch', branch: remoteBranch, fromHash, toHash: entry.toHash } });
          }
        }
        const snapshot = await remoteRefSnapshot(this.repoPath);
        const toHash = snapshot[ref];
        if (!allEntries.length && toHash && state.remoteRefs[ref] && state.remoteRefs[ref] !== toHash) {
          // Degraded but explicit behavior when reflog is unavailable: the ref
          // snapshot can only establish that a fetch-like update occurred.
          const fromHash = state.remoteRefs[ref];
          await this.store.append({ id: deterministicEventId('fetch-snapshot', `${this.repoId}:${ref}:${fromHash}:${toHash}`), repoId: this.repoId, category: 'git', action: 'fetch', source: 'local-git', detail: { action: 'fetch', branch: remoteBranch, fromHash, toHash } });
        }
        if (toHash) state.remoteRefs[ref] = toHash;
        if (allEntries[0]) state.remoteReflog[ref] = { toHash: allEntries[0].toHash, timestamp: allEntries[0].timestamp };
        this.database.saveState(this.repoId, state);
      }
      this.database.saveState(this.repoId, state);
    } finally { this.running = false; }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    while (this.running) await new Promise(resolve => setTimeout(resolve, 10));
  }
}
