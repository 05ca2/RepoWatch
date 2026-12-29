import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { AppDatabase } from '../src/store/db';
import { TaskStore } from '../src/tasks/taskStore';
import { temporaryDirectory } from './helpers';

const cleanups: (() => void)[] = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });

describe('Phase 10c §4.1 old-database migration', () => {
  it('adds the archived column to a 10b database, keeps old rows archived=false, and is idempotent', async () => {
    const home = await temporaryDirectory();
    cleanups.push(() => fs.rmSync(home, { recursive: true, force: true }));
    const file = path.join(home, 'old.db');

    // Build a 10b-shaped database: tasks table WITHOUT the archived column.
    const raw = new Database(file);
    raw.exec(`CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, repo_id TEXT NOT NULL, agent TEXT NOT NULL,
      prompt TEXT NOT NULL, cron TEXT NOT NULL, template_id TEXT,
      enabled INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      next_run_at TEXT
    )`);
    raw.prepare(`INSERT INTO tasks
      (id,name,repo_id,agent,prompt,cron,template_id,enabled,created_at,updated_at,next_run_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .run('task-old', '旧任务', 'repo-1', 'pi', '你好', '0 8 * * *', null, 1,
        '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', null);
    raw.close();

    const db = new AppDatabase(file);
    const columns = db.db.pragma('table_info(tasks)') as { name: string }[];
    expect(columns.some(column => column.name === 'archived')).toBe(true);
    const store = new TaskStore(db);
    const task = store.getTask('task-old')!;
    expect(task).toBeTruthy();
    expect(task).toMatchObject({ id: 'task-old', name: '旧任务', agent: 'pi', archived: false, enabled: true, cron: '0 8 * * *' });
    // can persist archived on the migrated row
    store.updateTask({ ...task, archived: true });
    expect(store.getTask('task-old')!.archived).toBe(true);
    db.close();

    // Constructing again is idempotent: no duplicate column, data preserved.
    const again = new AppDatabase(file);
    const columnsAgain = again.db.pragma('table_info(tasks)') as { name: string }[];
    expect(columnsAgain.filter(column => column.name === 'archived')).toHaveLength(1);
    const againStore = new TaskStore(again);
    expect(againStore.getTask('task-old')!.archived).toBe(true);
    expect(againStore.getTask('task-old')!.name).toBe('旧任务');
    expect(againStore.listTasks()).toHaveLength(1);
    again.close();
  });

  it('fresh databases already contain the archived column and default new tasks to archived=false', async () => {
    const home = await temporaryDirectory();
    cleanups.push(() => fs.rmSync(home, { recursive: true, force: true }));
    const file = path.join(home, 'fresh.db');
    const db = new AppDatabase(file);
    const columns = db.db.pragma('table_info(tasks)') as { name: string }[];
    expect(columns.some(column => column.name === 'archived')).toBe(true);
    const store = new TaskStore(db);
    store.insertTask({
      id: 'task-new', name: '新任务', repoId: 'repo-1', agent: 'pi', prompt: 'p', cron: '0 8 * * *',
      templateId: null, enabled: true, archived: false,
      createdAt: '2026-12-29T00:00:00.000Z', updatedAt: '2026-12-29T00:00:00.000Z', nextRunAt: null,
    });
    expect(store.getTask('task-new')!.archived).toBe(false);
    expect(store.listTasks()).toHaveLength(1);
    db.close();
  });
});
