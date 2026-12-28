import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { readJson, writeJsonAtomic } from '../config';
import { credentialAccount, TokenStore } from '../secrets/tokenStore';

// Phase 9 §3.2: credentials rows no longer carry the token; it lives in the
// TokenStore (keychain when available, 0600 file fallback).
const CredentialSchema = z.object({
  id: z.string().uuid(), platform: z.enum(['github', 'gitlab']),
  scopes: z.array(z.string()).default([]), createdAt: z.string().datetime(),
});
export type CloudCredential = z.infer<typeof CredentialSchema>;
export type CloudCredentialMeta = CloudCredential;
export interface StoredConfig { repositories?: unknown[]; credentials?: unknown[]; }

export class CredentialStore {
  constructor(private readonly configFile: string, private tokens: TokenStore) {}
  /** Called after the daemon start path selects / migrates the token store. */
  setTokenStore(tokens: TokenStore): void { this.tokens = tokens; }
  private read(): CloudCredential[] {
    const config = readJson<StoredConfig>(this.configFile, {});
    return (config.credentials ?? []).map(value => CredentialSchema.parse(value));
  }
  private write(credentials: CloudCredential[]): void {
    const config = readJson<StoredConfig>(this.configFile, {});
    writeJsonAtomic(this.configFile, { ...config, credentials });
  }

  async list(): Promise<CloudCredentialMeta[]> {
    return this.read();
  }
  async has(id: string): Promise<boolean> {
    return this.read().some(credential => credential.id === id);
  }
  async platformOf(id: string): Promise<'github' | 'gitlab' | undefined> {
    return this.read().find(credential => credential.id === id)?.platform;
  }
  /** In-process only: the token never leaves the backend process. */
  async getTokenForPlatform(platform: 'github' | 'gitlab'): Promise<string | null> {
    const credential = this.read().find(entry => entry.platform === platform);
    if (!credential) return null;
    return this.tokens.get(credentialAccount(credential.id));
  }
  async create(platform: 'github' | 'gitlab', token: string): Promise<CloudCredentialMeta> {
    const credentials = this.read();
    if (credentials.some(credential => credential.platform === platform)) throw new Error('CREDENTIAL_EXISTS');
    const credential: CloudCredential = { id: randomUUID(), platform, scopes: [], createdAt: new Date().toISOString() };
    await this.tokens.set(credentialAccount(credential.id), token);
    credentials.push(credential);
    this.write(credentials);
    return credential;
  }
  async delete(id: string): Promise<void> {
    const credentials = this.read();
    if (!credentials.some(credential => credential.id === id)) throw new Error('CREDENTIAL_NOT_FOUND');
    await this.tokens.delete(credentialAccount(id));
    this.write(credentials.filter(credential => credential.id !== id));
  }
}
