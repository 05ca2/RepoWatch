import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { git } from '../src/git/exec';
import { AppDatabase } from '../src/store/db';
import { EventStore } from '../src/store/eventStore';

export async function temporaryDirectory(prefix = 'repo-watch-test-'): Promise<string> {
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), prefix));
  await fs.promises.mkdir(directory, { recursive: true });
  return fs.promises.realpath(directory);
}
export async function createRepository(): Promise<string> {
  const root = await temporaryDirectory();
  await git(root, ['init']);
  await git(root, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
  await git(root, ['config', 'user.email', 'test@example.com']);
  await git(root, ['config', 'user.name', 'Test']);
  await git(root, ['config', 'core.logAllRefUpdates', 'true']);
  return root;
}
export async function commitFile(repo: string, name: string, content: string, message = 'test commit'): Promise<string> {
  await fs.promises.writeFile(path.join(repo, name), content);
  await git(repo, ['add', '--', name]);
  await git(repo, ['commit', '-m', message]);
  return (await git(repo, ['rev-parse', 'HEAD'])).stdout.trim();
}
export function createStore(home: string): EventStore {
  return new EventStore(new AppDatabase(path.join(home, 'events.db')), path.join(home, 'events.jsonl'));
}
export function newRepoId(): string { return randomUUID(); }
export async function waitFor(predicate: () => boolean | Promise<boolean>, timeout = 10000, beforeCheck?: () => Promise<void>): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    await beforeCheck?.();
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  await beforeCheck?.();
  if (await predicate()) return;
  throw new Error('Timed out waiting for condition');
}
