import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { KeychainTokenStore } from '../src/secrets/keychainStore';
import { FileTokenStore } from '../src/secrets/fileTokenStore';
import { TokenStoreUnavailable } from '../src/secrets/tokenStore';
import { temporaryDirectory } from './helpers';

let home: string;
beforeEach(async () => { home = await temporaryDirectory(); });
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

/**
 * Fake `security` executable: argv is recorded so tests can assert it is only
 * `['-i']`, and commands are read from stdin (never argv). State lives in a
 * temp JSON file; no real keychain is touched.
 */
function fakeSecurity(env: Record<string, string> = {}): { bin: string; argvLog: string; db: string } {
  const bin = path.join(home, 'fake-security');
  const argvLog = path.join(home, 'argv.jsonl');
  const db = path.join(home, 'fake-keychain.json');
  const script = `#!/usr/bin/env node
const fs = require('node:fs');
fs.appendFileSync(${JSON.stringify(argvLog)}, JSON.stringify(process.argv.slice(2)) + '\\n');
let input = '';
process.stdin.on('data', c => input += c);
process.stdin.on('end', () => {
  const mode = ${JSON.stringify(env.FAKE_MODE || 'ok')};
  if (mode === 'hang') return; // never exits → forces the 3s timeout path
  const line = input.split('\\n')[0];
  const db = ${JSON.stringify(db)};
  const store = fs.existsSync(db) ? JSON.parse(fs.readFileSync(db, 'utf8')) : {};
  const acctMatch = /-a "((?:[^"\\\\]|\\\\.)*)"/.exec(line);
  const acct = acctMatch ? acctMatch[1].replace(/\\\\"/g, '"').replace(/\\\\\\\\/g, '\\\\') : '';
  if (line.startsWith('add-generic-password')) {
    const wm = /-w "((?:[^"\\\\]|\\\\.)*)"/.exec(line);
    if (!wm) process.exit(1);
    // Unescape the same rules as KeychainTokenStore.escapeValue.
    const value = wm[1].replace(/\\\\"/g, '"').replace(/\\\\\\\\/g, '\\\\');
    store[acct] = mode === 'corrupt-readback' ? value + 'X' : value;
    fs.writeFileSync(db, JSON.stringify(store));
    process.exit(0);
  }
  if (line.startsWith('find-generic-password')) {
    if (!(acct in store)) { console.error('not found'); process.exit(44); }
    process.stdout.write(store[acct] + (mode === 'no-trailing-newline' ? '' : '\\n'));
    process.exit(0);
  }
  if (line.startsWith('delete-generic-password')) {
    if (!(acct in store)) process.exit(44);
    delete store[acct];
    fs.writeFileSync(db, JSON.stringify(store));
    console.log('password has been deleted.'); // stdout noise must not pollute get()
    process.exit(0);
  }
  process.exit(1);
});
`;
  fs.writeFileSync(bin, script, { mode: 0o755 });
  return { bin, argvLog, db };
}

function readArgv(log: string): string[][] {
  return fs.readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
}

describe('KeychainTokenStore (injected fake security)', () => {
  it('passes commands via stdin with argv only ["-i"], and verifies values containing quotes/backslashes/spaces', async () => {
    const { bin, argvLog } = fakeSecurity();
    const store = new KeychainTokenStore({ securityBin: bin, keychainPath: path.join(home, 'temp.keychain'), timeoutMs: 3000 });
    const tricky = ' a"b\\c  d ';
    await store.set('credential:uuid-1', tricky);
    expect(await store.get('credential:uuid-1')).toBe(tricky);
    expect(await store.has('credential:uuid-1')).toBe(true);
    const argv = readArgv(argvLog);
    expect(argv.length).toBeGreaterThan(0);
    expect(argv.every(call => JSON.stringify(call) === '["-i"]')).toBe(true); // token never enters argv
    expect(argv.some(call => call.includes(tricky))).toBe(false);

    await store.delete('credential:uuid-1');
    expect(await store.get('credential:uuid-1')).toBeNull();
    expect(await store.has('credential:uuid-1')).toBe(false);
    await store.delete('credential:uuid-1'); // exit 44 is idempotent success
  });

  it('strips only ONE trailing newline and rejects newline-containing values', async () => {
    const { bin } = fakeSecurity();
    const store = new KeychainTokenStore({ securityBin: bin, timeoutMs: 3000 });
    await expect(store.set('acct', 'line1\nline2')).rejects.toThrow('TOKEN_INVALID');
    // Fake store holds a value ending in two newlines: get() strips exactly one.
    const db = path.join(home, 'fake-keychain.json');
    fs.writeFileSync(db, JSON.stringify({ acct: 'abc\n' }));
    expect(await store.get('acct')).toBe('abc\n');
  });

  it('probe() succeeds on a healthy store', async () => {
    const { bin } = fakeSecurity();
    expect(await new KeychainTokenStore({ securityBin: bin, timeoutMs: 3000 }).probe()).toBe(true);
  });

  it('fails when the write read-back does not match (set does not trust -i exit code)', async () => {
    const { bin } = fakeSecurity({ FAKE_MODE: 'corrupt-readback' });
    await expect(new KeychainTokenStore({ securityBin: bin, timeoutMs: 3000 }).set('acct', 'value')).rejects.toThrow('TOKEN_VERIFY_FAILED');
  });

  it('times out a hung security process → TokenStoreUnavailable and probe false', async () => {
    const { bin } = fakeSecurity({ FAKE_MODE: 'hang' });
    const store = new KeychainTokenStore({ securityBin: bin, timeoutMs: 120 });
    await expect(store.get('acct')).rejects.toBeInstanceOf(TokenStoreUnavailable);
    expect(await store.probe()).toBe(false);
  });

  it('spawn failure → TokenStoreUnavailable', async () => {
    const store = new KeychainTokenStore({ securityBin: path.join(home, 'does-not-exist'), timeoutMs: 300 });
    await expect(store.get('acct')).rejects.toBeInstanceOf(TokenStoreUnavailable);
    expect(await store.probe()).toBe(false);
  });
});

describe('FileTokenStore (0600 fallback)', () => {
  it('sets, reads, deletes and probes without touching config.json', async () => {
    const store = new FileTokenStore(home);
    expect(await store.get('credential:1')).toBeNull();
    await store.set('credential:1', 'hex-secret');
    expect(await store.get('credential:1')).toBe('hex-secret');
    expect(await store.has('credential:1')).toBe(true);
    expect(fs.statSync(path.join(home, 'tokens.json')).mode & 0o777).toBe(0o600);
    expect(fs.existsSync(path.join(home, 'config.json'))).toBe(false);
    await store.delete('credential:1');
    expect(await store.get('credential:1')).toBeNull();
    expect(await store.probe()).toBe(true);
  });

  it('reads legacy tokens from config.json when keychain migration failed', async () => {
    fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ credentials: [{ id: 'uuid-1', token: 'legacy-token' }], webhookSecret: 'legacy-secret' }), { mode: 0o600 });
    const store = new FileTokenStore(home, path.join(home, 'config.json'));
    expect(await store.get('credential:uuid-1')).toBe('legacy-token');
    expect(await store.get('webhook-secret')).toBe('legacy-secret');
    await store.delete('credential:uuid-1');
    expect(await store.get('credential:uuid-1')).toBeNull();
  });
});

describe('KeychainTokenStore (real security binary, isolated temp keychain)', () => {
  it('roundtrips quotes/backslashes/spaces without touching login.keychain', async () => {
    if (process.platform !== 'darwin' || !fs.existsSync('/usr/bin/security')) return;
    const keychainPath = path.join(home, 'isolated.keychain');
    const security = (args: string[]) => execFileSync('/usr/bin/security', args, { stdio: 'ignore' });
    security(['create-keychain', '-p', 'testpass', keychainPath]);
    try {
      security(['unlock-keychain', '-p', 'testpass', keychainPath]);
      const store = new KeychainTokenStore({ keychainPath, timeoutMs: 3000 });
      const tricky = ' a"b\\c  d ';
      await store.set('credential:roundtrip', tricky);
      expect(await store.get('credential:roundtrip')).toBe(tricky);
      await store.delete('credential:roundtrip');
      expect(await store.get('credential:roundtrip')).toBeNull();
    } finally {
      security(['delete-keychain', keychainPath]);
    }
  });
});
