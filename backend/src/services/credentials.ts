import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { readJson, writeJsonAtomic } from '../config';

const CredentialSchema = z.object({
  id: z.string().uuid(), platform: z.enum(['github', 'gitlab']), token: z.string().min(1),
  scopes: z.array(z.string()).default([]), createdAt: z.string().datetime(),
});
export type CloudCredential = z.infer<typeof CredentialSchema>;
export type CloudCredentialMeta = Omit<CloudCredential, 'token'>;
export interface StoredConfig { repositories?: unknown[]; credentials?: CloudCredential[]; }

export class CredentialStore {
  constructor(private readonly configFile: string) {}
  private read(): CloudCredential[] {
    const config = readJson<StoredConfig>(this.configFile, {});
    return (config.credentials ?? []).map(value => CredentialSchema.parse(value));
  }
  private write(credentials: CloudCredential[]): void {
    const config = readJson<StoredConfig>(this.configFile, {});
    writeJsonAtomic(this.configFile, { ...config, credentials });
  }
  list(): CloudCredentialMeta[] {
    return this.read().map(credential => ({ id: credential.id, platform: credential.platform, scopes: credential.scopes, createdAt: credential.createdAt }));
  }
  has(id: string): boolean { return this.read().some(credential => credential.id === id); }
  platformOf(id: string): 'github' | 'gitlab' | undefined { return this.read().find(credential => credential.id === id)?.platform; }
  /** In-process only: the token never leaves the backend process. */
  getTokenForPlatform(platform: 'github' | 'gitlab'): string | null { return this.read().find(credential => credential.platform === platform)?.token ?? null; }
  create(platform: 'github' | 'gitlab', token: string): CloudCredentialMeta {
    const credentials = this.read();
    if (credentials.some(credential => credential.platform === platform)) throw new Error('CREDENTIAL_EXISTS');
    const credential: CloudCredential = { id: randomUUID(), platform, token, scopes: [], createdAt: new Date().toISOString() };
    credentials.push(credential);
    this.write(credentials);
    return { id: credential.id, platform: credential.platform, scopes: credential.scopes, createdAt: credential.createdAt };
  }
  delete(id: string): void {
    const credentials = this.read();
    if (!credentials.some(credential => credential.id === id)) throw new Error('CREDENTIAL_NOT_FOUND');
    this.write(credentials.filter(credential => credential.id !== id));
  }
}
