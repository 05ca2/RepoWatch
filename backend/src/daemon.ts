import fs from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { controlPaths, ensureControlDirectory, readJson, writeJsonAtomic } from './config';
import { AppDatabase } from './store/db';
import { EventStore } from './store/eventStore';
import { Registry } from './registry';
import { RepositoryWatcher } from './watch/watcher';
import { GitPoller } from './git/gitPoller';
import { createServer, listenServer } from './http/server';
import { AutomationSettingsStore } from './store/settingsStore';
import { TaskWatchEngine } from './tasks/watchEngine';
import type { FastifyInstance } from 'fastify';
import { CloudPoller, type CloudPollerOptions } from './cloud/cloudPoller';
import { CredentialStore } from './services/credentials';
import { CloudHttpError, type FetchLike } from './cloud/cloudClient';
import { MirrorManager } from './mirror/mirrorManager';
import { TaskStore } from './tasks/taskStore';
import { TaskRunner } from './tasks/taskRunner';
import { TaskScheduler } from './tasks/scheduler';
import { KeychainTokenStore } from './secrets/keychainStore';
import { FileTokenStore } from './secrets/fileTokenStore';
import { TokenStore, LazyTokenStore, credentialAccount, WEBHOOK_SECRET_ACCOUNT, migrateTokensToKeychain, migrationWarning } from './secrets/tokenStore';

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
  readonly mirrors: MirrorManager;
  tokens: TokenStore;
  transport?: FetchLike;
  cloudPollerOptions?: CloudPollerOptions;
  /** Phase 16 §3.5: persisted automation settings (toggles + sync interval). */
  private _automationSettings?: AutomationSettingsStore;
  get automationSettings(): AutomationSettingsStore {
    this._automationSettings ??= new AutomationSettingsStore(this.database);
    return this._automationSettings;
  }
  private _tokenStoreOverride?: TokenStore;
  /** Test seam: inject the keychain used by start() migration. */
  migrationKeychainOverride?: KeychainTokenStore;
  /** Test seam: inject the token store (skips probe + migration). */
  get tokenStoreOverride(): TokenStore | undefined { return this._tokenStoreOverride; }
  set tokenStoreOverride(store: TokenStore | undefined) {
    this._tokenStoreOverride = store;
    if (store) { this.tokens = store; this.credentials.setTokenStore(store); }
  }
  constructor(root?: string) {
    this.paths = ensureControlDirectory(root);
    this.database = new AppDatabase(this.paths.database);
    this.store = new EventStore(this.database, this.paths.events);
    this.registry = new Registry(this.database, this.paths.config);
    // Selection happens lazily on the first token operation (or eagerly during
    // start() migration when legacy secrets exist); read-only commands never
    // probe the login keychain.
    this.tokens = new LazyTokenStore(new KeychainTokenStore(), new FileTokenStore(this.paths.root, this.paths.config));
    this.credentials = new CredentialStore(this.paths.config, this.tokens);
    this.mirrors = new MirrorManager({ controlRoot: this.paths.root });
  }

  /** §3.2 migration: only the daemon start path calls this. */
  private async migrateSecrets(): Promise<void> {
    if (this.tokenStoreOverride) return;
    const config = readJson<{ credentials?: { id: string; token?: string }[]; webhookSecret?: string }>(this.paths.config, {});
    const tokens: { account: string; value: string }[] = [];
    for (const credential of config.credentials ?? []) {
      if (typeof credential.token === 'string' && credential.token.length > 0) tokens.push({ account: credentialAccount(credential.id), value: credential.token });
    }
    if (typeof config.webhookSecret === 'string' && config.webhookSecret.length > 0) tokens.push({ account: WEBHOOK_SECRET_ACCOUNT, value: config.webhookSecret });
    if (tokens.length === 0) return; // nothing to migrate; LazyTokenStore probes on first use
    const keychain = this.migrationKeychainOverride ?? new KeychainTokenStore();
    const file = new FileTokenStore(this.paths.root, this.paths.config);
    let migrated: boolean;
    let store: TokenStore;
    try {
      const result = await migrateTokensToKeychain({
      tokens, keychain, file, configFile: this.paths.config,
      readConfigText: () => fs.readFileSync(this.paths.config, 'utf8'),
      // §3.2: write config.json.bak (600) before any keychain mutation.
      writeConfigText: text => fs.writeFileSync(`${this.paths.config}.bak`, text, { mode: 0o600 }),
      persistConfig: () => {
        // §3.2 field mapping: drop tokens from credentials rows, drop the
        // webhookSecret key; atomic 600 write via the registry-style writer.
        const current = readJson<Record<string, unknown>>(this.paths.config, {});
        const credentials = (current.credentials as { id: string; platform: string; scopes: string[]; createdAt: string; token?: string }[] ?? []).map(({ token: _token, ...rest }) => rest);
        const rest = { ...current };
        delete rest.webhookSecret;
        writeJsonAtomic(this.paths.config, { ...rest, credentials });
      },
      });
      migrated = result.migrated;
      store = result.store;
    } catch {
      // Defensive: migration must never abort daemon startup.
      console.warn(migrationWarning('unexpected migration error'));
      migrated = false;
      store = file;
    }
    this.tokens = store;
    this.credentials.setTokenStore(store);
    if (!migrated) {
      // Failed migration: keep a 0600 file store (never retry probe on the
      // hot webhook path); config.json remains untouched with legacy tokens.
      this.tokens = file;
      this.credentials.setTokenStore(file);
    } else {
      console.log(`repo-watch: migrated ${tokens.length} secret(s) to the macOS keychain`);
    }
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
        {
          // Phase 16 §3.5: default pollers follow the settings-backed interval
          // (3 min); tests injecting intervalMs/getIntervalMs keep their behavior.
          ...this.cloudPollerOptions,
          ...((this.cloudPollerOptions?.intervalMs === undefined && this.cloudPollerOptions?.getIntervalMs === undefined)
            ? { getIntervalMs: () => this.automationSettings.get().syncIntervalMs }
            : {}),
          onResult: result => {
          if (result.ok) {
            this.cloudPollSucceeded(repository.id);
            // Phase 10a §3.1: mirror refresh rides on the poll cycle; failures
            // only log (mirror stays ready) and the next poll retries.
            void this.mirrors.pull(repository.id).catch(() => undefined);
          } else this.cloudPollFailed(repository.id, result.status ?? 0);
          },
        },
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

  /** Phase 16 §3.5: re-arm every cloud poller with the current sync interval. */
  rescheduleCloudPollers(): void {
    for (const poller of this.pollers.values()) {
      const candidate = poller as unknown as { reschedule?: () => void };
      if (typeof candidate.reschedule === 'function') candidate.reschedule();
    }
  }
  async start(): Promise<void> {
    // §3.2: migration runs only on the daemon start path, before repositories
    // start polling (they read tokens through the selected store).
    await this.migrateSecrets();
    for (const repository of this.registry.list()) {
      // Phase 10a §3.1: a daemon restart must leave cloud mirrors consistent.
      if (repository.type !== 'local' && repository.remoteUrl && !repository.archived) {
        void this.mirrors.ensureMirror(repository.id, repository.remoteUrl).catch(() => undefined);
      }
      await this.startRepository(repository.id);
    }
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
  // Phase 10b §3.5: runDaemon owns the task stack lifecycle (start after
  // listen, stop before service.stop so task events can still be flushed).
  const taskStore = new TaskStore(service.database);
  const taskRunner = new TaskRunner({ store: taskStore, events: service.store, registry: service.registry, controlRoot: paths.root });
  const taskScheduler = new TaskScheduler({
    store: taskStore, runner: taskRunner, registry: service.registry, events: service.store,
    enabled: () => service.automationSettings.get().scheduledAutomationEnabled, // Phase 16 §3.5
  });
  const watchEngine = new TaskWatchEngine({
    store: taskStore, runner: taskRunner, registry: service.registry, events: service.store,
    enabled: () => service.automationSettings.get().realtimeAutomationEnabled,
  });
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    watchEngine.stop();
    await taskScheduler.stop();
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
      tokenStore: service.tokens, // Phase 9 §3.2: share the store selected by start() migration
      mirrorManager: service.mirrors, // Phase 10a: one shared mirror manager
      taskStore, taskRunner, taskScheduler, // Phase 10b: daemon-owned task stack
      automationSettings: service.automationSettings, // Phase 16 §3.6
      onAutomationSettingsChanged: () => service.rescheduleCloudPollers(),
      watcherState: id => service.watcherState(id),
      onRepositoryStart: id => service.startRepository(id),
      onRepositoryStop: id => service.stopRepository(id),
      onCredentialDeleted: platform => service.credentialDeleted(platform),
      frontendDist: path.resolve(__dirname, '../../frontend/dist'),
    });
    await listenServer(app, options.port ?? 6500);
    watchEngine.start();
    taskScheduler.start(); // after listen: recovers stale runs then ticks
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

