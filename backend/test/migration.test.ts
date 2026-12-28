import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { migrateTokensToKeychain, credentialAccount, WEBHOOK_SECRET_ACCOUNT, TokenStoreUnavailable } from '../src/secrets/tokenStore';
import { KeychainTokenStore } from '../src/secrets/keychainStore';
import { FileTokenStore } from '../src/secrets/fileTokenStore';
import { MonitoringService } from '../src/daemon';
import { writeJsonAtomic, readJson } from '../src/config';
import { temporaryDirectory } from './helpers';

let home: string;
beforeEach(async () => { home = await temporaryDirectory(); });
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(home, { recursive: true, force: true }); });

/** Fake keychain with controllable probe/set/read-back behavior. */
function fakeKeychain(options: { probeOk?: boolean; failSet?: boolean; corruptReadback?: boolean } = {}): { store: KeychainTokenStore; data: Map<string, string> } {
  const data = new Map<string, string>();
  const store = {
    async probe() { return options.probeOk !== false; },
    async get(account: string) { return data.get(account) ?? null; },
    async set(account: string, value: string) {
      if (options.failSet) throw new TokenStoreUnavailable('locked');
      data.set(account, options.corruptReadback ? `${value}X` : value);
      if (options.corruptReadback) throw new Error('TOKEN_VERIFY_FAILED');
    },
    async delete(account: string) { data.delete(account); },
    async has(account: string) { return data.has(account); },
  } as unknown as KeychainTokenStore;
  return { store, data };
}

interface LegacyConfig {
  repositories?: unknown[];
  credentials: { id: string; platform: string; token: string; scopes: string[]; createdAt: string }[];
  webhookSecret: string;
}

function legacyConfig(): LegacyConfig {
  return {
    repositories: [{ id: 'repo-1' }],
    credentials: [{ id: 'uuid-1', platform: 'github', token: 'ghp_legacy_secret', scopes: [], createdAt: '2026-01-01T00:00:00.000Z' }],
    webhookSecret: 'whsec_legacy_secret',
  };
}

function migrationInput(keychain: KeychainTokenStore, config: LegacyConfig) {
  const configFile = path.join(home, 'config.json');
  writeJsonAtomic(configFile, config);
  const tokens = [
    ...config.credentials.map(c => ({ account: credentialAccount(c.id), value: c.token })),
    { account: WEBHOOK_SECRET_ACCOUNT, value: config.webhookSecret },
  ];
  return {
    input: {
      tokens, keychain, file: new FileTokenStore(home, configFile), configFile,
      readConfigText: () => fs.readFileSync(configFile, 'utf8'),
      writeConfigText: (text: string) => fs.writeFileSync(`${configFile}.bak`, text, { mode: 0o600 }),
      persistConfig: () => {
        const current = readJson<Record<string, unknown>>(configFile, {});
        const credentials = (current.credentials as { token?: string }[] ?? []).map(({ token: _token, ...rest }) => rest);
        const rest = { ...current };
        delete rest.webhookSecret;
        writeJsonAtomic(configFile, { ...rest, credentials });
      },
    },
    configFile,
  };
}

describe('Phase 9 §3.2 token migration', () => {
  it('migrates credentials[].token + webhookSecret to keychain before rewriting config.json', async () => {
    const { store, data } = fakeKeychain();
    const { input, configFile } = migrationInput(store, legacyConfig());
    const result = await migrateTokensToKeychain(input);
    expect(result.migrated).toBe(true);
    expect(result.store).toBe(store);
    expect(data.get('credential:uuid-1')).toBe('ghp_legacy_secret');
    expect(data.get(WEBHOOK_SECRET_ACCOUNT)).toBe('whsec_legacy_secret');
    const after = readJson<Record<string, unknown>>(configFile, {});
    expect(after.repositories).toEqual([{ id: 'repo-1' }]);
    expect(Array.isArray(after.credentials)).toBe(true);
    expect(JSON.stringify(after)).not.toContain('ghp_legacy_secret');
    expect(JSON.stringify(after)).not.toContain('whsec_legacy_secret');
    expect(after).not.toHaveProperty('webhookSecret');
    expect(Object.keys((after.credentials as Record<string, unknown>[])[0])).not.toContain('token');
    expect(fs.statSync(configFile).mode & 0o777).toBe(0o600);
    expect(fs.existsSync(`${configFile}.bak`)).toBe(false);
  });

  it('probe failure keeps config.json untouched (backup remains 600) and falls back to file store', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { store } = fakeKeychain({ probeOk: false });
    const { input, configFile } = migrationInput(store, legacyConfig());
    const before = fs.readFileSync(configFile, 'utf8');
    const result = await migrateTokensToKeychain(input);
    expect(result.migrated).toBe(false);
    expect(result.store).toBeInstanceOf(FileTokenStore);
    expect(fs.readFileSync(configFile, 'utf8')).toBe(before);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).not.toContain('ghp_legacy_secret');
    expect(String(warn.mock.calls[0][0])).not.toContain('whsec_legacy_secret');
    expect(String(warn.mock.calls[0][0])).not.toMatch(/length|prefix/i);
  });

  it('read-back verification failure keeps config.json untouched and warns without token', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { store } = fakeKeychain({ corruptReadback: true });
    const { input, configFile } = migrationInput(store, legacyConfig());
    const before = fs.readFileSync(configFile, 'utf8');
    const result = await migrateTokensToKeychain(input);
    expect(result.migrated).toBe(false);
    expect(result.store).toBeInstanceOf(FileTokenStore);
    expect(fs.readFileSync(configFile, 'utf8')).toBe(before);
    expect(fs.existsSync(`${configFile}.bak`)).toBe(true);
    expect(fs.statSync(`${configFile}.bak`).mode & 0o777).toBe(0o600);
    expect(String(warn.mock.calls[0][0])).not.toContain('ghp_legacy_secret');
    expect(String(warn.mock.calls[0][0])).not.toContain('whsec_legacy_secret');
  });

  it('TokenStoreUnavailable during set keeps config.json untouched', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { store } = fakeKeychain({ failSet: true });
    const { input, configFile } = migrationInput(store, legacyConfig());
    const before = fs.readFileSync(configFile, 'utf8');
    const result = await migrateTokensToKeychain(input);
    expect(result.migrated).toBe(false);
    expect(fs.readFileSync(configFile, 'utf8')).toBe(before);
    expect(warn).toHaveBeenCalledTimes(1);
  });

describe('MonitoringService.start() migration wiring (§3.2)', () => {
  it('writes config.json.bak (600) before migrating and cleans it up on success', async () => {
    const { store, data } = fakeKeychain();
    const service = new MonitoringService(home);
    service.migrationKeychainOverride = store;
    const configFile = path.join(home, 'config.json');
    const legacy = legacyConfig();
    writeJsonAtomic(configFile, legacy);
    await service.start();
    expect(data.get('credential:uuid-1')).toBe('ghp_legacy_secret');
    expect(data.get(WEBHOOK_SECRET_ACCOUNT)).toBe('whsec_legacy_secret');
    const after = readJson<Record<string, unknown>>(configFile, {});
    expect(JSON.stringify(after)).not.toContain('ghp_legacy_secret');
    expect(after).not.toHaveProperty('webhookSecret');
    expect(fs.existsSync(`${configFile}.bak`)).toBe(false); // cleaned up on success
    expect(await service.tokens.get('credential:uuid-1')).toBe('ghp_legacy_secret');
    await service.stop();
  });

  it('leaves config.json.bak (600) and config.json intact on keychain write failure', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { store } = fakeKeychain({ failSet: true });
    const service = new MonitoringService(home);
    service.migrationKeychainOverride = store;
    const configFile = path.join(home, 'config.json');
    const legacy = legacyConfig();
    writeJsonAtomic(configFile, legacy);
    const before = fs.readFileSync(configFile, 'utf8');
    await service.start(); // must degrade, never throw
    expect(fs.readFileSync(configFile, 'utf8')).toBe(before);
    expect(fs.existsSync(`${configFile}.bak`)).toBe(true);
    expect(fs.readFileSync(`${configFile}.bak`, 'utf8')).toBe(before);
    expect(fs.statSync(`${configFile}.bak`).mode & 0o777).toBe(0o600);
    expect(String(warn.mock.calls[0][0])).not.toContain('ghp_legacy_secret');
    expect(await service.tokens.get('credential:uuid-1')).toBe('ghp_legacy_secret'); // legacy fallback still readable
    await service.stop();
  });

  it('persistConfig failure (config rewrite) degrades to file store without aborting start()', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { store } = fakeKeychain();
    const { input, configFile } = migrationInput(store, legacyConfig());
    const before = fs.readFileSync(configFile, 'utf8');
    input.persistConfig = () => { throw new Error('EACCES: config.json'); };
    const result = await migrateTokensToKeychain(input);
    expect(result.migrated).toBe(false);
    expect(result.store).toBeInstanceOf(FileTokenStore);
    expect(fs.readFileSync(configFile, 'utf8')).toBe(before);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).not.toContain('ghp_legacy_secret');
    expect(String(warn.mock.calls[0][0])).not.toContain('whsec_legacy_secret');
  });

  it('config.json.bak snapshot failure degrades to file store without aborting', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { store } = fakeKeychain();
    const { input, configFile } = migrationInput(store, legacyConfig());
    const before = fs.readFileSync(configFile, 'utf8');
    input.writeConfigText = () => { throw new Error('EACCES: config.json.bak'); };
    const result = await migrateTokensToKeychain(input);
    expect(result.migrated).toBe(false);
    expect(result.store).toBeInstanceOf(FileTokenStore);
    expect(fs.readFileSync(configFile, 'utf8')).toBe(before);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).not.toContain('ghp_legacy_secret');
  });
});
});
