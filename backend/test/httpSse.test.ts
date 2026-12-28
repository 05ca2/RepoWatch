import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createServer } from '../src/http/server';
import { AppDatabase } from '../src/store/db';
import { EventStore } from '../src/store/eventStore';
import { Registry } from '../src/registry';
import { newRepoId, temporaryDirectory } from './helpers';
import { FileTokenStore } from '../src/secrets/fileTokenStore';

let home: string, store: EventStore, app: Awaited<ReturnType<typeof createServer>>;
beforeEach(async () => {
  home = await temporaryDirectory();
  const db = new AppDatabase(path.join(home, 'events.db'));
  store = new EventStore(db, path.join(home, 'events.jsonl'));
  app = await createServer({ store, registry: new Registry(db, path.join(home, 'config.json')), tokenStore: new FileTokenStore(home), configFile: path.join(home, 'config.json') });
  await app.listen({ host: '127.0.0.1', port: 0 });
});
afterEach(async () => { await app.close(); store.close(); fs.rmSync(home, { recursive: true, force: true }); });

async function event(n: number): Promise<void> {
  await store.append({ repoId: newRepoId(), category: 'file', action: 'add', filePath: `f${n}`, source: 'local-fs', detail: { action: 'add', sizeBytes: n, isBinary: false } });
}
function connect(lastId?: string): Promise<{ response: http.IncomingMessage; request: http.ClientRequest }> {
  return new Promise((resolve, reject) => {
    const address = app.server.address() as { port: number };
    const request = http.get({ host: '127.0.0.1', port: address.port, path: '/api/events/stream', headers: { host: '127.0.0.1:6500', ...(lastId ? { 'Last-Event-ID': lastId } : {}) } }, response => resolve({ response, request }));
    request.on('error', reject);
  });
}
function waitData(response: http.IncomingMessage, predicate: (text: string) => boolean): Promise<string> {
  return new Promise((resolve, reject) => {
    let text = '';
    const timer = setTimeout(() => reject(new Error(`SSE timeout: ${text}`)), 5000);
    response.on('data', chunk => { text += chunk; if (predicate(text)) { clearTimeout(timer); resolve(text); } });
    response.on('error', reject);
  });
}

describe('SSE', () => {
  it('streams new events, resumes Last-Event-ID and ignores invalid ids', async () => {
    const first = await connect();
    const connected = waitData(first.response, text => text.includes(': connected'));
    await connected;
    await event(1);
    const text = await waitData(first.response, data => data.includes('"seq":1'));
    expect(text).toContain('id: 1'); expect(text).toContain('event: repo-event');
    first.request.destroy();
    await event(2); await event(3);
    const resumed = await connect('1');
    const replay = await waitData(resumed.response, data => data.includes('"seq":3'));
    expect(replay).toContain('"seq":2'); expect(replay).toContain('"seq":3');
    resumed.request.destroy();
    const invalid = await connect('not-a-number');
    await event(4);
    const current = await waitData(invalid.response, data => data.includes('"seq":4'));
    expect(current).not.toContain('"seq":3');
    invalid.request.destroy();
  });

  it('sends SSE heartbeat comments with text/event-stream content type', async () => {
    await app.close();
    const db = new AppDatabase(path.join(home, 'events.db'));
    store = new EventStore(db, path.join(home, 'events.jsonl'));
    app = await createServer({ store, registry: new Registry(db, path.join(home, 'config.json')), configFile: path.join(home, 'config.json'), tokenStore: new FileTokenStore(home), heartbeatMs: 50 });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const client = await connect();
    expect(client.response.headers['content-type']).toBe('text/event-stream');
    const heartbeat = await waitData(client.response, text => text.includes(': ping'));
    expect(heartbeat).toContain(': ping');
    client.request.destroy();
  });
});
