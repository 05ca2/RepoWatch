import path from 'node:path';
import type { Fingerprint } from './fingerprint';

export interface RenameMatch { similarity: number; reason: 'inode' | 'content' | 'same-directory'; }

/** The fixed, reproducible matching order from the Phase 1 contract. */
export function matchRename(oldFile: Fingerprint, newFile: Fingerprint): RenameMatch | null {
  if (oldFile.dev === newFile.dev && oldFile.ino === newFile.ino && oldFile.ino !== 0) {
    return { similarity: 1, reason: 'inode' };
  }
  if (oldFile.size === newFile.size && oldFile.firstChunkHash !== null && oldFile.firstChunkHash === newFile.firstChunkHash) {
    return { similarity: 1, reason: 'content' };
  }
  if (path.posix.dirname(oldFile.path) === path.posix.dirname(newFile.path) && oldFile.size === newFile.size && oldFile.firstChunkHash === null && newFile.firstChunkHash === null) {
    return { similarity: 0.9, reason: 'same-directory' };
  }
  return null;
}
