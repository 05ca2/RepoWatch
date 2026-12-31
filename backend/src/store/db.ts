import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import type { Event, EventFilter, Page, Repository } from '@repo-watch/shared';

export type RepoState = object;

export class AppDatabase {
  readonly db: Database.Database;
  constructor(readonly filename: string) {
    fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
    this.db = new Database(filename);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = FULL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY,
        repo_id TEXT NOT NULL,
        seq INTEGER NOT NULL UNIQUE,
        timestamp TEXT NOT NULL,
        category TEXT NOT NULL,
        action TEXT NOT NULL,
        file_path TEXT,
        source TEXT NOT NULL,
        detail TEXT NOT NULL,
        event TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS events_repo_seq ON events(repo_id, seq);
      CREATE INDEX IF NOT EXISTS events_filter ON events(repo_id, category, action, timestamp);
      CREATE TABLE IF NOT EXISTS repos (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS repo_state (repo_id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS fp_cache (
        repo_id TEXT NOT NULL, path TEXT NOT NULL, data TEXT NOT NULL,
        updated_at INTEGER NOT NULL, PRIMARY KEY(repo_id, path)
      );
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, repo_id TEXT NOT NULL, agent TEXT NOT NULL,
        prompt TEXT NOT NULL, cron TEXT NOT NULL, template_id TEXT,
        enabled INTEGER NOT NULL DEFAULT 1, archived INTEGER NOT NULL DEFAULT 0,
        type TEXT NOT NULL DEFAULT 'schedule', watch_pattern TEXT, watch_actions TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        next_run_at TEXT
      );
      CREATE INDEX IF NOT EXISTS tasks_repo ON tasks(repo_id);
      CREATE TABLE IF NOT EXISTS task_runs (
        id TEXT PRIMARY KEY, task_id TEXT NOT NULL, trigger TEXT NOT NULL, status TEXT NOT NULL,
        started_at TEXT NOT NULL, finished_at TEXT, exit_code INTEGER, commit_hash TEXT,
        error TEXT, log_path TEXT NOT NULL, pid INTEGER, pgid INTEGER
      );
      CREATE INDEX IF NOT EXISTS task_runs_task ON task_runs(task_id, started_at);
      -- Phase 13 §3.2.3: webhook delivery history (summaries only — never payload/
      -- headers/signature/secret). Idempotent; existing tables are untouched.
      CREATE TABLE IF NOT EXISTS webhook_deliveries (
        id TEXT PRIMARY KEY,
        platform TEXT NOT NULL,
        delivery_id TEXT,
        event_type TEXT,
        outcome TEXT NOT NULL,
        status_code INTEGER NOT NULL,
        repo_id TEXT,
        event_id TEXT,
        summary TEXT,
        received_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS webhook_deliveries_received ON webhook_deliveries(received_at DESC);
      -- Phase 16 §3.2: automation settings (key/value JSON).
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `);
    // Phase 10c §3.2: idempotent migration for 10b databases (no archived column).
    const taskColumns = this.db.pragma('table_info(tasks)') as { name: string }[];
    if (!taskColumns.some(column => column.name === 'archived')) {
      this.db.exec('ALTER TABLE tasks ADD COLUMN archived INTEGER NOT NULL DEFAULT 0');
    }
    // Phase 16 §3.2: watch task columns (existing rows default to 'schedule').
    if (!taskColumns.some(column => column.name === 'type')) {
      this.db.exec("ALTER TABLE tasks ADD COLUMN type TEXT NOT NULL DEFAULT 'schedule'");
    }
    if (!taskColumns.some(column => column.name === 'watch_pattern')) {
      this.db.exec('ALTER TABLE tasks ADD COLUMN watch_pattern TEXT');
    }
    if (!taskColumns.some(column => column.name === 'watch_actions')) {
      this.db.exec('ALTER TABLE tasks ADD COLUMN watch_actions TEXT');
    }
  }

  close(): void { this.db.close(); }

  insert(event: Event): void {
    this.db.prepare(`INSERT OR IGNORE INTO events
      (id,repo_id,seq,timestamp,category,action,file_path,source,detail,event)
      VALUES (@id,@repoId,@seq,@timestamp,@category,@action,@filePath,@source,@detail,@event)`)
      .run({ ...event, filePath: event.filePath ?? null, detail: JSON.stringify(event.detail), event: JSON.stringify(event) });
  }

  getEvent(seq: number): Event | undefined {
    const row = this.db.prepare('SELECT event FROM events WHERE seq=?').get(seq) as { event: string } | undefined;
    return row ? JSON.parse(row.event) as Event : undefined;
  }

  query(filter: EventFilter): Page<Event> {
    const conditions = ['repo_id = @repoId'];
    if (filter.category) conditions.push('category = @category');
    if (filter.action) conditions.push('action = @action');
    if (filter.from) conditions.push('timestamp >= @from');
    if (filter.to) conditions.push('timestamp <= @to');
    if (filter.q) { conditions.push('file_path LIKE @q ESCAPE \'\\\''); }
    const where = conditions.join(' AND ');
    const params = { ...filter, q: filter.q ? `%${filter.q.replace(/[\\%_]/g, '\\$&')}%` : undefined };
    const total = (this.db.prepare(`SELECT count(*) n FROM events WHERE ${where}`).get(params) as { n: number }).n;
    const rows = this.db.prepare(`SELECT event FROM events WHERE ${where} ORDER BY seq DESC LIMIT @limit OFFSET @offset`)
      .all({ ...params, limit: filter.pageSize, offset: (filter.page - 1) * filter.pageSize }) as { event: string }[];
    return { items: rows.map(row => JSON.parse(row.event) as Event), total, page: filter.page, pageSize: filter.pageSize };
  }

  saveRepo(repo: Repository): void {
    this.db.prepare('INSERT INTO repos(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(repo.id, JSON.stringify(repo));
  }
  getRepo(id: string): Repository | undefined {
    const row = this.db.prepare('SELECT data FROM repos WHERE id=?').get(id) as { data: string } | undefined;
    return row ? JSON.parse(row.data) as Repository : undefined;
  }
  listRepos(): Repository[] {
    return (this.db.prepare('SELECT data FROM repos').all() as { data: string }[]).map(row => JSON.parse(row.data) as Repository);
  }
  saveState(repoId: string, state: RepoState): void {
    this.db.prepare('INSERT INTO repo_state(repo_id,data) VALUES(?,?) ON CONFLICT(repo_id) DO UPDATE SET data=excluded.data').run(repoId, JSON.stringify(state));
  }
  getState<T extends RepoState>(repoId: string): T | undefined {
    const row = this.db.prepare('SELECT data FROM repo_state WHERE repo_id=?').get(repoId) as { data: string } | undefined;
    return row ? JSON.parse(row.data) as T : undefined;
  }
  saveFingerprint(repoId: string, filePath: string, data: unknown): void {
    this.db.prepare('INSERT INTO fp_cache(repo_id,path,data,updated_at) VALUES(?,?,?,?) ON CONFLICT(repo_id,path) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at').run(repoId, filePath, JSON.stringify(data), Date.now());
  }
  deleteFingerprint(repoId: string, filePath: string): void {
    this.db.prepare('DELETE FROM fp_cache WHERE repo_id=? AND path=?').run(repoId, filePath);
  }
  listFingerprints(repoId: string): { path: string; data: unknown }[] {
    return (this.db.prepare('SELECT path,data FROM fp_cache WHERE repo_id=?').all(repoId) as { path: string; data: string }[]).map(row => ({ path: row.path, data: JSON.parse(row.data) }));
  }
  countEvents(repoId?: string): number {
    return repoId
      ? (this.db.prepare('SELECT count(*) n FROM events WHERE repo_id=?').get(repoId) as { n: number }).n
      : (this.db.prepare('SELECT count(*) n FROM events').get() as { n: number }).n;
  }
}
