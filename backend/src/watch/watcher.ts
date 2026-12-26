import chokidar, { type FSWatcher } from 'chokidar';
import fs from 'node:fs';
import path from 'node:path';
import { EventStore } from '../store/eventStore';
import { FingerprintCache, fingerprintFile, type Fingerprint } from './fingerprint';
import type { FingerprintStore } from './fingerprintStore';
import { matchRename } from './renameMatcher';
import { shouldIgnore } from './ignore';
import { Debounce } from './debounce';

interface PendingUnlink { fingerprint: Fingerprint; expiresAt: number; timer: NodeJS.Timeout; }
interface PendingAdd { fingerprint: Fingerprint; expiresAt: number; timer: NodeJS.Timeout; }
interface WatcherOptions { renameWindowMs?: number; watcherFactory?: (options: object) => FSWatcher; }

export class RepositoryWatcher {
  private watcher?: FSWatcher;
  private readonly cache: FingerprintCache;
  private readonly pendingDeletes = new Map<string, PendingUnlink>();
  private readonly pendingAdds = new Map<string, PendingAdd>();
  private readonly debounce = new Debounce(200);
  private readonly recentAdds = new Map<string, number>();
  private closed = false;
  private ready: Promise<void>;
  private resolveReady!: () => void;
  private rejectReady!: (error: Error) => void;
  private starting = true;

  constructor(private readonly repoId: string, private readonly root: string, private readonly store: EventStore, database?: FingerprintStore, private readonly options: WatcherOptions = {}) {
    this.cache = new FingerprintCache(repoId, database);
    this.ready = new Promise((resolve, reject) => { this.resolveReady = resolve; this.rejectReady = reject; });
    // An EventEmitter 'error' before async baseline completion must still be
    // observed and propagated, never become an uncaught exception/hanging ready.
    this.ready.catch(() => undefined);
  }

  async start(): Promise<void> {
    this.watcher = (this.options.watcherFactory ?? ((options: object) => chokidar.watch('.', options)))({
      cwd: this.root,
      ignoreInitial: true,
      ignored: (filePath: string) => shouldIgnore(this.root, filePath),
      awaitWriteFinish: { stabilityThreshold: 100, pollInterval: 50 },
      alwaysStat: true,
    });
    this.watcher.on('add', (file) => { void this.onAdd(file); });
    this.watcher.on('change', (file) => { void this.onModify(file); });
    this.watcher.on('unlink', (file) => { this.onUnlink(file); });
    this.watcher.on('error', (error) => {
      if (this.starting) {
        this.starting = false;
        this.rejectReady(error instanceof Error ? error : new Error(String(error)));
      } else console.error(`[watcher ${this.repoId}] ${String(error)}`);
    });
    this.watcher.once('ready', () => { this.starting = false; this.resolveReady(); });
    try {
      await this.scanBaseline();
      await this.ready;
    }
    catch (error) { await this.watcher.close(); this.watcher = undefined; throw error; }
  }

  async waitReady(): Promise<void> { await this.ready; }

  private async scanBaseline(): Promise<void> {
    const walk = async (directory: string): Promise<void> => {
      const entries = await fs.promises.readdir(directory, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name === '.git' || entry.name === 'node_modules') continue;
        const absolute = path.join(directory, entry.name);
        if (entry.isDirectory()) await walk(absolute);
        else if (entry.isFile()) {
          const fingerprint = await fingerprintFile(absolute, FingerprintCache.relative(this.root, absolute));
          if (fingerprint) this.cache.set(fingerprint);
        }
      }
    };
    await walk(this.root);
  }

  private async capture(file: string): Promise<Fingerprint | null> {
    return fingerprintFile(path.join(this.root, file), FingerprintCache.relative(this.root, path.join(this.root, file)));
  }

  private get windowMs(): number { return this.options.renameWindowMs ?? 500; }

  private async onAdd(file: string): Promise<void> {
    if (this.closed) return;
    // Register before async I/O, since a change may arrive while reading.
    this.recentAdds.set(file, Date.now());
    const fingerprint = await this.capture(file);
    if (!fingerprint || this.closed) return;
    this.debounce.run(`add:${fingerprint.path}`, () => {
      if ((this.recentAdds.get(fingerprint.path) ?? 0) <= 0) return;
      this.recentAdds.delete(fingerprint.path);
      this.receiveAdd(fingerprint);
    });
  }

  private receiveAdd(fingerprint: Fingerprint): void {
    if (this.closed) return;
    this.cache.set(fingerprint);
    const existing = this.pendingAdds.get(fingerprint.path);
    if (existing) clearTimeout(existing.timer);
    const old = this.bestMatch(fingerprint, [...this.pendingDeletes.values()]);
    if (old) {
      this.match(old, fingerprint);
      return;
    }
    const timer = setTimeout(() => {
      this.pendingAdds.delete(fingerprint.path);
      void this.fileEvent('add', fingerprint.path, { action: 'add', sizeBytes: fingerprint.size, isBinary: fingerprint.isBinary });
    }, this.windowMs);
    this.pendingAdds.set(fingerprint.path, { fingerprint, expiresAt: Date.now() + this.windowMs, timer });
  }

  private async onModify(file: string): Promise<void> {
    if (this.closed) return;
    const addedAt = this.recentAdds.get(file);
    if (addedAt !== undefined) this.recentAdds.set(file, -1);
    const fingerprint = await this.capture(file);
    if (!fingerprint) return;
    this.cache.set(fingerprint);
    this.debounce.cancel(`add:${fingerprint.path}`);
    const pending = this.pendingAdds.get(fingerprint.path);
    if (pending) { clearTimeout(pending.timer); this.pendingAdds.delete(fingerprint.path); }
    this.debounce.run(`modify:${fingerprint.path}`, () => {
      if (this.recentAdds.get(file) === -1) this.recentAdds.delete(file);
      void this.fileEvent('modify', fingerprint.path, { action: 'modify', sizeBytes: fingerprint.size, isBinary: fingerprint.isBinary });
    });
  }

  private onUnlink(file: string): void {
    if (this.closed) return;
    const relative = FingerprintCache.relative(this.root, path.join(this.root, file));
    const fingerprint = this.cache.take(relative) ?? {
      path: relative, size: 0, mtimeMs: 0, dev: 0, ino: 0, firstChunkHash: null, isBinary: false,
    };
    this.receiveDelete(fingerprint);
  }

  private receiveDelete(fingerprint: Fingerprint): void {
    this.debounce.run(`delete:${fingerprint.path}`, () => {
      if (this.closed) return;
      const old = this.pendingDeletes.get(fingerprint.path);
      if (old) clearTimeout(old.timer);
      // Atomic-save pair at the same path is exactly one modification.
      const samePath = this.pendingAdds.get(fingerprint.path);
      if (samePath) {
        clearTimeout(samePath.timer);
        this.pendingAdds.delete(fingerprint.path);
        void this.fileEvent('modify', fingerprint.path, { action: 'modify', sizeBytes: samePath.fingerprint.size, isBinary: samePath.fingerprint.isBinary });
        return;
      }
      const added = this.bestMatch(fingerprint, [...this.pendingAdds.values()]);
      if (added) {
        const temporary: PendingUnlink = { fingerprint, expiresAt: Date.now(), timer: setTimeout(() => undefined, 0) };
        this.match(temporary, added.fingerprint);
        return;
      }
      const timer = setTimeout(() => {
        this.pendingDeletes.delete(fingerprint.path);
        void this.fileEvent('delete', fingerprint.path, {
          action: 'delete', sizeBytes: this.fingerprintKnown(fingerprint) ? fingerprint.size : null, isBinary: fingerprint.isBinary,
        });
      }, this.windowMs);
      this.pendingDeletes.set(fingerprint.path, { fingerprint, expiresAt: Date.now() + this.windowMs, timer });
    });
  }

  private fingerprintKnown(fingerprint: Fingerprint): boolean { return fingerprint.ino !== 0 || fingerprint.mtimeMs !== 0; }

  private match(oldFile: PendingUnlink, newFile: Fingerprint): void {
    clearTimeout(oldFile.timer);
    this.pendingDeletes.delete(oldFile.fingerprint.path);
    const pendingAdd = this.pendingAdds.get(newFile.path);
    if (pendingAdd) clearTimeout(pendingAdd.timer);
    this.pendingAdds.delete(newFile.path);
    if (oldFile.fingerprint.path === newFile.path) {
      void this.fileEvent('modify', newFile.path, { action: 'modify', sizeBytes: newFile.size, isBinary: newFile.isBinary });
      return;
    }
    const matched = matchRename(oldFile.fingerprint, newFile);
    if (!matched) return;
    void this.store.append({ repoId: this.repoId, category: 'file', action: 'rename', filePath: newFile.path, source: 'local-fs', detail: { action: 'rename', oldPath: oldFile.fingerprint.path, newPath: newFile.path, similarity: matched.similarity } });
  }

  private bestMatch<T extends { fingerprint: Fingerprint; expiresAt: number }>(fingerprint: Fingerprint, candidates: T[]): T | undefined {
    const eligible = candidates.filter(candidate => candidate.expiresAt >= Date.now() && matchRename(fingerprint, candidate.fingerprint));
    eligible.sort((a, b) => {
      const rank = (candidate: T) => matchRename(fingerprint, candidate.fingerprint)?.reason === 'inode' ? 3 : matchRename(fingerprint, candidate.fingerprint)?.reason === 'content' ? 2 : 1;
      return rank(b) - rank(a);
    });
    return eligible[0];
  }

  private async fileEvent(action: 'add' | 'modify' | 'delete', filePath: string, detail: { action: 'add' | 'modify' | 'delete'; sizeBytes: number | null; isBinary: boolean }): Promise<void> {
    if (!this.closed) await this.store.append({ repoId: this.repoId, category: 'file', action, filePath, source: 'local-fs', detail });
  }

  async flush(): Promise<void> { await this.store.flush(); }
  async close(): Promise<void> {
    this.closed = true;
    this.debounce.clear();
    for (const item of this.pendingDeletes.values()) clearTimeout(item.timer);
    for (const item of this.pendingAdds.values()) clearTimeout(item.timer);
    this.pendingDeletes.clear();
    this.pendingAdds.clear();
    await this.watcher?.close();
  }
}
