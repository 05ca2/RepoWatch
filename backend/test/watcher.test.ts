import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import type { FSWatcher } from 'chokidar';
import { RepositoryWatcher } from '../src/watch/watcher';
import { matchRename } from '../src/watch/renameMatcher';
import { shouldIgnore } from '../src/watch/ignore';
import { createRepository, createStore, newRepoId, waitFor } from './helpers';
import type { EventStore } from '../src/store/eventStore';

let repo: string, home: string, store: EventStore, watcher: RepositoryWatcher, repoId: string;
const fileEvents = () => store.query({ repoId, page: 1, pageSize: 200 }).items.filter(event => event.category === 'file');
beforeEach(async () => {
  repo = await createRepository();
  home = await createRepository();
  repoId = newRepoId();
  store = createStore(home);
  await fs.promises.writeFile(path.join(repo, 'initial.txt'), 'initial');
  watcher = new RepositoryWatcher(repoId, repo, store, store.database);
  await watcher.start();
  await new Promise(resolve => setTimeout(resolve, 150));
});
afterEach(async () => {
  await watcher.close();
  store.close();
  fs.rmSync(repo, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
});

describe('filesystem watcher', () => {
  it('fingerprints pre-existing files as a baseline without replaying events', async () => {
    const root = await createRepository();
    const otherHome = await createRepository();
    const id = newRepoId();
    const otherStore = createStore(otherHome);
    await fs.promises.writeFile(path.join(root, 'historic.txt'), 'historic');
    const baselineWatcher = new RepositoryWatcher(id, root, otherStore, otherStore.database);
    await baselineWatcher.start();
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(otherStore.query({ repoId: id, page: 1, pageSize: 200 }).items).toHaveLength(0);
    await fs.promises.rename(path.join(root, 'historic.txt'), path.join(root, 'renamed.txt'));
    await waitFor(() => otherStore.query({ repoId: id, page: 1, pageSize: 200 }).items.some(e => e.action === 'rename'), 10000, () => otherStore.flush());
    await baselineWatcher.close();
    otherStore.close();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(otherHome, { recursive: true, force: true });
  });

  it('records add/modify/delete with sequential events and metadata', async () => {
    await fs.promises.writeFile(path.join(repo, 'a.txt'), 'one');
    await waitFor(() => fileEvents().some(e => e.filePath === 'a.txt' && e.action === 'add'), 10000, () => store.flush());
    await fs.promises.writeFile(path.join(repo, 'a.txt'), 'two changed');
    await waitFor(() => fileEvents().some(e => e.filePath === 'a.txt' && e.action === 'modify'), 10000, () => store.flush());
    await fs.promises.unlink(path.join(repo, 'a.txt'));
    await waitFor(() => fileEvents().some(e => e.filePath === 'a.txt' && e.action === 'delete'), 10000, () => store.flush());
    const events = fileEvents().filter(e => e.filePath === 'a.txt');
    expect(events.map(e => e.action)).toEqual(expect.arrayContaining(['add', 'modify', 'delete']));
    expect(events.every(e => e.seq >= 1)).toBe(true);
  });

  it('correlates a same-inode move into rename, not delete + add', async () => {
    await fs.promises.writeFile(path.join(repo, 'old.txt'), 'same contents');
    await waitFor(() => fileEvents().some(e => e.filePath === 'old.txt'), 10000, () => store.flush());
    await fs.promises.rename(path.join(repo, 'old.txt'), path.join(repo, 'new.txt'));
    await waitFor(() => fileEvents().some(e => e.action === 'rename'), 10000, () => store.flush());
    const rename = fileEvents().find(e => e.action === 'rename')!;
    expect(rename.filePath).toBe('new.txt');
    expect(rename.detail).toMatchObject({ oldPath: 'old.txt', newPath: 'new.txt', similarity: 1 });
    expect(fileEvents().filter(e => e.filePath === 'old.txt' && e.action === 'delete')).toHaveLength(0);
  });

  it('correlates copy + delete using content fingerprint', async () => {
    await fs.promises.writeFile(path.join(repo, 'source.txt'), 'copy contents');
    await waitFor(() => fileEvents().some(e => e.filePath === 'source.txt'), 10000, () => store.flush());
    await fs.promises.copyFile(path.join(repo, 'source.txt'), path.join(repo, 'copy.txt'));
    await fs.promises.unlink(path.join(repo, 'source.txt'));
    await waitFor(() => fileEvents().some(e => e.action === 'rename'), 10000, () => store.flush());
    const event = fileEvents().find(e => e.action === 'rename')!;
    expect(event.detail).toMatchObject({ oldPath: 'source.txt', newPath: 'copy.txt', similarity: 1 });
  });

  it('keeps a genuine deletion as delete', async () => {
    await fs.promises.writeFile(path.join(repo, 'gone.txt'), 'unique');
    await waitFor(() => fileEvents().some(e => e.filePath === 'gone.txt'), 10000, () => store.flush());
    await fs.promises.unlink(path.join(repo, 'gone.txt'));
    await waitFor(() => fileEvents().some(e => e.filePath === 'gone.txt' && e.action === 'delete'), 10000, () => store.flush());
    await new Promise(resolve => setTimeout(resolve, 600));
    expect(fileEvents().filter(e => e.action === 'rename')).toHaveLength(0);
  });

  it('keeps same-size different-content same-directory files as add + delete', async () => {
    await fs.promises.writeFile(path.join(repo, 'aaa.txt'), 'aaaa');
    await waitFor(() => fileEvents().some(e => e.filePath === 'aaa.txt'), 10000, () => store.flush());
    await fs.promises.writeFile(path.join(repo, 'bbb.txt'), 'bbbb');
    await fs.promises.unlink(path.join(repo, 'aaa.txt'));
    await new Promise(resolve => setTimeout(resolve, 1200));
    const relevant = fileEvents().filter(e => ['aaa.txt', 'bbb.txt'].includes(e.filePath ?? ''));
    expect(relevant.filter(e => e.action === 'rename')).toHaveLength(0);
    expect(relevant.some(e => e.filePath === 'aaa.txt' && e.action === 'delete')).toBe(true);
    expect(relevant.some(e => e.filePath === 'bbb.txt' && e.action === 'add')).toBe(true);
  });

  it('rejects and closes a watcher that reports EMFILE during startup', async () => {
    const fake = new EventEmitter() as FSWatcher;
    let closed = false;
    fake.close = async () => { closed = true; };
    const failing = new RepositoryWatcher(repoId, repo, store, undefined, { watcherFactory: () => fake });
    const starting = failing.start();
    setImmediate(() => fake.emit('error', Object.assign(new Error('too many open files'), { code: 'EMFILE' })));
    await expect(starting).rejects.toThrow('too many open files');
    expect(closed).toBe(true);
  });

  it('coalesces same-path add/change notifications within 200ms', async () => {
    const fake = new EventEmitter() as FSWatcher;
    fake.close = async () => undefined;
    const isolatedRoot = await createRepository();
    const other = new RepositoryWatcher(repoId, isolatedRoot, store, undefined, { watcherFactory: () => fake });
    const start = other.start();
    setImmediate(() => fake.emit('ready'));
    await start;
    await fs.promises.writeFile(path.join(isolatedRoot, 'atomic.txt'), 'new content');
    fake.emit('add', 'atomic.txt');
    await new Promise(resolve => setTimeout(resolve, 50));
    fake.emit('change', 'atomic.txt');
    await waitFor(() => fileEvents().some(e => e.filePath === 'atomic.txt' && e.action === 'modify'), 10000, () => store.flush());
    await new Promise(resolve => setTimeout(resolve, 800));
    expect(fileEvents().filter(e => e.filePath === 'atomic.txt')).toHaveLength(1);
    await other.close();
    fs.rmSync(isolatedRoot, { recursive: true, force: true });
  });

  it('normalizes absolute chokidar paths before ignoring git internals', () => {
    expect(shouldIgnore(repo, path.join(repo, '.git'))).toBe(true);
    expect(shouldIgnore(repo, path.join(repo, '.git', 'config'))).toBe(true);
    expect(shouldIgnore(repo, path.join(repo, 'submodule', '.git', 'config'))).toBe(true);
    expect(shouldIgnore(repo, path.join(repo, 'node_modules', 'pkg', 'index.js'))).toBe(true);
    expect(shouldIgnore(repo, path.join(repo, 'src', 'main.ts'))).toBe(false);
  });

  it('applies fixed matcher thresholds in the specified order', () => {
    const base = { path: 'a', size: 5, mtimeMs: 0, dev: 1, ino: 2, firstChunkHash: 'h', isBinary: false };
    expect(matchRename(base, { ...base, path: 'b' })?.reason).toBe('inode');
    expect(matchRename(base, { ...base, path: 'b', ino: 3 })?.reason).toBe('content');
    expect(matchRename(base, { ...base, path: 'b', ino: 3, firstChunkHash: 'different' })).toBeNull();
    expect(matchRename({ ...base, firstChunkHash: null }, { ...base, path: 'b', ino: 3, firstChunkHash: null })?.similarity).toBe(0.9);
    expect(matchRename(base, { ...base, path: 'other/b', ino: 3, firstChunkHash: 'different' })).toBeNull();
  });
});
