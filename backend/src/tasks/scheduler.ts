import fs from 'node:fs';
import type { Task } from '@repo-watch/shared';
import type { EventStore } from '../store/eventStore';
import type { Registry } from '../registry';
import type { TaskStore } from './taskStore';
import type { TaskRunner } from './taskRunner';
import { nextRun } from './cron';

export interface TaskSchedulerOptions {
  store: TaskStore;
  runner: TaskRunner;
  registry: Registry;
  events: EventStore;
  now?: () => Date;
  tickMs?: number;
  /** Phase 16 §3.5: gate (e.g. scheduledAutomationEnabled); false → tick no-ops. */
  enabled?: () => boolean;
}

/**
 * Phase 10b §3.5: 15s tick over enabled tasks whose nextRunAt has passed.
 * Due + busy → skipped PREVIOUS_RUN_IN_PROGRESS (never queued); due + idle →
 * run; repo unavailable → skipped REPO_UNAVAILABLE. nextRunAt always advances.
 */
export class TaskScheduler {
  private readonly store: TaskStore;
  private readonly runner: TaskRunner;
  private readonly registry: Registry;
  private readonly events: EventStore;
  private readonly now: () => Date;
  private readonly tickMs: number;
  private readonly enabled: (() => boolean) | undefined;
  private timer?: NodeJS.Timeout;
  private started = false;
  private ticking = false;

  constructor(options: TaskSchedulerOptions) {
    this.store = options.store;
    this.runner = options.runner;
    this.registry = options.registry;
    this.events = options.events;
    this.now = options.now ?? (() => new Date());
    this.tickMs = options.tickMs ?? 15_000;
    this.enabled = options.enabled;
  }

  /**
   * Idempotent start: first recover stale running runs from a previous daemon
   * (marked failed DAEMON_RESTARTED, no event emitted, old pgids never killed),
   * then begin ticking.
   */
  start(): void {
    if (this.started) return;
    this.started = true;
    const nowIso = this.now().toISOString();
    for (const run of this.store.listRunningRuns()) {
      this.store.updateRun(run.id, { status: 'failed', error: 'DAEMON_RESTARTED', finishedAt: nowIso, exitCode: null });
    }
    this.timer = setInterval(() => { void this.tick(); }, this.tickMs);
    this.timer.unref?.();
  }

  /** Idempotent stop: stop ticking, kill every active process group, fail active runs. */
  async stop(): Promise<void> {
    this.started = false;
    if (this.timer) { clearInterval(this.timer); this.timer = undefined; }
    await this.runner.stopAll('DAEMON_STOPPED');
  }

  /** One scheduling pass (exposed for tests; also runs on the interval). */
  async tick(): Promise<void> {
    if (this.enabled && !this.enabled()) return; // gated: no runs/events, nextRunAt untouched
    if (this.ticking) return;
    this.ticking = true;
    try {
      const now = this.now();
      for (const task of this.store.listTasks()) {
        // §3.3: archived tasks are never scheduled (no run/event, nextRunAt untouched).
        if (!task.enabled || task.archived || !task.nextRunAt) continue;
        if (Date.parse(task.nextRunAt) > now.getTime()) continue;
        this.handleDue(task, now);
      }
    } finally {
      this.ticking = false;
    }
  }

  private handleDue(task: Task, now: Date): void {
    // Always advance nextRunAt: a skipped or failed-to-start due time must
    // never loop on the next tick.
    const next = nextRun(task.cron, now);
    if (this.runner.isRunning(task.id)) {
      this.runner.recordSkipped(task, 'schedule', 'PREVIOUS_RUN_IN_PROGRESS');
      this.store.setNextRunAt(task.id, next);
      return;
    }
    const repo = this.registry.get(task.repoId);
    if (!repo || repo.archived || repo.type !== 'local' || !repo.path || !fs.existsSync(repo.path)) {
      this.runner.recordSkipped(task, 'schedule', 'REPO_UNAVAILABLE');
      this.store.setNextRunAt(task.id, next);
      return;
    }
    this.runner.startRun(task, 'schedule');
    this.store.setNextRunAt(task.id, next);
  }
}
