import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FingerprintStore } from './fingerprintStore';

export const MAX_FINGERPRINT_SIZE = 50 * 1024 * 1024;
export interface Fingerprint { path: string; size: number; mtimeMs: number; dev: number; ino: number; firstChunkHash: string | null; isBinary: boolean; }

export async function fingerprintFile(absolutePath: string, relativePath: string): Promise<Fingerprint | null> {
  let handle: fs.promises.FileHandle | undefined;
  try {
    handle = await fs.promises.open(absolutePath, 'r');
    const stat = await handle.stat();
    if (!stat.isFile()) return null;
    const length = Math.min(stat.size, 64 * 1024);
    const buffer = Buffer.alloc(length);
    if (length) await handle.read(buffer, 0, length, 0);
    return {
      path: relativePath,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      dev: stat.dev,
      ino: stat.ino,
      firstChunkHash: stat.size <= MAX_FINGERPRINT_SIZE ? createHash('sha1').update(buffer).digest('hex') : null,
      isBinary: buffer.subarray(0, 8000).includes(0),
    };
  } catch { return null; }
  finally { await handle?.close(); }
}

export class FingerprintCache {
  private values = new Map<string, Fingerprint>();
  constructor(private readonly repoId: string, private readonly database?: FingerprintStore) {
    if (database) for (const row of database.listFingerprints(repoId)) this.values.set(row.path, row.data as Fingerprint);
  }
  get(relativePath: string): Fingerprint | undefined { return this.values.get(relativePath); }
  take(relativePath: string): Fingerprint | undefined {
    const result = this.values.get(relativePath);
    this.values.delete(relativePath);
    this.database?.deleteFingerprint(this.repoId, relativePath);
    return result;
  }
  set(fingerprint: Fingerprint): void {
    this.values.set(fingerprint.path, fingerprint);
    this.database?.saveFingerprint(this.repoId, fingerprint.path, fingerprint);
  }
  static relative(root: string, absolute: string): string {
    return path.relative(root, absolute).split(path.sep).join('/');
  }
}
