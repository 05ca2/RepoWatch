import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { GitPoller } from '../src/git/gitPoller';
import { commitFile, createRepository, createStore, newRepoId, temporaryDirectory } from './helpers';
import { git } from '../src/git/exec';
import type { EventStore } from '../src/store/eventStore';

let local: string, remote: string, home: string, store: EventStore, poller: GitPoller, repoId: string;
const gitEvents = () => store.query({ repoId, page: 1, pageSize: 200 }).items;
beforeEach(async () => {
  local = await createRepository();
  remote = await temporaryDirectory();
  home = await temporaryDirectory();
  repoId = newRepoId();
  await git(remote, ['init', '--bare']);
  await commitFile(local, 'README.md', 'base', 'base');
  await git(local, ['remote', 'add', 'origin', remote]);
  await git(local, ['push', '-u', 'origin', 'main']);
  store = createStore(home);
  poller = new GitPoller(repoId, local, store, store.database, 30_000);
});
afterEach(async () => {
  await poller.stop();
  store.close();
  for (const directory of [local, remote, home]) fs.rmSync(directory, { recursive: true, force: true });
});

describe('git poller', () => {
  it('establishes a baseline without replaying history, then detects commits/branches/tags', async () => {
    await git(local, ['branch', 'historic']);
    await git(local, ['tag', 'v-historic']);
    await poller.initialize();
    expect(gitEvents()).toHaveLength(0);
    const hash = await commitFile(local, 'next.txt', 'next', 'new commit');
    await git(local, ['branch', 'feature']);
    await git(local, ['tag', 'v1']);
    await poller.poll();
    const events = gitEvents();
    expect(events.filter(e => e.action === 'commit')).toHaveLength(1);
    expect(events.find(e => e.action === 'commit')?.detail).toMatchObject({ commitHash: hash, message: 'new commit', author: 'Test', branch: 'main', filesChanged: 1, insertions: 1, deletions: 0 });
    expect(events.find(e => e.action === 'branch')?.detail).toMatchObject({ refName: 'feature', op: 'create' });
    expect(events.find(e => e.action === 'tag')?.detail).toMatchObject({ refName: 'v1', op: 'create' });
    expect(events.some(e => e.detail.action === 'branch' && e.detail.refName === 'historic')).toBe(false);
    await poller.poll();
    expect(gitEvents()).toHaveLength(3);
    await git(local, ['branch', '-D', 'feature']);
    await git(local, ['tag', '-d', 'v1']);
    await poller.poll();
    expect(gitEvents().filter(e => e.detail.action === 'branch' && e.detail.op === 'delete')).toHaveLength(1);
    expect(gitEvents().filter(e => e.detail.action === 'tag' && e.detail.op === 'delete')).toHaveLength(1);
  });

  it('records remote fetch as fetch, not push', async () => {
    await poller.initialize();
    const other = await createRepository();
    await git(other, ['remote', 'add', 'origin', remote]);
    await git(other, ['pull', 'origin', 'main']);
    await git(other, ['branch', '-M', 'main']);
    await commitFile(other, 'remote.txt', 'remote', 'remote commit');
    await git(other, ['push', 'origin', 'main']);
    await git(local, ['fetch', 'origin']);
    await poller.poll();
    const relevant = gitEvents().filter(e => ['push', 'fetch'].includes(e.action));
    expect(relevant).toHaveLength(1);
    expect(relevant[0].action).toBe('fetch');
    expect(relevant[0].detail).toMatchObject({ action: 'fetch', branch: 'main' });
    fs.rmSync(other, { recursive: true, force: true });
  });

  it('detects update-by-push with correct from/to even if HEAD advanced after push', async () => {
    await poller.initialize();
    const pushed = await commitFile(local, 'pushed.txt', 'pushed', 'pushed commit');
    const previous = (await git(local, ['rev-parse', 'HEAD~1'])).stdout.trim();
    await git(local, ['push', 'origin', 'main']);
    await commitFile(local, 'after.txt', 'after', 'not pushed yet');
    await poller.poll();
    const pushes = gitEvents().filter(e => e.action === 'push');
    expect(pushes).toHaveLength(1);
    expect(pushes[0].detail).toMatchObject({ action: 'push', branch: 'main', fromHash: previous, toHash: pushed, commitCount: 1 });
    await poller.poll();
    expect(gitEvents().filter(e => e.action === 'push')).toHaveLength(1);
  });

  it('emits every update-by-push between polls without duplicates', async () => {
    await poller.initialize();
    const first = await commitFile(local, 'one.txt', 'one', 'one');
    await git(local, ['push', 'origin', 'main']);
    const second = await commitFile(local, 'two.txt', 'two', 'two');
    await git(local, ['push', 'origin', 'main']);
    await poller.poll();
    const pushes = gitEvents().filter(e => e.action === 'push');
    expect(pushes.map(e => e.detail.action === 'push' && e.detail.toHash)).toEqual([second, first]);
    await poller.poll();
    expect(gitEvents().filter(e => e.action === 'push')).toHaveLength(2);
  });

  it('validates a non-current local feature branch when pushing origin/feature', async () => {
    await poller.initialize();
    await git(local, ['checkout', '-b', 'feature']);
    const hash = await commitFile(local, 'feature.txt', 'feature', 'feature commit');
    await git(local, ['push', '-u', 'origin', 'feature']);
    await git(local, ['checkout', 'main']);
    await poller.poll();
    const push = gitEvents().find(e => e.action === 'push');
    expect(push?.detail).toMatchObject({ action: 'push', branch: 'feature', toHash: hash });
  });

  it('does not duplicate a committed event when checkpoint persistence fails', async () => {
    await poller.initialize();
    const hash = await commitFile(local, 'retry.txt', 'retry', 'retry commit');
    const save = store.database.saveState.bind(store.database);
    let failed = false;
    store.database.saveState = (id, state) => {
      if (!failed && 'headCommit' in state && state.headCommit === hash) {
        failed = true;
        throw new Error('injected checkpoint failure');
      }
      save(id, state);
    };
    await expect(poller.poll()).rejects.toThrow('injected checkpoint failure');
    store.database.saveState = save;
    await poller.poll();
    expect(gitEvents().filter(e => e.action === 'commit' && e.detail.action === 'commit' && e.detail.commitHash === hash)).toHaveLength(1);
  });
});
