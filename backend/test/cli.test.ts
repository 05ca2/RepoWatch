import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { temporaryDirectory } from './helpers';

function command(home: string, args: string[]) {
  const child = spawn(process.execPath, ['--import', 'tsx', path.resolve(__dirname, '../src/cli.ts'), ...args], { env: { ...process.env, REPO_WATCH_HOME: home, REPO_WATCH_KEYCHAIN_PATH: path.join(home, 'no-keychain') }, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', data => { output += data; });
  child.stderr.on('data', data => { output += data; });
  return { child, output: () => output };
}
async function waitOutput(process: ReturnType<typeof command>, text: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (process.output().includes(text)) return;
    if (process.child.exitCode !== null) throw new Error(`Process exited: ${process.output()}`);
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(`Missing output ${text}: ${process.output()}`);
}

describe('CLI daemon lifecycle', () => {
  it('start writes pid and prevents multiple instances; status and stop work', async () => {
    const home = await temporaryDirectory();
    // --no-open is mandatory here: the test suite must never launch a real browser.
    const first = command(home, ['start', '--no-open']);
    try {
      await waitOutput(first, 'HTTP started');
      await new Promise(resolve => setTimeout(resolve, 100));
      const pidInfo = JSON.parse(fs.readFileSync(path.join(home, 'repo-watch.pid'), 'utf8'));
      expect(pidInfo.pid).toBe(first.child.pid);
      const second = command(home, ['start', '--no-open']);
      await waitOutput(second, 'already running');
      const status = command(home, ['status']);
      await new Promise<void>((resolve, reject) => { status.child.once('exit', code => code === 0 ? resolve() : reject(new Error(status.output()))); });
      expect(status.output()).toContain('"running": true');
      expect(status.output()).toContain(`"pid": ${first.child.pid}`);
      expect(status.output()).toContain('"port": 6500');
      const apiStatus = await new Promise<number>((resolve, reject) => {
        const socket = net.connect(6500, '127.0.0.1', () => {
          socket.write('GET /api/status HTTP/1.1\r\nHost: evil.example\r\nConnection: close\r\n\r\n');
        });
        let text = '';
        socket.on('data', chunk => { text += chunk; });
        socket.on('error', reject);
        socket.on('close', () => resolve(Number(/^HTTP\/1\.1 (\d+)/.exec(text)?.[1] ?? 0)));
      });
      expect(apiStatus).toBe(403);
      const stop = command(home, ['stop']);
      await new Promise<void>((resolve, reject) => { stop.child.once('exit', code => code === 0 ? resolve() : reject(new Error(stop.output()))); });
      expect(fs.existsSync(path.join(home, 'repo-watch.pid'))).toBe(false);
      if (first.child.exitCode === null) {
        await new Promise<void>(resolve => first.child.once('exit', () => resolve()));
      }
    } finally {
      if (first.child.exitCode === null) first.child.kill('SIGTERM');
      fs.rmSync(home, { recursive: true, force: true });
    }
  }, 25000);

  it('built CLI runs without a TypeScript loader (bundled shared smoke test)', async () => {
    const home = await temporaryDirectory();
    const result = spawn(process.execPath, [path.resolve(__dirname, '../dist/cli.js'), 'status'], { env: { ...process.env, REPO_WATCH_HOME: home, REPO_WATCH_KEYCHAIN_PATH: path.join(home, 'no-keychain') }, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    result.stdout.on('data', data => { output += data; });
    result.stderr.on('data', data => { output += data; });
    await new Promise<void>((resolve, reject) => { result.once('exit', code => code === 0 ? resolve() : reject(new Error(output))); });
    expect(output).toContain('"running": false');
    fs.rmSync(home, { recursive: true, force: true });
    const help = spawn(process.execPath, [path.resolve(__dirname, '../dist/cli.js'), '--help'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let helpOutput = '';
    help.stdout.on('data', data => { helpOutput += data; });
    const helpCode = await new Promise<number | null>(resolve => help.once('exit', resolve));
    expect(helpCode).toBe(0);
    expect(helpOutput).toContain('rebuild');
  });

  it('cleans a stale pid for status', async () => {
    const home = await temporaryDirectory();
    fs.writeFileSync(path.join(home, 'repo-watch.pid'), JSON.stringify({ pid: 999999, startedAt: new Date().toISOString() }));
    const status = command(home, ['status']);
    await new Promise<void>(resolve => status.child.once('exit', () => resolve()));
    expect(status.output()).toContain('"running": false');
    expect(fs.existsSync(path.join(home, 'repo-watch.pid'))).toBe(false);
    fs.rmSync(home, { recursive: true, force: true });
  });
});
