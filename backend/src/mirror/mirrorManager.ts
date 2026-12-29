import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { git } from '../git/exec';
import { mirrorsRoot, mirrorDir, MIRROR_MESSAGES, type MirrorState, type MirrorStatus } from './mirrorPaths';

const CLONE_TIMEOUT_MS = 600_000;
const CLONE_RETRIES = 3;
const RETRY_BASE_MS = 2_000;
/** git ≥ 2.19 understands --filter=blob:none. */
const MIN_GIT_FILTER_VERSION = 2;
const MIN_GIT_FILTER_RELEASE = 19;

export interface CloneArgs {
  args: string[];
  env: Record<string, string>;
  timeoutMs: number;
  targetDir: string;
}

/** Observability/test seam: captures every clone invocation. */
export type CloneSpy = (invocation: CloneArgs) => void;

interface MirrorManagerOptions {
  controlRoot: string;
  /** Injectable for tests: run a git command against a path. */
  runGit?: (repoPath: string, args: string[], options?: { allowFailure?: boolean }) => ReturnType<typeof git>;
  cloneSpy?: CloneSpy;
  /** Test seam: base delay for clone retries (ms). */
  retryBaseMs?: number;
}

/**
 * Process-wide clone serialization: two managers must never fight over one
 * mirror directory.
 */
const dirLocks = new Map<string, Promise<void>>();
async function withDirLock<T>(key: string, work: () => Promise<T>): Promise<T> {
  const previous = dirLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = () => resolve(); });
  dirLocks.set(key, previous.then(() => gate));
  await previous.catch(() => undefined);
  try { return await work(); } finally { release(); }
}

/** Parse `git --version` output into (major, minor) or null when unparsable. */
export function parseGitVersion(versionOutput: string): [number, number] | null {
  const match = /git version (\d+)\.(\d+)/.exec(versionOutput);
  if (!match) return null;
  return [Number(match[1]), Number(match[2])];
}

function versionAtLeast(version: [number, number], major: number, minor: number): boolean {
  return version[0] > major || (version[0] === major && version[1] >= minor);
}

/**
 * Pick the first git binary from the candidates whose version supports
 * `--filter=blob:none` (≥ 2.19). Empty candidates → fall back to plain `git`
 * with runtime clone fallback (【1】a). REPO_WATCH_GIT_BIN keeps precedence.
 */
export function resolveGitBin(candidates: string[], versionProbe: (bin: string) => string | null): string | null {
  for (const bin of candidates) {
    const output = versionProbe(bin);
    const version = output === null ? null : parseGitVersion(output);
    if (version && versionAtLeast(version, MIN_GIT_FILTER_VERSION, MIN_GIT_FILTER_RELEASE)) return bin;
  }
  return null;
}

/**
 * Mirror lifecycle (Phase 10a §3.1): clones cloud repos into the mirrors
 * directory with blob:none (full history, lazy blobs), never interactive,
 * with retries and a sanitized state machine. On a git too old for
 * --filter=blob:none the clone falls back to a plain full clone.
 */
export class MirrorManager {
  private readonly states = new Map<string, MirrorState>();
  private readonly inFlight = new Map<string, 'clone' | 'pull'>();
  private readonly runGit: (repoPath: string, args: string[], options?: { allowFailure?: boolean }) => ReturnType<typeof git>;
  private readonly cloneSpy?: CloneSpy;
  private readonly retryBaseMs: number;
  /** Resolved binary, or null → plain 'git' (with runtime fallback). */
  readonly gitBin: string | null;

  constructor(private readonly options: MirrorManagerOptions) {
    this.runGit = options.runGit ?? git;
    this.cloneSpy = options.cloneSpy;
    this.retryBaseMs = options.retryBaseMs ?? RETRY_BASE_MS;
    fs.mkdirSync(mirrorsRoot(this.options.controlRoot), { recursive: true, mode: 0o700 });
    // 【1】b: probe candidates once; env override wins. Probing runs `git --version`
    // via the same spawn path (no shell), failures just keep the fallback.
    const override = process.env.REPO_WATCH_GIT_BIN;
    if (override) {
      this.gitBin = override;
    } else {
      const probe = (bin: string): string | null => {
        try {
          const result = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 2000 });
          return result.status === 0 ? result.stdout ?? null : null;
        } catch {
          return null;
        }
      };
      this.gitBin = resolveGitBin(['git', '/usr/bin/git', '/opt/homebrew/bin/git', '/usr/local/bin/git'], probe) ?? null;
    }
  }

  status(repoId: string): MirrorState {
    // A repo we have never touched is not "syncing": it simply has no mirror
    // yet (sync() must be able to kick the first clone).
    return this.states.get(repoId) ?? { status: 'error', lastSyncedAt: null, message: MIRROR_MESSAGES.notInitialized };
  }

  dirFor(repoId: string): string {
    return mirrorDir(this.options.controlRoot, repoId);
  }

  /** Test seam: place a pre-cloned mirror and mark it ready (no network). */
  seedMirror(repoId: string, sourceDir: string): MirrorState {
    const target = this.dirFor(repoId);
    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(mirrorsRoot(this.options.controlRoot), { recursive: true, mode: 0o700 });
    // Plain clone of the local bare repo (fast, offline).
    spawnSync('git', ['clone', sourceDir, target], { stdio: 'ignore' });
    return this.setState(repoId, { status: 'ready', lastSyncedAt: new Date().toISOString() });
  }

  private setState(repoId: string, patch: Partial<MirrorState>): MirrorState {
    const next = { ...this.status(repoId), ...patch };
    // Error states always carry a sanitized message; others never do.
    if (next.status === 'error' && !next.message) next.message = MIRROR_MESSAGES.network;
    if (next.status !== 'error') delete next.message;
    this.states.set(repoId, next);
    return next;
  }

  /**
   * One git clone invocation, fully non-interactive and time-limited.
   * `blobNone=false` is the runtime fallback for git versions without
   * partial-clone support (still a full-history clone, just no lazy blobs).
   */
  private runClone(remoteUrl: string, targetDir: string, timeoutMs: number, blobNone: boolean): Promise<void> {
    const args = ['clone', ...(blobNone ? ['--filter=blob:none'] : []), '-c', 'credential.helper=', remoteUrl, targetDir];
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
    this.cloneSpy?.({ args, env: { GIT_TERMINAL_PROMPT: env.GIT_TERMINAL_PROMPT }, timeoutMs, targetDir });
    return new Promise((resolve, reject) => {
      const child = spawn(this.gitBin ?? 'git', args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
      let stderr = '';
      child.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8'); });
      const timer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch { /* already exited */ }
        reject(new Error('CLONE_TIMEOUT'));
      }, timeoutMs);
      child.on('error', error => { clearTimeout(timer); reject(error); });
      child.on('close', code => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(stderr.toLowerCase()));
      });
    });
  }

  private classifyCloneFailure(stderr: string): string {
    if (/authentication|terminal prompts disabled|could not read from remote repository|403|401/i.test(stderr)) return MIRROR_MESSAGES.privateRepo;
    if (stderr === 'CLONE_TIMEOUT') return MIRROR_MESSAGES.timeout;
    return MIRROR_MESSAGES.network;
  }

  private static isUnsupportedFilter(stderr: string): boolean {
    return /unknown option.*filter|unsupported.*filter|--filter.*(not|un)recognized|parseoption/i.test(stderr);
  }

  private sleep(ms: number): Promise<void> { return new Promise(resolve => setTimeout(resolve, ms)); }

  /**
   * Clone with 3 attempts (exponential backoff). Each failed attempt removes
   * the half-written directory first. All attempts fail → status error with a
   * sanitized message; the caller is never thrown at.
   *
   * 【1】a: when the local git rejects --filter=blob:none, fall back to a plain
   * full clone (drop only that option) for the remaining attempts.
   */
  async ensureMirror(repoId: string, remoteUrl: string): Promise<MirrorState> {
    // Daemon restarts call this for every cloud repo: an intact mirror is
    // kept (marked ready + refreshed by pull), never re-cloned from scratch.
    const existing = this.status(repoId);
    const targetDir = this.dirFor(repoId);
    // Any in-flight work (clone or pull) must not be clobbered by an adopt.
    if (this.inFlight.has(repoId)) {
      return existing;
    }
    // Daemon restart: the state map is empty but an intact mirror may exist on
    // disk. Adopt it as ready (pull refreshes it later) — never re-clone.
    if (fs.existsSync(path.join(targetDir, '.git'))) {
      return this.setState(repoId, { status: 'ready', lastSyncedAt: new Date().toISOString() });
    }
    // Mark syncing synchronously so pull()/sync() observe the clone in flight
    // from the moment ensureMirror is called (not only once the lock opens).
    this.setState(repoId, { status: 'syncing', lastSyncedAt: null });
    this.inFlight.set(repoId, 'clone');
    return withDirLock(targetDir, async () => {
      this.inFlight.set(repoId, 'clone');
      this.setState(repoId, { status: 'syncing', lastSyncedAt: null });
      try {
        return await this.cloneWithRetries(repoId, remoteUrl);
      } finally {
        this.inFlight.delete(repoId);
      }
    });
  }

  /**
   * Manual-sync clone: always runs (queued behind any current clone via the dir
   * lock), replacing whatever state a failed/interrupted earlier clone left.
   * Used by sync() — unlike ensureMirror it has no "already have a mirror" early
   * returns, because the caller explicitly asked for a (re)clone with this URL.
   */
  private forceClone(repoId: string, remoteUrl: string): Promise<MirrorState> {
    this.setState(repoId, { status: 'syncing', lastSyncedAt: null });
    this.inFlight.set(repoId, 'clone');
    return withDirLock(this.dirFor(repoId), async () => {
      this.inFlight.set(repoId, 'clone');
      try {
        return await this.cloneWithRetries(repoId, remoteUrl);
      } finally {
        this.inFlight.delete(repoId);
      }
    });
  }

  private async cloneWithRetries(repoId: string, remoteUrl: string): Promise<MirrorState> {
    const targetDir = this.dirFor(repoId);
    let blobNone = true;
    let lastMessage: string = MIRROR_MESSAGES.network;
    for (let attempt = 1; attempt <= CLONE_RETRIES; attempt++) {
      try {
        fs.rmSync(targetDir, { recursive: true, force: true });
        fs.mkdirSync(mirrorsRoot(this.options.controlRoot), { recursive: true, mode: 0o700 });
        await this.runClone(remoteUrl, targetDir, CLONE_TIMEOUT_MS, blobNone);
        return this.setState(repoId, { status: 'ready', lastSyncedAt: new Date().toISOString() });
      } catch (error) {
        const stderr = error instanceof Error ? error.message : '';
        if (blobNone && MirrorManager.isUnsupportedFilter(stderr)) {
          // Ancient git: retry immediately as a plain full clone (same attempt budget).
          blobNone = false;
          console.warn('repo-watch: git without partial-clone support detected; falling back to a full clone');
          attempt--; // this retry does not consume the attempt budget
        } else {
          lastMessage = this.classifyCloneFailure(stderr);
        }
        if (attempt < CLONE_RETRIES) await this.sleep(this.retryBaseMs * 2 ** Math.max(0, attempt - 1));
      }
    }
    fs.rmSync(targetDir, { recursive: true, force: true });
    return this.setState(repoId, { status: 'error', message: lastMessage });
  }

  /**
   * Fast-forward pull after a successful cloud poll. Failures (including
   * force-push) only log; the mirror stays `ready` and the next poll retries.
   * 【2】A mirror still cloning (syncing) is never "confirmed" ready here.
   */
  async pull(repoId: string): Promise<MirrorState> {
    const current = this.status(repoId);
    if (current.status !== 'ready') return current; // syncing clone / error → no premature ready
    if (this.inFlight.get(repoId) === 'clone') return current;
    const targetDir = this.dirFor(repoId);
    this.setState(repoId, { status: 'syncing', lastSyncedAt: current.lastSyncedAt });
    this.inFlight.set(repoId, 'pull');
    try {
      const result = await this.runGit(targetDir, ['pull', '--ff-only'], { allowFailure: true });
      if (result.code !== 0) {
        console.warn(`repo-watch: mirror pull failed for ${repoId}; keeping ready state`);
        return this.setState(repoId, { status: 'ready', lastSyncedAt: current.lastSyncedAt });
      }
      return this.setState(repoId, { status: 'ready', lastSyncedAt: new Date().toISOString() });
    } catch (error) {
      console.warn(`repo-watch: mirror pull failed for ${repoId} (${error instanceof Error ? error.message : 'unknown'}); keeping ready state`);
      return this.setState(repoId, { status: 'ready', lastSyncedAt: current.lastSyncedAt });
    } finally {
      this.inFlight.delete(repoId);
    }
  }

  /**
   * Manual sync: clone when there is no ready mirror, otherwise pull.
   * 【3】Idempotent while any work is in flight (202, no queue, no re-clone):
   * both clone-in-flight and pull-in-flight short-circuit synchronously.
   */
  sync(repoId: string, remoteUrl: string): MirrorState {
    const current = this.status(repoId);
    if (this.inFlight.has(repoId)) return current; // idempotent 202 while clone/pull in flight
    if (current.status === 'ready') {
      void this.pull(repoId).catch(() => undefined);
      return { ...current, status: 'syncing' };
    }
    void this.forceClone(repoId, remoteUrl).catch(() => undefined);
    return this.setState(repoId, { status: 'syncing', lastSyncedAt: current.lastSyncedAt });
  }
}

export type { MirrorStatus };
