import fs from 'node:fs';
import type { Task, TaskRunStatus, TaskRunTrigger } from '@repo-watch/shared';
import type { AppDatabase } from '../store/db';

/** Persisted run row: TaskRun fields + log path + process identity (§3.2). */
export interface TaskRunRow {
  id: string;
  taskId: string;
  trigger: TaskRunTrigger;
  status: TaskRunStatus;
  startedAt: string;
  finishedAt: string | null;
  exitCode: number | null;
  commitHash: string | null;
  error: string | null;
  logPath: string;
  pid: number | null;
  pgid: number | null;
}

const LOG_TAIL_LIMIT = 2000;
const LOG_DETAIL_LIMIT = 200_000;
/** 200,000 chars × up to 4 bytes per UTF-8 char (spec §3.2.1 bounded window). */
const LOG_DETAIL_BYTE_WINDOW = 800_000;
const TAIL_BYTE_WINDOW = 8_000; // 2000 chars × up to 4 bytes per UTF-8 char

interface TaskRow {
  id: string; name: string; repo_id: string; agent: string; prompt: string; cron: string;
  template_id: string | null; enabled: number; archived: number;
  type: string; watch_pattern: string | null; watch_actions: string | null;
  created_at: string; updated_at: string; next_run_at: string | null;
}

interface RunRow {
  id: string; task_id: string; trigger: string; status: string; started_at: string;
  finished_at: string | null; exit_code: number | null; commit_hash: string | null;
  error: string | null; log_path: string; pid: number | null; pgid: number | null;
}

/** Parse a persisted watch_actions JSON array; invalid/empty → null. */
function parseWatchActions(value: string | null): Task['watchActions'] {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    const valid = ['add', 'modify', 'rename'];
    if (parsed.every(item => valid.includes(item as string))) return parsed as Task['watchActions'];
    return null;
  } catch {
    return null;
  }
}

function toTask(row: TaskRow): Task {
  return {
    id: row.id, name: row.name, repoId: row.repo_id,
    agent: row.agent as Task['agent'], prompt: row.prompt, cron: row.cron,
    templateId: row.template_id, enabled: row.enabled === 1, archived: row.archived === 1,
    type: row.type === 'watch' ? 'watch' : 'schedule',
    watchPattern: row.watch_pattern ?? null,
    watchActions: parseWatchActions(row.watch_actions),
    createdAt: row.created_at, updatedAt: row.updated_at, nextRunAt: row.next_run_at,
  };
}

function toRunRow(row: RunRow): TaskRunRow {
  return {
    id: row.id, taskId: row.task_id, trigger: row.trigger as TaskRunTrigger, status: row.status as TaskRunStatus,
    startedAt: row.started_at, finishedAt: row.finished_at, exitCode: row.exit_code,
    commitHash: row.commit_hash, error: row.error, logPath: row.log_path, pid: row.pid, pgid: row.pgid,
  };
}

/** Bounded tail read: last `byteWindow` bytes from disk (never the whole file),
 * drop a partial UTF-8 sequence at the window start, decode, then truncate to
 * the last `charLimit` characters without splitting surrogate pairs. */
function readLogWindow(logPath: string, byteWindow: number, charLimit: number): { text: string; byteTruncated: boolean } {
  let fd: number;
  try { fd = fs.openSync(logPath, 'r'); } catch { return { text: '', byteTruncated: false }; }
  try {
    const size = fs.fstatSync(fd).size;
    if (size === 0) return { text: '', byteTruncated: false };
    const length = Math.min(size, byteWindow);
    const buffer = Buffer.alloc(length);
    const bytesRead = fs.readSync(fd, buffer, 0, length, size - length);
    const view = trimPartialLeadingUtf8(buffer.subarray(0, bytesRead));
    const text = view.toString('utf8');
    if (text.length <= charLimit) return { text, byteTruncated: size > byteWindow };
    let cut = text.length - charLimit;
    // Never split a surrogate pair when slicing to the character limit.
    const before = text.charCodeAt(cut - 1);
    const after = text.charCodeAt(cut);
    if (before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff) cut++;
    return { text: text.slice(cut), byteTruncated: true };
  } catch {
    return { text: '', byteTruncated: false };
  } finally {
    try { fs.closeSync(fd); } catch { /* ignore */ }
  }
}

/** Read at most the last 2000 characters of a run's log file ('' when absent).
 * Reads only the tail from disk (bounded buffer), never the whole file.
 */
export function readLogTail(logPath: string): string {
  return readLogWindow(logPath, TAIL_BYTE_WINDOW, LOG_TAIL_LIMIT).text;
}

/** Phase 13 §3.2.1: run-detail log read — at most the last 200,000 characters
 * via a bounded 800,000-byte window; reports whether the log was truncated.
 * Missing/unreadable files yield { log: '', logTruncated: false }, never throw.
 */
export function readLogDetail(logPath: string): { log: string; logTruncated: boolean } {
  const { text, byteTruncated } = readLogWindow(logPath, LOG_DETAIL_BYTE_WINDOW, LOG_DETAIL_LIMIT);
  return { log: text, logTruncated: byteTruncated || text.length > LOG_DETAIL_LIMIT };
}

/** Drop bytes at the buffer start that belong to a character cut in half by the window. */
function trimPartialLeadingUtf8(buffer: Buffer): Buffer {
  let start = 0;
  while (start < buffer.length && (buffer[start] & 0xc0) === 0x80) start++; // stray continuations
  if (start >= buffer.length) return buffer.subarray(buffer.length);
  const byte = buffer[start];
  let expected = 1;
  if ((byte & 0xe0) === 0xc0) expected = 2;
  else if ((byte & 0xf0) === 0xe0) expected = 3;
  else if ((byte & 0xf8) === 0xf0) expected = 4;
  if (expected > 1 && start + expected > buffer.length) start += expected; // partial char: nothing valid remains
  return buffer.subarray(start);
}
export class TaskStore {
  constructor(private readonly database: AppDatabase) {}

  // ---- tasks ----
  listTasks(repoId?: string): Task[] {
    const rows = repoId
      ? this.database.db.prepare('SELECT * FROM tasks WHERE repo_id=? ORDER BY created_at ASC').all(repoId) as TaskRow[]
      : this.database.db.prepare('SELECT * FROM tasks ORDER BY created_at ASC').all() as TaskRow[];
    return rows.map(toTask);
  }

  getTask(id: string): Task | undefined {
    const row = this.database.db.prepare('SELECT * FROM tasks WHERE id=?').get(id) as TaskRow | undefined;
    return row ? toTask(row) : undefined;
  }

  insertTask(task: Task): void {
    this.database.db.prepare(`INSERT INTO tasks
      (id,name,repo_id,agent,prompt,cron,template_id,enabled,archived,type,watch_pattern,watch_actions,created_at,updated_at,next_run_at)
      VALUES (@id,@name,@repoId,@agent,@prompt,@cron,@templateId,@enabled,@archived,@type,@watchPattern,@watchActions,@createdAt,@updatedAt,@nextRunAt)`)
      .run({
        ...task,
        enabled: task.enabled ? 1 : 0, archived: task.archived ? 1 : 0,
        type: task.type ?? 'schedule',
        watchPattern: task.watchPattern ?? null,
        watchActions: task.watchActions ? JSON.stringify(task.watchActions) : null,
      });
  }

  updateTask(task: Task): void {
    this.database.db.prepare(`UPDATE tasks SET
      name=@name, repo_id=@repoId, agent=@agent, prompt=@prompt, cron=@cron, template_id=@templateId,
      enabled=@enabled, archived=@archived, type=@type, watch_pattern=@watchPattern, watch_actions=@watchActions,
      created_at=@createdAt, updated_at=@updatedAt, next_run_at=@nextRunAt
      WHERE id=@id`).run({
        ...task,
        enabled: task.enabled ? 1 : 0, archived: task.archived ? 1 : 0,
        type: task.type ?? 'schedule',
        watchPattern: task.watchPattern ?? null,
        watchActions: task.watchActions ? JSON.stringify(task.watchActions) : null,
      });
  }

  setNextRunAt(id: string, nextRunAt: string | null): void {
    this.database.db.prepare('UPDATE tasks SET next_run_at=? WHERE id=?').run(nextRunAt, id);
  }

  /** Deletes the task row and all of its runs (§3.5 delete-while-running step ③). */
  deleteTask(id: string): void {
    const transaction = this.database.db.transaction(() => {
      this.database.db.prepare('DELETE FROM task_runs WHERE task_id=?').run(id);
      this.database.db.prepare('DELETE FROM tasks WHERE id=?').run(id);
    });
    transaction();
  }

  // ---- runs ----
  createRun(run: TaskRunRow): void {
    this.database.db.prepare(`INSERT INTO task_runs
      (id,task_id,trigger,status,started_at,finished_at,exit_code,commit_hash,error,log_path,pid,pgid)
      VALUES (@id,@taskId,@trigger,@status,@startedAt,@finishedAt,@exitCode,@commitHash,@error,@logPath,@pid,@pgid)`)
      .run(run);
  }

  getRun(id: string): TaskRunRow | undefined {
    const row = this.database.db.prepare('SELECT * FROM task_runs WHERE id=?').get(id) as RunRow | undefined;
    return row ? toRunRow(row) : undefined;
  }

  /** Partial update; only the given columns are written. */
  updateRun(id: string, patch: Partial<Pick<TaskRunRow, 'status' | 'finishedAt' | 'exitCode' | 'commitHash' | 'error' | 'pid' | 'pgid'>>): void {
    const entries = Object.entries(patch).filter(([, value]) => value !== undefined);
    if (entries.length === 0) return;
    const columns: Record<string, string> = {
      status: 'status', finishedAt: 'finished_at', exitCode: 'exit_code',
      commitHash: 'commit_hash', error: 'error', pid: 'pid', pgid: 'pgid',
    };
    const set = entries.map(([key]) => `${columns[key]}=@${key}`).join(', ');
    this.database.db.prepare(`UPDATE task_runs SET ${set} WHERE id=@id`).run({ id, ...patch });
  }

  listRuns(taskId: string, limit = 20): TaskRunRow[] {
    const rows = this.database.db.prepare('SELECT * FROM task_runs WHERE task_id=? ORDER BY started_at DESC, rowid DESC LIMIT ?')
      .all(taskId, limit) as RunRow[];
    return rows.map(toRunRow);
  }

  hasRunningRun(taskId: string): boolean {
    const row = this.database.db.prepare("SELECT 1 AS present FROM task_runs WHERE task_id=? AND status='running' LIMIT 1").get(taskId) as { present: number } | undefined;
    return Boolean(row);
  }

  listRunningRuns(): TaskRunRow[] {
    return (this.database.db.prepare("SELECT * FROM task_runs WHERE status='running'").all() as RunRow[]).map(toRunRow);
  }

  /** All runs in a non-terminal state? Only 'running' is non-terminal. */
  runCount(taskId: string): number {
    return (this.database.db.prepare('SELECT count(*) AS n FROM task_runs WHERE task_id=?').get(taskId) as { n: number }).n;
  }
}
