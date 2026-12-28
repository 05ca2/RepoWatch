import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { createServer } from '../src/http/server';
import { AppDatabase } from '../src/store/db';
import { EventStore } from '../src/store/eventStore';
import { Registry } from '../src/registry';
import { commitFile, createRepository, temporaryDirectory } from './helpers';
import { FileTokenStore } from '../src/secrets/fileTokenStore';

let app: FastifyInstance, home: string, repo: string, id: string, hash: string;
beforeEach(async () => {
  home = await temporaryDirectory(); repo = await createRepository();
  hash = await commitFile(repo, 'hello.txt', 'hello history\n', 'initial');
  await commitFile(repo, 'hello.txt', 'new version\n', 'second');
  fs.writeFileSync(path.join(repo, 'index.html'), '<script>alert(1)</script>');
  fs.writeFileSync(path.join(repo, 'image.svg'), '<svg onload="alert(1)"/>');
  fs.writeFileSync(path.join(repo, 'image.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  fs.writeFileSync(path.join(repo, 'doc.pdf'), Buffer.from('%PDF-1.4'));
  fs.writeFileSync(path.join(repo, 'large.bin'), Buffer.alloc(50 * 1024 * 1024 + 1));
  fs.writeFileSync(path.join(repo, '100%.txt'), 'literal percent');
  const db = new AppDatabase(path.join(home, 'events.db'));
  const store = new EventStore(db, path.join(home, 'events.jsonl'));
  const registry = new Registry(db, path.join(home, 'config.json'));
  id = (await registry.registerLocal({ type: 'local', path: repo })).repository.id;
  app = await createServer({ store, registry, configFile: path.join(home, 'config.json'), tokenStore: new FileTokenStore(home) });
});
afterEach(async () => {
  await app.close();
  fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
});

const get = (url: string) => app.inject({ method: 'GET', url, headers: { host: '127.0.0.1:6500' } });

describe('file endpoints and safety', () => {
  it('lists files, reports missing directories, and never lists .git', async () => {
    const response = await get(`/api/repos/${id}/files`);
    expect(response.statusCode).toBe(200);
    expect(response.json().some((entry: { name: string }) => entry.name === '.git')).toBe(false);
    expect((await get(`/api/repos/${id}/files?path=missing`)).json().error.code).toBe('PATH_NOT_FOUND');
  });

  it.each(['../outside', '/etc/passwd', 'foo\\bar', '%252e%252e/outside', '-rf', '.git/config', '%2e%2e/outside'])('rejects unsafe worktree path %s', async value => {
    const response = await get(`/api/repos/${id}/file/download?path=${encodeURIComponent(value)}`);
    expect(response.statusCode).toBe(422);
    expect(response.json().error.code).toBe('PATH_NOT_ALLOWED');
  });

  it('blocks .git through case variants and in-repo symlinks', async () => {
    fs.symlinkSync('.git', path.join(repo, 'alias'));
    fs.symlinkSync(path.join(repo, '.git', 'config'), path.join(repo, 'cfg'));
    const cases = [
      `.GIT/config`, `.GiT/config`, `.GIT/HEAD`, `.git/config`, `%2eGIT%2fconfig`,
      `alias/config`, `alias/HEAD`, `cfg`,
    ];
    for (const value of cases) {
      for (const endpoint of ['file', 'file/download']) {
        const response = await get(`/api/repos/${id}/${endpoint}?path=${value}`);
        expect([value, endpoint, response.statusCode, response.body.slice(0, 60)]).toEqual([value, endpoint, 422, response.body.slice(0, 60)]);
        expect(response.json().error.code).toBe('PATH_NOT_ALLOWED');
      }
    }
    for (const value of ['.GIT', 'alias', '.git']) {
      const listing = await get(`/api/repos/${id}/files?path=${value}`);
      expect([value, listing.statusCode]).toEqual([value, 422]);
      expect(listing.json().error.code).toBe('PATH_NOT_ALLOWED');
    }
    // Listing the root must hide the symlinks that point into .git.
    const root = await get(`/api/repos/${id}/files`);
    expect(root.json().map((entry: { name: string }) => entry.name)).not.toEqual(expect.arrayContaining(['alias', 'cfg']));
    expect(root.body).not.toContain('.git/branches');
    // `..git` is a distinct literal name, not `.git`: it must simply not resolve
    // to git internals, so no config content may ever be returned.
    for (const value of ['%2e%2egit%2fconfig', '..git/config', '..git']) {
      const response = await get(`/api/repos/${id}/file?path=${value}`);
      expect(response.body).not.toContain('[core]');
      expect([404, 422]).toContain(response.statusCode);
    }
  });

  it('blocks symlink escape', async () => {
    const outside = await temporaryDirectory();
    fs.writeFileSync(path.join(outside, 'secret'), 'secret');
    fs.symlinkSync(outside, path.join(repo, 'escape'));
    expect((await get(`/api/repos/${id}/file/download?path=escape/secret`)).statusCode).toBe(422);
    fs.rmSync(outside, { recursive: true, force: true });
  });

  it('keeps literal percent filenames while still rejecting encoded traversal', async () => {
    const literal = await get(`/api/repos/${id}/file?path=${encodeURIComponent('100%.txt')}`);
    expect(literal.statusCode).toBe(200); expect(literal.body).toBe('literal percent');
    expect((await get(`/api/repos/${id}/file?path=100%25.txt`)).statusCode).toBe(200);
    expect((await get(`/api/repos/${id}/file/download?path=%252e%252e%252foutside`)).statusCode).toBe(422);
    expect((await get(`/api/repos/${id}/file/download?path=%2e%2e%2foutside`)).statusCode).toBe(422);
  });

  it('previews text/image/pdf safely, rejects SVG and large previews, and downloads them', async () => {
    const html = await get(`/api/repos/${id}/file?path=index.html`);
    expect(html.headers['content-type']).toContain('text/plain');
    expect(html.headers['content-security-policy']).toBe('sandbox');
    expect(html.headers['x-content-type-options']).toBe('nosniff');
    expect((await get(`/api/repos/${id}/file?path=image.png`)).headers['content-type']).toBe('image/png');
    expect((await get(`/api/repos/${id}/file?path=doc.pdf`)).headers['content-type']).toBe('application/pdf');
    const svg = await get(`/api/repos/${id}/file?path=image.svg`);
    expect(svg.statusCode).toBe(415); expect(svg.body).not.toContain('image/svg+xml');
    expect((await get(`/api/repos/${id}/file/download?path=image.svg`)).headers['content-disposition']).toContain('attachment');
    const large = await get(`/api/repos/${id}/file?path=large.bin`);
    expect(large.statusCode).toBe(413); expect(large.json().error.details.limitBytes).toBe(52428800);
    expect((await get(`/api/repos/${id}/file/download?path=large.bin`)).statusCode).toBe(200);
  });

  it('serves historical content via git tree validation, with attachment option', async () => {
    const response = await get(`/api/repos/${id}/file/history?path=hello.txt&ref=${hash}`);
    expect(response.statusCode).toBe(200); expect(response.body).toBe('hello history\n');
    const download = await get(`/api/repos/${id}/file/history?path=hello.txt&ref=${hash}&download=1`);
    expect(download.headers['content-disposition']).toContain('attachment');
    expect((await get(`/api/repos/${id}/file/history?path=missing.txt&ref=${hash}`)).statusCode).toBe(404);
  });

  it.each(['short', 'a'.repeat(39) + '-invalid', '-c'.padEnd(40, 'a')])('rejects invalid git ref %s with 400', async ref => {
    expect((await get(`/api/repos/${id}/file/history?path=hello.txt&ref=${ref}`)).statusCode).toBe(400);
  });
  it.each(['../hello.txt', '/hello.txt', '-hello', 'foo\\bar', 'hello.txt:evil', '.git/config'])('rejects unsafe history path %s with 422', async value => {
    expect((await get(`/api/repos/${id}/file/history?path=${encodeURIComponent(value)}&ref=${hash}`)).statusCode).toBe(422);
  });
});
