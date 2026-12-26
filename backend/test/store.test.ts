import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createStore, newRepoId, temporaryDirectory } from './helpers';

let home: string;
beforeEach(async () => { home = await temporaryDirectory(); });
afterEach(() => { fs.rmSync(home, { recursive: true, force: true }); });
const input = (repoId: string, n: number) => ({ repoId, category: 'file' as const, action: 'add' as const, filePath: `f${n}`, source: 'local-fs' as const, detail: { action: 'add' as const, sizeBytes: n, isBinary: false } });

describe('Event Store', () => {
  it('serializes concurrent writers into gapless global seq and dual writes', async () => {
    const store = createStore(home);
    const repoId = newRepoId();
    const events = await Promise.all(Array.from({ length: 25 }, (_, n) => store.append(input(repoId, n))));
    expect(events.map(event => event.seq)).toEqual(Array.from({ length: 25 }, (_, n) => n + 1));
    const archive = store.archive.readAll();
    expect(archive).toHaveLength(25);
    for (let seq = 1; seq <= 25; seq++) expect(store.database.getEvent(seq)).toEqual(archive[seq - 1]);
    expect(store.query({ repoId, page: 1, pageSize: 200 }).items).toHaveLength(25);
    store.close();
  });

  it('truncates a JSONL half-line and repairs missing SQLite tail on restart', async () => {
    const store = createStore(home);
    const repoId = newRepoId();
    await store.append(input(repoId, 1));
    await store.append(input(repoId, 2));
    await store.append(input(repoId, 3));
    const last = store.database.getEvent(3)!;
    store.database.db.prepare('DELETE FROM events WHERE seq >= 2').run();
    store.close();
    fs.appendFileSync(path.join(home, 'events.jsonl'), '{"id":"partial"');
    const recovered = createStore(home);
    expect(recovered.lastSeq()).toBe(3);
    expect(recovered.database.getEvent(2)?.id).toBeDefined();
    expect(recovered.database.getEvent(3)).toEqual(last);
    const fourth = await recovered.append(input(repoId, 4));
    expect(fourth.seq).toBe(4);
    expect(recovered.archive.readAll()).toHaveLength(4);
    recovered.close();
  });

  it('rebuilds a deleted SQLite index idempotently', async () => {
    const store = createStore(home);
    const repoId = newRepoId();
    for (let n = 0; n < 4; n++) await store.append(input(repoId, n));
    const before = store.archive.readAll();
    store.close();
    fs.rmSync(path.join(home, 'events.db'));
    fs.rmSync(path.join(home, 'events.db-wal'), { force: true });
    fs.rmSync(path.join(home, 'events.db-shm'), { force: true });
    const rebuilt = createStore(home);
    rebuilt.rebuild();
    rebuilt.rebuild();
    expect(rebuilt.query({ repoId, page: 1, pageSize: 200 }).items).toHaveLength(4);
    expect(rebuilt.database.countEvents()).toBe(4);
    expect(rebuilt.database.getEvent(1)).toEqual(before[0]);
    rebuilt.close();
  });

  it('advances the seq high-water mark after JSONL even when SQLite fails', async () => {
    const store = createStore(home);
    const repoId = newRepoId();
    await store.append(input(repoId, 1));
    const original = store.database.insert.bind(store.database);
    let calls = 0;
    store.database.insert = event => { if (++calls === 1) throw new Error('injected SQLite failure'); original(event); };
    const retryInput = { ...input(repoId, 2), id: crypto.randomUUID() };
    await expect(store.append(retryInput)).rejects.toThrow('injected SQLite failure');
    expect(store.lastSeq()).toBe(2);
    await store.append(retryInput);
    expect(store.database.getEvent(2)?.id).toBe(retryInput.id);
    store.database.insert = original;
    const next = await store.append(input(repoId, 3));
    expect(next.seq).toBe(3);
    expect(store.archive.readAll().map(event => event.seq)).toEqual([1, 2, 3]);
    const recovered = createStore(home);
    expect(recovered.database.countEvents()).toBe(3);
    recovered.close();
    store.close();
  });

  it('replaces stale and extra rows on rebuild and preserves a valid unterminated JSONL line', async () => {
    const store = createStore(home);
    const repoId = newRepoId();
    const first = await store.append(input(repoId, 1));
    const stale = await store.append(input(repoId, 2));
    store.close();
    // Remove the final newline only: the complete event must survive recovery.
    const archivePath = path.join(home, 'events.jsonl');
    const data = fs.readFileSync(archivePath, 'utf8');
    fs.writeFileSync(archivePath, data.slice(0, -1));
    const recovered = createStore(home);
    expect(recovered.archive.readAll()).toHaveLength(2);
    expect(fs.readFileSync(archivePath).includes(0)).toBe(false);
    recovered.database.db.prepare('DELETE FROM events WHERE id=?').run(stale.id);
    recovered.database.db.prepare('UPDATE events SET seq=99 WHERE id=?').run(first.id);
    recovered.rebuild();
    expect(recovered.database.countEvents()).toBe(2);
    expect(recovered.database.getEvent(2)).toEqual(stale);
    recovered.close();
    // Empty authority must remove every old index row.
    fs.writeFileSync(archivePath, '');
    const empty = createStore(home);
    empty.database.insert(stale);
    empty.rebuild();
    expect(empty.database.countEvents()).toBe(0);
    expect((await empty.append(input(repoId, 3))).seq).toBe(1);
    empty.close();
    // Startup also treats JSONL as the entire authority, not only as missing-tail repair.
    const staleOnly = createStore(home);
    staleOnly.database.insert(stale);
    staleOnly.close();
    const restarted = createStore(home);
    expect(restarted.database.countEvents()).toBe(1);
    restarted.close();
  });
});
