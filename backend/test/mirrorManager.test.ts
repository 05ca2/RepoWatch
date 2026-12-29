import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { MirrorManager, resolveGitBin, type CloneArgs } from '../src/mirror/mirrorManager';
import { temporaryDirectory } from './helpers';

let home: string, remoteBare: string, seedRepo: string;

function git(dir: string, args: string[], env: Record<string, string> = {}): void {
  execFileSync('git', ['-C', dir, ...args], { env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env } });
}
function commitFile(repo: string, name: string, content: string, message = 'commit'): void {
  fs.writeFileSync(path.join(repo, name), content);
  git(repo, ['add', '--', name]);
  git(repo, ['commit', '-m', message]);
}

beforeEach(async () => {
  process.env.REPO_WATCH_GIT_BIN = '/usr/bin/git'; // system git 2.15 lacks --filter
  home = await temporaryDirectory();
  // Seed repo → bare "remote" (simulates github.com over file://).
  seedRepo = path.join(home, 'seed');
  fs.mkdirSync(seedRepo, { recursive: true });
  git(seedRepo, ['init']);
  git(seedRepo, ['config', 'user.email', 't@t']);
  git(seedRepo, ['config', 'user.name', 'T']);
  commitFile(seedRepo, 'README.md', '# hello\n');
  remoteBare = path.join(home, 'remote.git');
  execFileSync('git', ['clone', '--bare', seedRepo, remoteBare], { stdio: 'ignore' });
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const manager = (extra: Partial<{ cloneSpy: (invocation: CloneArgs) => void; retryBaseMs: number; runGit: never }> = {}) =>
  new MirrorManager({ controlRoot: home, retryBaseMs: 1, ...extra } as never);

describe('MirrorManager (Phase 10a §3.1)', () => {
  it('clones blob:none with non-interactive env and reaches ready with lastSyncedAt', async () => {
    const invocations: CloneArgs[] = [];
    const manager1 = manager({ cloneSpy: invocation => invocations.push(invocation) });
    const state = await manager1.ensureMirror('repo-1', `file://${remoteBare}`);
    expect(state.status).toBe('ready');
    expect(state.lastSyncedAt).not.toBeNull();
    expect(fs.existsSync(manager1.dirFor('repo-1'))).toBe(true);
    expect(fs.existsSync(path.join(manager1.dirFor('repo-1'), 'README.md'))).toBe(true);
    expect(invocations).toHaveLength(1);
    const { args, env, timeoutMs } = invocations[0];
    expect(args[0]).toBe('clone');
    expect(args).toContain('--filter=blob:none');
    expect(args).toContain('-c');
    expect(args[args.indexOf('-c') + 1]).toBe('credential.helper=');
    expect(env.GIT_TERMINAL_PROMPT).toBe('0'); // no interactive prompt
    expect(timeoutMs).toBe(600_000);
  });

  it('retries 3 times and ends in error with a sanitized message on unreachable remote', async () => {
    const invocations: CloneArgs[] = [];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const manager1 = manager({ cloneSpy: invocation => invocations.push(invocation) });
    const state = await manager1.ensureMirror('repo-2', path.join(home, 'does-not-exist.git'));
    expect(invocations).toHaveLength(3); // exactly 3 attempts
    expect(state.status).toBe('error');
    expect(state.message).toBeTruthy();
    expect(state.message).not.toContain('does-not-exist'); // no URL/paths
    expect(fs.existsSync(manager1.dirFor('repo-2'))).toBe(false); // half-written dir removed
    warn.mockRestore();
  });

  it('classifies a private-repo style failure with the public-only hint', async () => {
    // Fake git that always fails with an auth-style stderr (私有仓场景).
    const fakeGit = path.join(home, 'fake-git');
    fs.writeFileSync(fakeGit, [
      '#!/bin/sh',
      'echo "fatal: could not read from remote repository" >&2',
      'exit 128',
      '',
    ].join('\n'), { mode: 0o755 });
    process.env.REPO_WATCH_GIT_BIN = fakeGit;
    const manager1 = manager();
    const state = await manager1.ensureMirror('repo-3', `file://${remoteBare}`);
    expect(state.status).toBe('error');
    expect(state.message).toBe('镜像仅支持公开仓库（私有仓库无法匿名克隆）');
    process.env.REPO_WATCH_GIT_BIN = '/usr/bin/git';
  });

  it('pulls fast-forward after a new remote commit and refreshes lastSyncedAt', async () => {
    const manager1 = manager();
    await manager1.ensureMirror('repo-4', `file://${remoteBare}`);
    const before = manager1.status('repo-4').lastSyncedAt;
    await new Promise(resolve => setTimeout(resolve, 5));
    // Push a new commit to the bare remote.
    commitFile(seedRepo, 'new.txt', 'new content', 'second');
    git(seedRepo, ['push', remoteBare, 'HEAD']);
    const state = await manager1.pull('repo-4');
    expect(state.status).toBe('ready');
    expect(state.lastSyncedAt).not.toBe(before);
    expect(fs.readFileSync(path.join(manager1.dirFor('repo-4'), 'new.txt'), 'utf8')).toBe('new content');
  });

  it('keeps ready status (never error) when pull fails on divergence', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const manager1 = manager();
    await manager1.ensureMirror('repo-5', `file://${remoteBare}`);
    // Force divergence: rewrite remote history.
    commitFile(seedRepo, 'README.md', 'rewritten\n', 'rewrite');
    git(seedRepo, ['commit', '--amend', '-m', 'amended']);
    git(seedRepo, ['push', '--force', remoteBare, 'HEAD']);
    const state = await manager1.pull('repo-5');
    expect(state.status).toBe('ready'); // pull failure never marks error
    warn.mockRestore();
  });

  it('sync(): 202-style idempotency — same-tick re-call does NOT queue a second clone', async () => {
    const invocations: CloneArgs[] = [];
    const manager1 = manager({ cloneSpy: invocation => invocations.push(invocation) });
    const first = manager1.sync('repo-6', `file://${remoteBare}`);
    expect(first.status).toBe('syncing');
    const second = manager1.sync('repo-6', `file://${remoteBare}`);
    expect(second.status).toBe('syncing'); // idempotent, no queue, no error
    await vi.waitFor(() => expect(manager1.status('repo-6').status).toBe('ready'));
    // 【3】exactly one clone happened: the second sync must not queue a re-clone
    // (which would rmSync the fresh mirror and clone again).
    expect(invocations).toHaveLength(1);
  });

  it('pull() during an in-flight clone never marks the mirror ready (no premature ready)', async () => {
    const manager1 = manager();
    const clone = manager1.ensureMirror('repo-pull', `file://${remoteBare}`); // in flight
    expect(manager1.status('repo-pull').status).toBe('syncing');
    const pulled = await manager1.pull('repo-pull'); // first poll success path
    expect(pulled.status).toBe('syncing'); // NOT prematurely ready
    expect(pulled.lastSyncedAt).toBeNull();
    await clone;
    expect(manager1.status('repo-pull').status).toBe('ready');
  });

  it('sync() on error-state repo re-clones (clears error via ensureMirror)', async () => {
    const manager1 = manager();
    await manager1.ensureMirror('repo-7', path.join(home, 'missing.git'));
    expect(manager1.status('repo-7').status).toBe('error');
    const state = manager1.sync('repo-7', `file://${remoteBare}`);
    expect(state.status).toBe('syncing');
    await vi.waitFor(() => expect(manager1.status('repo-7').status).toBe('ready'));
  });

  it('pull on a never-initialized mirror is a no-op returning the current state', async () => {
    const manager1 = manager();
    const state = await manager1.pull('repo-8'); // never cloned
    expect(state.status).toBe('error');
    expect(fs.existsSync(manager1.dirFor('repo-8'))).toBe(false);
  });

  it('falls back to a plain clone when git rejects --filter=blob:none (ancient git)', async () => {
    // Fake git: blob:none → "unknown option", plain clone → works.
    const fakeGit = path.join(home, 'ancient-git');
    fs.writeFileSync(fakeGit, [
      '#!/bin/sh',
      'for arg in "$@"; do',
      '  if [ "$arg" = "--filter=blob:none" ]; then',
      "    echo 'error: unknown option filter=blob:none' >&2",
      '    exit 129',
      '  fi',
      'done',
      'exec /usr/bin/git "$@"',
      '',
    ].join('\n'), { mode: 0o755 });
    process.env.REPO_WATCH_GIT_BIN = fakeGit;
    const invocations: CloneArgs[] = [];
    const manager1 = manager({ cloneSpy: invocation => invocations.push(invocation) });
    const state = await manager1.ensureMirror('repo-ancient', `file://${remoteBare}`);
    expect(state.status).toBe('ready'); // fallback clone succeeds
    expect(fs.existsSync(path.join(manager1.dirFor('repo-ancient'), 'README.md'))).toBe(true);
    expect(invocations[0].args).toContain('--filter=blob:none');
    expect(invocations[invocations.length - 1].args).not.toContain('--filter=blob:none'); // fallback dropped the option
  });

  it('resolveGitBin picks the first git ≥ 2.19 from the candidates', () => {
    const probe = (bin: string): string | null => ({ 'git': 'git version 2.15.0', '/usr/bin/git': 'git version 2.50.1' }[bin] ?? null);
    expect(resolveGitBin(['git', '/usr/bin/git'], probe)).toBe('/usr/bin/git');
    expect(resolveGitBin(['/opt/homebrew/bin/git'], probe)).toBeNull(); // none qualifies
    expect(resolveGitBin(['/usr/bin/git'], bin => bin === '/usr/bin/git' ? 'git version 2.19.0' : null)).toBe('/usr/bin/git'); // boundary 2.19
    expect(resolveGitBin(['/usr/bin/git'], bin => bin === '/usr/bin/git' ? 'git version 2.18.9' : null)).toBeNull();
  });

  it('daemon restart adopts an intact on-disk mirror instead of re-cloning', async () => {
    const first = manager();
    await first.ensureMirror('repo-restart', `file://${remoteBare}`);
    expect(first.status('repo-restart').status).toBe('ready');
    // "Restart": a brand-new manager over the same controlRoot (empty state map).
    const restarted = manager();
    expect(restarted.status('repo-restart').status).toBe('error'); // not initialized
    const state = await restarted.ensureMirror('repo-restart', `file://${remoteBare}`);
    expect(state.status).toBe('ready');
    expect(fs.existsSync(path.join(restarted.dirFor('repo-restart'), 'README.md'))).toBe(true);
  });
});
