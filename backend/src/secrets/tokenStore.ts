/**
 * Token storage abstraction (Phase 9 §3.1): tokens live in the macOS keychain
 * when available, with a 0600 file store as fallback. Nothing here logs,
 * echoes, or passes tokens through process arguments (`security -i` reads the
 * command text from stdin, so tokens never appear in `ps` output).
 */
import fs from 'node:fs';
import { KeychainTokenStore } from './keychainStore';
import { FileTokenStore } from './fileTokenStore';
export interface TokenStore {
  get(account: string): Promise<string | null>;
  set(account: string, value: string): Promise<void>;
  delete(account: string): Promise<void>;
  has(account: string): Promise<boolean>;
  probe(): Promise<boolean>;
}

/** Raised when the keychain itself is unusable (timeout / locked / spawn failure). */
export class TokenStoreUnavailable extends Error {
  constructor(message = 'Token store is unavailable') { super(message); this.name = 'TokenStoreUnavailable'; }
}

export const CREDENTIAL_ACCOUNT_PREFIX = 'credential:';
export const WEBHOOK_SECRET_ACCOUNT = 'webhook-secret';

export function credentialAccount(id: string): string { return `${CREDENTIAL_ACCOUNT_PREFIX}${id}`; }

/**
 * Implementation selection (§3.1): probe() decides keychain vs file fallback.
 * probe() runs a set+get+delete roundtrip inside the timeout; any failure
 * means the keychain is unusable and the 0600 file store takes over.
 */
export async function selectTokenStore(keychain: KeychainTokenStore, file: FileTokenStore): Promise<TokenStore> {
  return (await keychain.probe()) ? keychain : file;
}

/**
 * Defers probe() until the first token operation. A daemon started with an
 * empty config has no legacy tokens to migrate, so probing the login keychain
 * eagerly would touch macOS keychain even for pure read-only/status usage.
 */
export class LazyTokenStore implements TokenStore {
  private chosen?: TokenStore;
  constructor(private readonly keychain: KeychainTokenStore, private readonly file: FileTokenStore) {}
  private async store(): Promise<TokenStore> {
    if (!this.chosen) this.chosen = await selectTokenStore(this.keychain, this.file);
    return this.chosen;
  }
  async get(account: string): Promise<string | null> { return (await this.store()).get(account); }
  async set(account: string, value: string): Promise<void> { return (await this.store()).set(account, value); }
  async delete(account: string): Promise<void> { return (await this.store()).delete(account); }
  async has(account: string): Promise<boolean> { return (await this.store()).has(account); }
  async probe(): Promise<boolean> { return (await this.store()).probe(); }
}

export interface MigrationInput {
  tokens: { account: string; value: string }[];
  keychain: KeychainTokenStore;
  file: FileTokenStore;
  /** Atomic 600 writer over the secret-free config.json. */
  persistConfig: () => void;
  /** Read current config.json as raw text for the .bak snapshot. */
  readConfigText: () => string;
  writeConfigText: (text: string) => void;
  configFile: string;
}

/** Warn line for migration failure — never includes token material. */
export function migrationWarning(reason: string): string {
  return `repo-watch: keychain migration skipped (${reason}); continuing with file token store`;
}

/**
 * Migration (§3.2): probe → set+read-back each token → only then rewrite
 * config.json. Any failure leaves config.json untouched and keeps the file
 * store; a .bak (600) is written before the first mutation.
 */
export async function migrateTokensToKeychain(input: MigrationInput): Promise<{ migrated: boolean; store: TokenStore }> {
  if (!(await input.keychain.probe())) {
    console.warn(migrationWarning('keychain probe failed'));
    return { migrated: false, store: input.file };
  }
  let snapshotTaken = false;
  try {
    // Snapshot before any mutation (600), for a manual escape hatch.
    input.writeConfigText(input.readConfigText());
    try { fs.chmodSync(`${input.configFile}.bak`, 0o600); } catch { /* non-POSIX may not support modes */ }
    snapshotTaken = true;
    for (const { account, value } of input.tokens) {
      await input.keychain.set(account, value); // set() already does read-back verification
    }
    input.persistConfig(); // atomic 600 rewrite without any secret fields
  } catch (error) {
    // Keychain holds partial data, or the config rewrite failed; config.json
    // stays authoritative (writeJsonAtomic is atomic) and we continue with
    // the file store. Warning never includes token material or its length.
    const reason = !snapshotTaken ? 'config snapshot failed'
      : error instanceof TokenStoreUnavailable ? 'keychain write failed'
      : 'keychain verification or config rewrite failed';
    console.warn(migrationWarning(reason));
    return { migrated: false, store: input.file };
  }
  try { fs.unlinkSync(`${input.configFile}.bak`); } catch { /* already gone */ }
  return { migrated: true, store: input.keychain };
}
