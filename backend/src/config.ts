import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface ControlPaths { root: string; events: string; database: string; fingerprintDatabase: string; config: string; pid: string; }

export function controlPaths(root = process.env.REPO_WATCH_HOME || path.join(os.homedir(), '.repository-control')): ControlPaths {
  return {
    root,
    events: path.join(root, 'events.jsonl'),
    database: path.join(root, 'events.db'),
    fingerprintDatabase: path.join(root, 'fp-cache.db'),
    config: path.join(root, 'config.json'),
    pid: path.join(root, 'repo-watch.pid'),
  };
}

export function ensureControlDirectory(root = controlPaths().root): ControlPaths {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(root, 0o700); } catch { /* non-POSIX filesystems may not support modes */ }
  return controlPaths(root);
}

export function readJson<T>(file: string, fallback: T): T {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) as T; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback; throw error; }
}

export function writeJsonAtomic(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  const fd = fs.openSync(temporary, 'w', 0o600);
  try {
    fs.writeFileSync(fd, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  try { fs.chmodSync(temporary, 0o600); } catch { /* see above */ }
  fs.renameSync(temporary, file);
}

export function assertSafePath(value: string): void {
  // A path safety violation is always 422, never a 500.
  if (/\0|[\u0000-\u001f\u007f]/.test(value)) throw new Error('PATH_NOT_ALLOWED');
}
