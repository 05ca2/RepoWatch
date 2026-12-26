import fs from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { controlPaths, ensureControlDirectory, readJson } from './config';
import { AppDatabase } from './store/db';
import { EventStore } from './store/eventStore';
import { Registry } from './registry';
import { RepositoryWatcher } from './watch/watcher';
import { GitPoller } from './git/gitPoller';
import { createServer, listenServer } from './http/server';
import type { FastifyInstance } from 'fastify';
import { CloudPoller, type CloudPollerOptions } from './cloud/cloudPoller';
import { CredentialStore } from './services/credentials';
import { CloudHttpError, type FetchLike } from './cloud/cloudClient';

export interface PidInfo { pid: number; startedAt: string; }

export function processAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}
export function readPid(pidFile = controlPaths().pid): PidInfo | null {
  const value = readJson<PidInfo | null>(pidFile, null);
  if (!value || !Number.isInteger(value.pid) || value.pid <= 0) return null;
  if (!processAlive(value.pid)) {
    try { fs.unlinkSync(pidFile); } catch { /* already removed */ }
    return null;
  }
  return value;
}
export function acquirePidLock(pidFile = controlPaths().pid): PidInfo {
  const current = readPid(pidFile);
  if (current) throw new Error(`repo-watch is already running (pid ${current.pid})`);
  const info = { pid: process.pid, startedAt: new Date().toISOString() };
  const fd = fs.openSync(pidFile, 'wx', 0o600);
  try { fs.writeFileSync(fd, `${JSON.stringify(info)}\n`); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  return info;
}

export class MonitoringService {
  readonly paths;
  readonly database: AppDatabase;
  readonly store: EventStore;
  readonly registry: Registry;
  private watchers = new Map<string, RepositoryWatcher>();
  private pollers = new Map<string, { stop(): Promise<void>; errored?: boolean }>();
  private errored = new Map<string, string>();
  private fingerprintDatabase?: AppDatabase;
  private stopped = false;
  private httpServer?: FastifyInstance;
  readonly credentials: CredentialStore;
  transport?: FetchLike;
  cloudPollerOptions?: CloudPollerOptions;
  constructor(root?: string) {
    this.paths = ensureControlDirectory(root);
    this.database = new AppDatabase(this.paths.database);
    this.store = new EventStore(this.database, this.paths.events);
    this.registry = new Registry(this.database, this.paths.config);
    this.credentials = new CredentialStore(this.paths.config);
  }

  async startRepository(id: string): Promise<void> {
    const repository = this.registry.get(id);
    if (!repository || repository.archived || this.watchers.has(id) || this.pollers.has(id)) return;
    this.errored.delete(id);
    if (repository.type !== 'local') {
      if (!repository.watchOptions.cloudPoll) return;
      const platform = repository.type;
      const poller = new CloudPoller(
        { id: repository.id, type: platform, remoteUrl: repository.remoteUrl, cloudId: repository.cloudId },
        () => this.credentials.getTokenForPlatform(platform),
        this.store, this.database, this.transport ?? { fetch: globalThis.fetch, now: () => Date.now() },
        { ...this.cloudPollerOptions, onResult: result => { if (result.ok) this.cloudPollSucceeded(repository.id); else this.cloudPollFailed(repository.id, result.status ?? 0); } },
      );
      // Register before the first poll: a failing first poll (429/401) must leave
      // the repository in a known running/error state, not as "stopped".
      this.pollers.set(id, poller);
      try { await poller.start(); }
      catch (error) { this.cloudPollFailed(id, error instanceof CloudHttpError ? error.status : 0); await poller.stop(); this.pollers.delete(id); throw error; }
      return;
    }
    if (!repository.path) return;
    if (repository.watchOptions.fsWatch) {
      if (!this.fingerprintDatabase) this.fingerprintDatabase = new AppDatabase(this.paths.fingerprintDatabase);
      const watcher = new RepositoryWatcher(repository.id, repository.path, this.store, this.fingerprintDatabase);
      await watcher.start(); this.watchers.set(id, watcher);
    }
    if (repository.isGit && repository.watchOptions.gitPoll) {
      const poller = new GitPoller(repository.id, repository.path, this.store, this.database);
      await poller.start(); this.pollers.set(id, poller);
    }
    this.registry.touch(id);
  }
  async stopRepository(id: string): Promise<void> {
    await this.pollers.get(id)?.stop(); this.pollers.delete(id);
    await this.watchers.get(id)?.close(); this.watchers.delete(id);
    this.errored.delete(id);
  }

  /** A deleted credential stops every cloud poller that depended on it. */
  async credentialDeleted(platform: 'github' | 'gitlab'): Promise<void> {
    for (const repository of this.registry.list()) {
      if (repository.type !== platform) continue;
      await this.pollers.get(repository.id)?.stop();
      this.pollers.delete(repository.id);
      this.errored.set(repository.id, 'credential deleted');
    }
  }

  /** A successful cloud poll updates lastSyncedAt; 401 marks the repo as errored. */
  cloudPollSucceeded(id: string): void { this.errored.delete(id); this.registry.touch(id); }
  cloudPollFailed(id: string, status: number): void {
    if (status === 401) this.errored.set(id, 'credential invalid');
    else this.errored.delete(id); // 429 keeps running: the poll is only deferred
  }

  watcherState(id: string): 'running' | 'stopped' | 'error' {
    if (this.errored.has(id)) return 'error';
    const poller = this.pollers.get(id);
    if (poller?.errored) return 'error';
    return this.watchers.has(id) || this.pollers.has(id) ? 'running' : 'stopped';
  }
  setHttpServer(server: FastifyInstance): void { this.httpServer = server; }
  async start(): Promise<void> {
    for (const repository of this.registry.list()) await this.startRepository(repository.id);
  }

  status(): { running: boolean; pid: number | null; repos: { id: string; name: string; lastSyncedAt: string | null; watcherState: string }[]; events: number } {
    const pid = readPid(this.paths.pid);
    return {
      running: Boolean(pid), pid: pid?.pid ?? null,
      repos: this.registry.list().map(repo => ({ id: repo.id, name: repo.name, lastSyncedAt: repo.lastSyncedAt, watcherState: this.watcherState(repo.id) })),
      events: this.store.lastSeq(),
    };
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    await this.httpServer?.close();
    this.httpServer = undefined;
    await Promise.all([...this.pollers.values()].map(poller => poller.stop()));
    await Promise.all([...this.watchers.values()].map(watcher => watcher.close()));
    this.fingerprintDatabase?.close();
    this.fingerprintDatabase = undefined;
    await this.store.flush();
    this.store.close();
  }
}

/** The URL handed to the browser is a fixed constant, never user input. */
export const BROWSER_URL = 'http://127.0.0.1:6500';

/** Default opener: argument arrays only, shell: false. */
export function openBrowser(url: string = BROWSER_URL): void {
  const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  // `start` is a cmd builtin, so win32 must go through `cmd /c`.
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  const child = spawn(command, args, { shell: false, stdio: 'ignore', detached: true });
  child.on('error', error => console.warn(`repo-watch: unable to open browser: ${error.message}`));
  child.unref();
}

export interface OpenBrowserOptions { openBrowser?: ((url: string) => void) | null; }

/**
 * Call the effective opener after a successful listen.
 * undefined = default opener, null = disabled, fn = injected.
 * An opener failure is a warning only: listening already succeeded.
 */
export function openBrowserAfterListen(options: OpenBrowserOptions = {}): boolean {
  const opener = options.openBrowser === undefined ? openBrowser : options.openBrowser;
  if (opener === null) return false;
  try { opener(BROWSER_URL); return true; }
  catch (error) { console.warn(`repo-watch: unable to open browser: ${(error as Error).message}`); return false; }
}

export interface RunDaemonOptions {
  /** undefined = default opener, null = disabled (--no-open), fn = injected. */
  openBrowser?: ((url: string) => void) | null;
  signal?: AbortSignal;
  onReady?: () => void;
  /** Test seam only; production always listens on 6500. */
  port?: number;
}

export async function runDaemon(root?: string, options: RunDaemonOptions = {}): Promise<void> {
  const paths = ensureControlDirectory(root);
  acquirePidLock(paths.pid);
  const service = new MonitoringService(paths.root);
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await service.stop();
    try { fs.unlinkSync(paths.pid); } catch { /* already gone */ }
  };
  let exiting = false;
  const shutdown = () => { if (!exiting) { exiting = true; void stop().then(() => process.exit(0)); } };
  const onExit = () => { try { fs.unlinkSync(paths.pid); } catch { /* already gone */ } };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  process.once('exit', onExit);
  // In-process callers (tests) stop through `signal`; do not leak listeners.
  options.signal?.addEventListener('abort', () => {
    process.off('SIGTERM', shutdown); process.off('SIGINT', shutdown); process.off('exit', onExit);
  }, { once: true });
  try {
    await service.start();
    const app = await createServer({
      store: service.store, registry: service.registry, configFile: paths.config,
      watcherState: id => service.watcherState(id),
      onRepositoryStart: id => service.startRepository(id),
      onRepositoryStop: id => service.stopRepository(id),
      onCredentialDeleted: platform => service.credentialDeleted(platform),
      frontendDist: path.resolve(__dirname, '../../frontend/dist'),
    });
    await listenServer(app, options.port ?? 6500);
    service.setHttpServer(app);
    const listeningPort = options.port ?? 6500;
    console.log(`repo-watch monitoring and HTTP started (pid ${process.pid}) on 127.0.0.1:${listeningPort}`);
    openBrowserAfterListen(options);
    options.onReady?.();
    if (options.signal) {
      if (options.signal.aborted) { await stop(); return; }
      await new Promise<void>(resolve => {
        options.signal!.addEventListener('abort', () => { void stop().then(resolve); }, { once: true });
        // An active interval keeps Node alive even when CLI stdio is detached.
        const heartbeat = setInterval(() => undefined, 60_000);
        options.signal!.addEventListener('abort', () => clearInterval(heartbeat), { once: true });
      });
      return;
    }
    await new Promise<void>(() => { setInterval(() => undefined, 60_000); });
  } catch (error) {
    await stop();
    throw error;
  }
}

