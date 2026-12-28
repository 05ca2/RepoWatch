/**
 * Token storage abstraction (Phase 9 §3.1): tokens live in the macOS keychain
 * when available, with a 0600 file store as fallback. Nothing here logs,
 * echoes, or passes tokens through process arguments (`security -i` reads the
 * command text from stdin, so tokens never appear in `ps` output).
 */
import { spawn } from 'node:child_process';
import { TokenStore, TokenStoreUnavailable } from './tokenStore';

export interface KeychainOptions {
  securityBin?: string;
  /** Keychain file path or nickname; defaults to the login keychain. */
  keychainPath?: string;
  timeoutMs?: number;
}

export const KEYCHAIN_DEFAULTS = {
  securityBin: '/usr/bin/security',
  keychainPath: 'login',
  timeoutMs: 3000,
};

const SERVICE = 'repo-watch';
const EXIT_NOT_FOUND = 44;

interface SecurityResult { stdout: string; code: number | null; timedOut: boolean; failed: boolean; }

/** Run one command through `security -i`: the command text goes over stdin so
 * argv only ever shows `security -i` (tokens stay out of `ps`). */
function runSecurity(bin: string, command: string, timeoutMs: number): Promise<SecurityResult> {
  return new Promise(resolve => {
    let child;
    try {
      child = spawn(bin, ['-i'], { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch {
      resolve({ stdout: '', code: null, timedOut: false, failed: true });
      return;
    }
    let stdout = '';
    let settled = false;
    const finish = (partial: Partial<SecurityResult>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ stdout, code: null, timedOut: false, failed: true, ...partial });
    };
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* already exited */ }
      finish({ timedOut: true });
    }, timeoutMs);
    child.stdout?.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8'); });
    child.on('error', () => finish({}));
    child.on('close', code => finish({ code: code ?? null, failed: false }));
    child.stdin?.write(`${command}\n`);
    child.stdin?.end();
  });
}

/** Reject newline-containing values; escape \\ and \" for the `-i` command text. */
function escapeValue(value: string): string {
  if (/[\n\r]/.test(value)) throw new Error('TOKEN_INVALID');
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/** Accounts are UUID-ish or fixed strings; quote defensively without newlines. */
function quoteAccount(account: string): string {
  if (/[\n\r"]/.test(account)) throw new Error('TOKEN_INVALID');
  return `"${account}"`;
}

/** Build a `-i` command line targeting the configured keychain. */
function commandLine(operation: 'add' | 'find' | 'delete', account: string, keychainPath: string, value?: string): string {
  const target = keychainPath === KEYCHAIN_DEFAULTS.keychainPath ? '' : ` ${quoteAccount(keychainPath)}`;
  if (operation === 'add') {
    return `add-generic-password -a ${quoteAccount(account)} -s ${SERVICE} -w "${escapeValue(value ?? '')}" -U${target}`;
  }
  if (operation === 'find') {
    return `find-generic-password -a ${quoteAccount(account)} -s ${SERVICE} -w${target}`;
  }
  return `delete-generic-password -a ${quoteAccount(account)} -s ${SERVICE}${target}`;
}

/**
 * macOS keychain token store. Every call runs through `security -i` with a
 * 3s timeout; a write is only successful after a read-back equality check
 * (single-command exit codes from `-i` are not trustworthy, §3.1).
 */
export class KeychainTokenStore implements TokenStore {
  private readonly securityBin: string;
  private readonly keychainPath: string;
  private readonly timeoutMs: number;
  constructor(options: KeychainOptions = {}) {
    this.securityBin = options.securityBin ?? KEYCHAIN_DEFAULTS.securityBin;
    // Optional env seam for test/isolated runs; production defaults to login.
    this.keychainPath = options.keychainPath ?? process.env.REPO_WATCH_KEYCHAIN_PATH ?? KEYCHAIN_DEFAULTS.keychainPath;
    this.timeoutMs = options.timeoutMs ?? KEYCHAIN_DEFAULTS.timeoutMs;
  }

  private async run(command: string): Promise<SecurityResult> {
    const result = await runSecurity(this.securityBin, command, this.timeoutMs);
    // Timeout or spawn failure means the keychain cannot be trusted right now.
    if (result.timedOut || result.failed) throw new TokenStoreUnavailable('security timed out or failed');
    return result;
  }

  async get(account: string): Promise<string | null> {
    const result = await this.run(commandLine('find', account, this.keychainPath));
    if (result.code === EXIT_NOT_FOUND) return null;
    if (result.code !== 0) throw new TokenStoreUnavailable(`security find failed with exit ${result.code}`);
    // Only strip ONE trailing newline: tokens may end in any other character.
    return result.stdout.replace(/\n$/, '');
  }

  async set(account: string, value: string): Promise<void> {
    await this.run(commandLine('add', account, this.keychainPath, value));
    // Read-back verification: `-i` exit codes alone are unreliable.
    const readBack = await this.get(account);
    if (readBack !== value) throw new Error('TOKEN_VERIFY_FAILED');
  }

  async delete(account: string): Promise<void> {
    const result = await this.run(commandLine('delete', account, this.keychainPath));
    if (result.code !== 0 && result.code !== EXIT_NOT_FOUND) throw new TokenStoreUnavailable(`security delete failed with exit ${result.code}`);
    // exit 44 → nothing to delete, idempotent success.
  }

  async has(account: string): Promise<boolean> {
    return (await this.get(account)) !== null;
  }

  /** set+get+delete roundtrip within the timeout; any failure → false. */
  async probe(): Promise<boolean> {
    const probeAccount = 'probe';
    try {
      await this.set(probeAccount, 'probe-value');
      await this.delete(probeAccount);
      return true;
    } catch {
      return false;
    }
  }
}
