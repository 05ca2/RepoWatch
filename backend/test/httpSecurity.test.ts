import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from '../src/http/server';
import { AppDatabase } from '../src/store/db';
import { EventStore } from '../src/store/eventStore';
import { Registry } from '../src/registry';
import { temporaryDirectory } from './helpers';
import { FileTokenStore } from '../src/secrets/fileTokenStore';

let home: string;
beforeEach(async () => { home = await temporaryDirectory(); });
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));
const headers = { host: '127.0.0.1:6500', origin: 'http://127.0.0.1:6500' };

describe('credentials and production static hosting', () => {
  it('persists real credential CRUD without exposing tokens', async () => {
    const db = new AppDatabase(path.join(home, 'events.db'));
    const store = new EventStore(db, path.join(home, 'events.jsonl'));
    const app = await createServer({ store, registry: new Registry(db, path.join(home, 'config.json')), tokenStore: new FileTokenStore(home), configFile: path.join(home, 'config.json') });
    const created = await app.inject({ method: 'POST', url: '/api/credentials', headers: { ...headers, 'content-type': 'application/json' }, payload: { platform: 'github', token: 'super-secret-token' } });
    expect(created.statusCode).toBe(201); expect(created.body).not.toContain('super-secret-token');
    expect((await app.inject({ method: 'POST', url: '/api/credentials', headers: { ...headers, 'content-type': 'application/json' }, payload: { platform: 'github', token: 'other' } })).statusCode).toBe(409);
    const list = await app.inject({ method: 'GET', url: '/api/credentials', headers: { host: '127.0.0.1:6500' } });
    expect(list.json()).toHaveLength(1); expect(list.body).not.toContain('super-secret-token');
    // Phase 9 §5.6: config.json no longer stores tokens; TokenStore owns them.
    const config = fs.readFileSync(path.join(home, 'config.json'), 'utf8');
    expect(config).not.toContain('super-secret-token');
    expect(config).not.toContain('"token"');
    expect(fs.statSync(path.join(home, 'config.json')).mode & 0o777).toBe(0o600);
    const tokens = new FileTokenStore(home);
    expect(await tokens.get(`credential:${created.json().id}`)).toBe('super-secret-token');
    expect(store.lastSeq()).toBe(0);
    expect((await app.inject({ method: 'DELETE', url: `/api/credentials/${created.json().id}`, headers })).statusCode).toBe(204);
    expect((await app.inject({ method: 'DELETE', url: `/api/credentials/${created.json().id}`, headers })).statusCode).toBe(404);
    await app.close(); store.close();
  });

  it('serves SPA deep links when frontend dist exists', async () => {
    const frontend = path.join(home, 'frontend');
    fs.mkdirSync(frontend); fs.writeFileSync(path.join(frontend, 'index.html'), '<html>SPA</html>');
    const db = new AppDatabase(path.join(home, 'events.db'));
    const store = new EventStore(db, path.join(home, 'events.jsonl'));
    const app = await createServer({ store, registry: new Registry(db, path.join(home, 'config.json')), tokenStore: new FileTokenStore(home), configFile: path.join(home, 'config.json'), frontendDist: frontend });
    const response = await app.inject({ method: 'GET', url: '/repos/abc', headers: { host: '127.0.0.1:6500' } });
    expect(response.statusCode).toBe(200); expect(response.body).toBe('<html>SPA</html>');
    const status = await app.inject({ method: 'GET', url: '/api/status', headers: { host: '127.0.0.1:6500' } });
    expect(status.json()).toHaveProperty('uptime'); expect(status.json()).not.toHaveProperty('port');
    await app.close(); store.close();
  });
});
