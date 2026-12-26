import type { Fingerprint } from './fingerprint';

/** Narrow persistence boundary: fingerprints never depend on the event index. */
export interface FingerprintStore {
  listFingerprints(repoId: string): { path: string; data: unknown }[];
  saveFingerprint(repoId: string, filePath: string, data: Fingerprint): void;
  deleteFingerprint(repoId: string, filePath: string): void;
}
