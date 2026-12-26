import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { temporaryDirectory } from './helpers';
import { BROWSER_URL, openBrowserAfterListen, runDaemon } from '../src/daemon';

// vi.mock is hoisted above every import, so the daemon's spawn is mocked here
// while the test's own child processes use the real module loaded on demand.
const spawnMock = vi.hoisted(() => vi.fn(() => ({ on: vi.fn(), unref: vi.fn() })));
vi.mock('node:child_process', async () => {
  const actual = await vi.importActual<typeof import('node:child_process')>('node:child_process');
  return { ...actual, default: actual, spawn: spawnMock };
});
const realSpawn = async (...args: Parameters<typeof import('node:child_process').spawn>) =>
  (await vi.importActual<typeof import('node:child_process')>('node:child_process')).spawn(...args);

const homes: string[] = [];
afterEach(() => {
  for (const home of homes.splice(0)) fs.rmSync(home, { recursive: true, force: true });
  spawnMock.mockClear();
  vi.restoreAllMocks();
});
const newHome = async (): Promise<string> => { const home = await temporaryDirectory(); homes.push(home); return home; };
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => { const { port } = probe.address() as net.AddressInfo; probe.close(() => resolve(port)); });
  });
}
function portFree(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
  });
}
function requestStatus(port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => socket.write('GET /api/status HTTP/1.1\r\nHost: 127.0.0.1:6500\r\nConnection: close\r\n\r\n'));
    let text = '';
    socket.on('data', chunk => { text += chunk; });
    socket.on('error', reject);
    socket.on('close', () => resolve(Number(/^HTTP\/1\.1 (\d+)/.exec(text)?.[1] ?? 0)));
  });
}

describe('openBrowserAfterListen (unit)', () => {
  it('calls the injected opener exactly once with the fixed URL', () => {
    const opener = vi.fn();
    expect(openBrowserAfterListen({ openBrowser: opener })).toBe(true);
    expect(opener).toHaveBeenCalledTimes(1);
    expect(opener).toHaveBeenCalledWith(BROWSER_URL);
    expect(BROWSER_URL).toBe('http://127.0.0.1:6500');
  });

  it('does not call anything when openBrowser is null', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(openBrowserAfterListen({ openBrowser: null })).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it('spawns the platform opener with an argument array and shell:false by default', () => {
    const platform = process.platform;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    openBrowserAfterListen();
    expect(spawnMock).toHaveBeenCalledTimes(1);
    const [command, args, options] = spawnMock.mock.calls[0] as unknown as [string, string[], { shell: boolean }];
    expect(command).toBe(platform === 'darwin' ? 'open' : platform === 'win32' ? 'cmd' : 'xdg-open');
    expect(args).toEqual(platform === 'win32' ? ['/c', 'start', '', BROWSER_URL] : [BROWSER_URL]);
    expect(options.shell).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it('only warns when the opener throws', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(openBrowserAfterListen({ openBrowser: () => { throw new Error('no display'); } })).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('unable to open browser');
  });
});

// Resident tests use an injected non-6500 port so they never race other files.
describe.sequential('runDaemon (resident)', () => {
  it('listens, calls the fake opener, serves /api/status and stops on signal.abort', async () => {
    const home = await newHome();
    const port = await freePort();
    const opener = vi.fn();
    const controller = new AbortController();
    const ready = new Promise<void>((resolve, reject) => {
      void runDaemon(home, { openBrowser: opener, signal: controller.signal, onReady: resolve, port }).catch(reject);
    });
    await ready;
    expect(spawnMock).not.toHaveBeenCalled(); // injected opener only, no real process
    expect(opener).toHaveBeenCalledTimes(1);
    expect(opener).toHaveBeenCalledWith(BROWSER_URL);
    expect(await requestStatus(port)).toBe(200);
    expect(fs.existsSync(path.join(home, 'repo-watch.pid'))).toBe(true);
    controller.abort();
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(fs.existsSync(path.join(home, 'repo-watch.pid'))).toBe(false);
  }, 20000);

  it('never spawns a browser process when openBrowser is null', async () => {
    const home = await newHome();
    const port = await freePort();
    const controller = new AbortController();
    const ready = new Promise<void>((resolve, reject) => {
      void runDaemon(home, { openBrowser: null, signal: controller.signal, onReady: resolve, port }).catch(reject);
    });
    await ready;
    expect(await requestStatus(port)).toBe(200);
    expect(spawnMock).not.toHaveBeenCalled(); // a real launch would spawn `open`
    controller.abort();
    await new Promise(resolve => setTimeout(resolve, 300));
  }, 20000);

  it('exits with code 0 on SIGTERM from the CLI with --no-open', async () => {
    if (!(await portFree(6500))) {
      // A repo-watch instance already owns the fixed port; skip instead of failing.
      console.warn('skipping SIGTERM CLI test: port 6500 is already in use');
      return;
    }
    const home = await newHome();
    const child = await realSpawn(process.execPath, ['--import', 'tsx', path.resolve(__dirname, '../src/cli.ts'), 'start', '--no-open'], {
      env: { ...process.env, REPO_WATCH_HOME: home }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout?.on('data', data => { output += data; });
    child.stderr?.on('data', data => { output += data; });
    for (let i = 0; i < 200 && !output.includes('HTTP started') && child.exitCode === null; i++) await new Promise(resolve => setTimeout(resolve, 50));
    expect(output).toContain('HTTP started');
    expect(output).not.toContain('unable to open browser');
    child.kill('SIGTERM');
    const code = await new Promise<number | null>(resolve => child.once('exit', resolve));
    expect(code).toBe(0);
    expect(fs.existsSync(path.join(home, 'repo-watch.pid'))).toBe(false);
  }, 25000);
});
