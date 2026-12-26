import fs from 'node:fs';
import path from 'node:path';
import { FileEntry, PREVIEW_LIMIT_BYTES } from '@repo-watch/shared';
import { validateRelativePath } from '../http/pathSafety';

export function previewMime(filePath: string): string | null {
  const ext = path.extname(filePath).toLowerCase();
  if (['.png'].includes(ext)) return 'image/png';
  if (['.jpg', '.jpeg'].includes(ext)) return 'image/jpeg';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.pdf') return 'application/pdf';
  if (['.svg', '.html', '.htm', '.txt', '.md', '.json', '.js', '.jsx', '.ts', '.tsx', '.css', '.xml', '.yml', '.yaml', '.toml', '.py', '.go', '.rs', '.java', '.c', '.h', '.cpp', '.sh', '.sql', '.csv', '.log'].includes(ext) || !ext) return ext === '.svg' ? null : 'text/plain; charset=utf-8';
  return null;
}

export function isGitInternal(realRoot: string, realTarget: string): boolean {
  const relative = path.relative(realRoot, realTarget);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return false;
  return relative.split(path.sep).some(segment => segment.toLowerCase() === '.git');
}

export async function safeRealPath(root: string, requested = '', allowMissingLeaf = false): Promise<string> {
  const relative = validateRelativePath(requested || '.');
  const realRoot = await fs.promises.realpath(root);
  const target = path.resolve(realRoot, relative === '.' ? '' : relative);
  let realTarget: string;
  try { realTarget = await fs.promises.realpath(target); }
  catch (error) {
    if (!allowMissingLeaf) throw error;
    realTarget = target;
  }
  if (realTarget !== realRoot && !realTarget.startsWith(`${realRoot}${path.sep}`)) throw new Error('PATH_NOT_ALLOWED');
  // Second line of defence: the resolved path may reach .git through a symlink
  // or a case variant that the lexical check cannot see.
  if (isGitInternal(realRoot, realTarget)) throw new Error('PATH_NOT_ALLOWED');
  return realTarget;
}

export async function listFiles(root: string, requested = ''): Promise<FileEntry[]> {
  const directory = await safeRealPath(root, requested);
  const stat = await fs.promises.stat(directory);
  if (!stat.isDirectory()) throw new Error('PATH_NOT_FOUND');
  const entries: FileEntry[] = [];
  for (const entry of await fs.promises.readdir(directory, { withFileTypes: true })) {
    if (entry.name.toLowerCase() === '.git') continue;
    const full = path.join(directory, entry.name);
    // Never expose an entry whose real path lands inside .git (symlink or case variant).
    let insideGit = false;
    try { insideGit = isGitInternal(directory, await fs.promises.realpath(full)); } catch { insideGit = false; }
    if (insideGit) continue;
    const stat = await fs.promises.lstat(full);
    const relative = path.relative(root, full).split(path.sep).join('/');
    const type = entry.isDirectory() ? 'dir' : 'file';
    entries.push({ path: relative, name: entry.name, type, size: type === 'dir' ? 0 : stat.size, modifiedAt: stat.mtime.toISOString(), previewable: type === 'file' && stat.size <= PREVIEW_LIMIT_BYTES && previewMime(entry.name) !== null });
  }
  return entries.sort((a, b) => a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1);
}

export async function openFile(root: string, requested: string, preview: boolean): Promise<{ path: string; stat: fs.Stats; mime: string | null }> {
  const filename = await safeRealPath(root, requested);
  const stat = await fs.promises.stat(filename);
  if (!stat.isFile()) throw new Error('PATH_NOT_FOUND');
  const mime = previewMime(filename);
  if (preview) {
    if (stat.size > PREVIEW_LIMIT_BYTES) throw new Error('FILE_TOO_LARGE');
    if (!mime) throw new Error('NOT_PREVIEWABLE');
  }
  return { path: filename, stat, mime };
}
