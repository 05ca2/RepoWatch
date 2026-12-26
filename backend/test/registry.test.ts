import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { AppDatabase } from '../src/store/db';
import { Registry } from '../src/registry';
import { controlPaths } from '../src/config';
import { createRepository, temporaryDirectory } from './helpers';

describe('registry and config security', () => {
  it('realpaths local registration, supports archive/restore and atomic config', async () => {
    const repo = await createRepository();
    const home = await temporaryDirectory();
    const db = new AppDatabase(path.join(home, 'events.db'));
    const registry = new Registry(db, controlPaths(home).config);
    const { repository, restored } = await registry.registerLocal({ type: 'local', path: repo });
    expect(repository.path).toBe(await fs.promises.realpath(repo));
    expect(repository.isGit).toBe(true);
    expect(restored).toBe(false);
    expect(fs.statSync(controlPaths(home).config).mode & 0o777).toBe(0o600);
    await expect(registry.registerLocal({ type: 'local', path: repo })).rejects.toThrow('REPO_ALREADY_EXISTS');
    registry.archive(repository.id);
    expect(registry.list()).toHaveLength(0);
    expect((await registry.registerLocal({ type: 'local', path: repo })).restored).toBe(true);
    db.close();
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  });
});
