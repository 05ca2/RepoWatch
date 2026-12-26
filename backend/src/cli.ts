#!/usr/bin/env node
import path from 'node:path';
import { controlPaths } from './config';
import { AppDatabase } from './store/db';
import { EventStore } from './store/eventStore';
import { JsonlArchive } from './store/jsonl';
import { Registry } from './registry';
import { readPid, runDaemon } from './daemon';
function usage(): void {
  console.log('Usage: repo-watch <start [--no-open]|stop|status|register <path>|list [--all]|archive <id>|rebuild>\nEnvironment: REPO_WATCH_HOME overrides ~/.repository-control');
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  const root = process.env.REPO_WATCH_HOME;
  const paths = controlPaths(root);
  switch (command) {
    case 'start': {
      // --no-open disables the automatic browser launch for this run.
      const noOpen = args.includes('--no-open');
      await runDaemon(root, noOpen ? { openBrowser: null } : {});
      break;
    }
    case 'stop': {
      const pid = readPid(paths.pid);
      if (!pid) { console.log('repo-watch is not running (stale pid cleaned if present)'); break; }
      process.kill(pid.pid, 'SIGTERM');
      for (let i = 0; i < 100 && readPid(paths.pid); i++) await new Promise(resolve => setTimeout(resolve, 100));
      if (readPid(paths.pid)) throw new Error('Daemon did not stop within 10 seconds');
      console.log(`Stopped repo-watch (pid ${pid.pid})`);
      break;
    }
    case 'status': {
      const pid = readPid(paths.pid);
      const database = new AppDatabase(paths.database);
      try {
        const registry = new Registry(database, paths.config);
        const archive = new JsonlArchive(paths.events);
        console.log(JSON.stringify({
          running: Boolean(pid), pid: pid?.pid ?? null, port: 6500,
          repos: registry.list().map(repo => ({ id: repo.id, name: repo.name, lastSyncedAt: repo.lastSyncedAt, watcherState: pid ? 'running' : 'stopped' })),
          events: archive.readAll().reduce((max, event) => Math.max(max, event.seq), 0),
        }, null, 2));
      } finally { database.close(); }
      break;
    }
    case 'register': {
      if (!args[0]) throw new Error('register requires an absolute path');
      const database = new AppDatabase(paths.database);
      try {
        const registry = new Registry(database, paths.config);
        const result = await registry.registerLocal({ type: 'local', path: path.resolve(args[0]) });
        console.log(JSON.stringify(result.repository, null, 2));
      } finally { database.close(); }
      break;
    }
    case 'list': {
      const database = new AppDatabase(paths.database);
      try { console.log(JSON.stringify(new Registry(database, paths.config).list(args.includes('--all')), null, 2)); }
      finally { database.close(); }
      break;
    }
    case 'archive': {
      if (!args[0]) throw new Error('archive requires a repository id');
      const database = new AppDatabase(paths.database);
      try { new Registry(database, paths.config).archive(args[0]); }
      finally { database.close(); }
      break;
    }
    case 'rebuild': {
      const file = paths.database;
      const database = new AppDatabase(file);
      try {
        const store = new EventStore(database, paths.events);
        store.rebuild();
        console.log(`Rebuilt SQLite index from ${store.lastSeq()} JSONL events`);
      } finally { database.close(); }
      break;
    }
    default: usage(); process.exitCode = command && command !== '--help' && command !== '-h' && command !== 'help' ? 1 : 0;
  }
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Unknown error';
  console.error(`repo-watch: ${message.replace(/(?:token|authorization)[=:]\S+/gi, '[redacted]')}`);
  process.exitCode = 1;
});

