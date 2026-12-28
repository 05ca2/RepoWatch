import fs from 'node:fs';
import path from 'node:path';
import { readJson, writeJsonAtomic } from '../config';
import { WEBHOOK_SECRET_ACCOUNT } from './tokenStore';
import { TokenStore, TokenStoreUnavailable } from './tokenStore';

/**
 * 0600 file fallback when the keychain is unavailable (Phase 9 §3.1). One
 * JSON file inside the control directory; tokens stay out of config.json,
 * which becomes secret-free in this phase.
 */
export class FileTokenStore implements TokenStore {
  private readonly file: string;
  constructor(controlRoot: string, private readonly legacyConfigFile?: string) {
    this.file = path.join(controlRoot, 'tokens.json');
    fs.mkdirSync(controlRoot, { recursive: true, mode: 0o700 });
  }

  /** Pre-migration config.json remains authoritative if keychain migration fails. */
  private legacyGet(account: string): string | null {
    if (!this.legacyConfigFile) return null;
    const config = readJson<{ credentials?: { id: string; token?: string }[]; webhookSecret?: string }>(this.legacyConfigFile, {});
    if (account === WEBHOOK_SECRET_ACCOUNT) return typeof config.webhookSecret === 'string' ? config.webhookSecret : null;
    if (account.startsWith('credential:')) {
      const id = account.slice('credential:'.length);
      return config.credentials?.find(entry => entry.id === id && typeof entry.token === 'string')?.token ?? null;
    }
    return null;
  }

  private read(): Record<string, string> {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
      return Object.fromEntries(Object.entries(parsed as Record<string, unknown>).map(([key, value]) => [key, String(value)]));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
      // A corrupt store must not silently look empty on get(); writes repair it.
      throw new TokenStoreUnavailable('token file is unreadable');
    }
  }

  private write(tokens: Record<string, string>): void {
    writeJsonAtomic(this.file, tokens);
  }

  async get(account: string): Promise<string | null> {
    return this.read()[account] ?? this.legacyGet(account);
  }

  async set(account: string, value: string): Promise<void> {
    this.write({ ...this.read(), [account]: value });
    const readBack = await this.get(account);
    if (readBack !== value) throw new Error('TOKEN_VERIFY_FAILED');
  }

  async delete(account: string): Promise<void> {
    // Erase any legacy config.json copy too, so deletion is effective.
    if (this.legacyGet(account) !== null && this.legacyConfigFile) {
      const config = readJson<Record<string, unknown>>(this.legacyConfigFile, {});
      if (account === WEBHOOK_SECRET_ACCOUNT) delete config.webhookSecret;
      else if (Array.isArray(config.credentials)) {
        const id = account.slice('credential:'.length);
        config.credentials = (config.credentials as { id: string }[]).filter(entry => entry.id !== id);
      }
      writeJsonAtomic(this.legacyConfigFile, config);
    }
    const tokens = this.read();
    delete tokens[account];
    this.write(tokens);
  }

  async has(account: string): Promise<boolean> {
    return (await this.get(account)) !== null;
  }

  /** The file store is always writable unless the disk intervenes. */
  async probe(): Promise<boolean> {
    try {
      await this.set('probe', 'probe-value');
      await this.delete('probe');
      return true;
    } catch {
      return false;
    }
  }
}
