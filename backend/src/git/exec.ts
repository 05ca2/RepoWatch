import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface GitResult { stdout: string; stderr: string; code: number; }
export interface GitBufferResult { stdout: Buffer; stderr: Buffer; code: number; }

export async function gitBuffer(repoPath: string, args: string[]): Promise<Buffer> {
  for (const arg of args) if (/\0|[\r\n]/.test(arg)) throw new Error('Invalid NUL/control character in git argument');
  return new Promise((resolve, reject) => {
    const child = spawn('git', ['-C', repoPath, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    const stdout: Buffer[] = [], stderr: Buffer[] = [];
    child.stdout.on('data', data => stdout.push(data));
    child.stderr.on('data', data => stderr.push(data));
    child.once('error', reject);
    child.once('close', code => code === 0 ? resolve(Buffer.concat(stdout)) : reject(new Error(`git ${args[0]} failed: ${Buffer.concat(stderr).toString('utf8').trim()}`)));
  });
}

/** All git invocations use an argument array, never a shell command. */
export async function git(repoPath: string, args: string[], options: { allowFailure?: boolean } = {}): Promise<GitResult> {
  for (const arg of args) {
    if (/\0|[\r\n]/.test(arg)) throw new Error('Invalid NUL/control character in git argument');
  }
  try {
    const { stdout, stderr } = await execFileAsync('git', ['-C', repoPath, ...args], {
      encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, windowsHide: true,
    });
    return { stdout, stderr, code: 0 };
  } catch (error: unknown) {
    const failure = error as { stdout?: string; stderr?: string; code?: number };
    if (!options.allowFailure) throw new Error(`git ${args[0] ?? ''} failed: ${(failure.stderr ?? '').trim()}`);
    return { stdout: failure.stdout ?? '', stderr: failure.stderr ?? '', code: failure.code ?? 1 };
  }
}

export async function isGitRepository(path: string): Promise<boolean> {
  const result = await git(path, ['rev-parse', '--is-inside-work-tree'], { allowFailure: true });
  return result.code === 0 && result.stdout.trim() === 'true';
}

export async function hasHead(repoPath: string): Promise<boolean> {
  return (await git(repoPath, ['rev-parse', '--verify', 'HEAD'], { allowFailure: true })).code === 0;
}

export async function head(repoPath: string): Promise<string | null> {
  const result = await git(repoPath, ['rev-parse', 'HEAD'], { allowFailure: true });
  return result.code === 0 ? result.stdout.trim() : null;
}

export function spawnGit(repoPath: string, args: string[]) {
  return spawn('git', ['-C', repoPath, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
}
