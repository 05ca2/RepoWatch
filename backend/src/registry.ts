import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { RepositorySchema, type RegisterLocalRepository, type Repository } from '@repo-watch/shared';
import { assertSafePath, controlPaths, readJson, writeJsonAtomic } from './config';
import { AppDatabase } from './store/db';
import { isGitRepository } from './git/exec';

export class Registry {
  constructor(private readonly database: AppDatabase, private readonly configFile = controlPaths().config) {
    const config = readJson<{ repositories?: Repository[] } | Repository[]>(this.configFile, []);
    for (const repo of Array.isArray(config) ? config : config.repositories ?? []) this.database.saveRepo(repo);
  }
  list(includeArchived = false): Repository[] {
    return this.database.listRepos().filter(repo => includeArchived || !repo.archived);
  }
  get(id: string): Repository | undefined { return this.database.getRepo(id); }

  async registerLocal(input: RegisterLocalRepository): Promise<{ repository: Repository; restored: boolean }> {
    if (input.type !== 'local') throw new Error('Only local registration is available');
    assertSafePath(input.path);
    if (!path.isAbsolute(input.path)) throw new Error('VALIDATION_FAILED');
    let normalized: string;
    try { normalized = await fs.promises.realpath(input.path); }
    catch { throw new Error('VALIDATION_FAILED'); }
    const stat = await fs.promises.stat(normalized);
    if (!stat.isDirectory()) throw new Error('VALIDATION_FAILED');
    try { await fs.promises.access(normalized, fs.constants.R_OK); }
    catch { throw new Error('VALIDATION_FAILED'); }
    const existing = this.list(true).find(repo => repo.path === normalized);
    if (existing && !existing.archived) throw new Error('REPO_ALREADY_EXISTS');
    const repository: Repository = existing ?? {
      id: randomUUID(), name: path.basename(normalized), type: 'local', path: normalized,
      isGit: await isGitRepository(normalized), archived: false,
      watchOptions: { fsWatch: true, gitPoll: true, cloudPoll: false, ...input.watchOptions },
      createdAt: new Date().toISOString(), lastSyncedAt: null,
    };
    repository.archived = false;
    repository.lastSyncedAt = null;
    repository.watchOptions = { ...repository.watchOptions, ...input.watchOptions };
    this.save(repository);
    return { repository: RepositorySchema.parse(repository), restored: Boolean(existing) };
  }

  async registerCloud(input: { type: 'github' | 'gitlab'; remoteUrl: string; credentialId: string }): Promise<{ repository: Repository; restored: boolean }> {
    let url: URL;
    try { url = new URL(input.remoteUrl); }
    catch { throw new Error('VALIDATION_FAILED'); }
    const hostname = url.hostname.toLowerCase().replace(/^www\./, '');
    const expected = input.type === 'github' ? 'github.com' : 'gitlab.com';
    if (url.protocol !== 'https:' || hostname !== expected || url.username || url.password || url.search || url.hash) throw new Error('PATH_NOT_ALLOWED');
    const match = /^\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(url.pathname);
    // spec 3.0/§6: GitLab subgroups are out of scope → 422 VALIDATION_FAILED.
    if (!match) throw new Error('CLOUD_SUBGROUP_NOT_SUPPORTED');
    if (!/^[A-Za-z0-9_.-]+$/.test(match[1]) || !/^[A-Za-z0-9_.-]+$/.test(match[2])) throw new Error('VALIDATION_FAILED');
    const normalizedUrl = `https://${expected}/${match[1]}/${match[2]}`;
    const existing = this.list(true).find(repo => repo.remoteUrl === normalizedUrl);
    if (existing && !existing.archived) throw new Error('REPO_ALREADY_EXISTS');
    const repository: Repository = existing ?? {
      id: randomUUID(), name: `${match[1]}/${match[2]}`, type: input.type, remoteUrl: normalizedUrl,
      cloudId: `${match[1]}/${match[2]}`, isGit: true, archived: false,
      watchOptions: { fsWatch: false, gitPoll: false, cloudPoll: true }, createdAt: new Date().toISOString(), lastSyncedAt: null,
    };
    repository.archived = false; repository.lastSyncedAt = null;
    this.save(repository);
    return { repository, restored: Boolean(existing) };
  }

  async scan(parentPath: string): Promise<{ found: { path: string; name: string }[]; registered: Repository[] }> {
    assertSafePath(parentPath);
    if (!path.isAbsolute(parentPath)) throw new Error('VALIDATION_FAILED');
    let root: string;
    try { root = await fs.promises.realpath(parentPath); }
    catch { throw new Error('VALIDATION_FAILED'); }
    // spec 3.3: a non-existent or non-directory parentPath is a 400, never 404/500.
    if (!(await fs.promises.stat(root)).isDirectory()) throw new Error('VALIDATION_FAILED');
    const found: { path: string; name: string }[] = [];
    const registered: Repository[] = [];
    for (const entry of await fs.promises.readdir(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === '.git' || entry.name === 'node_modules') continue;
      const candidate = await fs.promises.realpath(path.join(root, entry.name));
      if (!(await isGitRepository(candidate))) continue;
      found.push({ path: candidate, name: entry.name });
      try { registered.push((await this.registerLocal({ type: 'local', path: candidate })).repository); }
      catch (error) { if ((error as Error).message !== 'REPO_ALREADY_EXISTS') throw error; }
    }
    return { found, registered };
  }

  archive(id: string): void {
    const repository = this.get(id);
    if (!repository) throw new Error('REPO_NOT_FOUND');
    repository.archived = true;
    this.save(repository);
  }
  touch(id: string): void {
    const repository = this.get(id);
    if (!repository) return;
    repository.lastSyncedAt = new Date().toISOString();
    this.save(repository);
  }
  private save(repository: Repository): void {
    RepositorySchema.parse(repository);
    this.database.saveRepo(repository);
    const config = readJson<{ repositories?: Repository[] } | Repository[]>(this.configFile, []);
    const other = Array.isArray(config) ? {} : Object.fromEntries(Object.entries(config).filter(([key]) => key !== 'repositories'));
    writeJsonAtomic(this.configFile, { ...other, repositories: this.database.listRepos() });
  }
}
