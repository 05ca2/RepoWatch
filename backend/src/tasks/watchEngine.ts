import fs from 'node:fs';
import type { Event } from '@repo-watch/shared';
import type { EventStore } from '../store/eventStore';
import type { Registry } from '../registry';
import type { TaskStore } from './taskStore';
import type { TaskRunner } from './taskRunner';
import { matchWatchPattern } from './watchPattern';
import type { Task } from '@repo-watch/shared';

export interface TaskWatchEngineOptions {
  store: TaskStore;
  runner: TaskRunner;
  registry: Registry;
  events: EventStore;
  /** Daemon passes realtimeAutomationEnabled; default always enabled. */
  enabled?: () => boolean;
  /** Minimum gap between two triggers of the same task+path (spec §3.4). */
  cooldownMs?: number;
  now?: () => Date;
}

const WATCH_ACTIONS_DEFAULT = ['add', 'modify'] as const;

/**
 * Phase 16 §3.4: realtime watch automation. Subscribes to the event store and
 * starts a runner execution whenever a file event matches an enabled watch
 * task's repo, pattern and actions. Per task+path cooldown dampens bursts;
 * running tasks are silently skipped; unavailable repos record a skipped run.
 */
export class TaskWatchEngine {
  private readonly store: TaskStore;
  private readonly runner: TaskRunner;
  private readonly registry: Registry;
  private readonly events: EventStore;
  private readonly enabled: () => boolean;
  private readonly cooldownMs: number;
  private readonly now: () => Date;
  private readonly lastTriggered = new Map<string, number>();
  private unsubscribe: (() => void) | null = null;

  constructor(options: TaskWatchEngineOptions) {
    this.store = options.store;
    this.runner = options.runner;
    this.registry = options.registry;
    this.events = options.events;
    this.enabled = options.enabled ?? (() => true);
    this.cooldownMs = options.cooldownMs ?? 30_000;
    this.now = options.now ?? (() => new Date());
  }

  /** Idempotent: subscribes to file events once. */
  start(): void {
    if (this.unsubscribe) return;
    this.unsubscribe = this.events.onEvent(event => this.handleEvent(event));
  }

  /** Idempotent: unsubscribes. */
  stop(): void {
    if (!this.unsubscribe) return;
    this.unsubscribe();
    this.unsubscribe = null;
  }

  /** Testable entry point; also the subscription callback. */
  handleEvent(event: Event): void {
    if (!this.enabled()) return;
    // Only file add/modify/rename events with a path (rename: filePath = newPath).
    if (event.category !== 'file') return;
    if (event.action !== 'add' && event.action !== 'modify' && event.action !== 'rename') return;
    if (!event.filePath) return;

    const tasks = this.store.listTasks().filter(task => (task.type ?? 'schedule') === 'watch' && task.enabled && !task.archived && task.repoId === event.repoId);
    for (const task of tasks) {
      try {
        this.processTask(task, event);
      } catch (error) {
        // One failing task must not interrupt the others; warn without sensitive data.
        console.warn(`repo-watch: watch task ${task.id} handling failed (${error instanceof Error ? error.message : 'unknown error'})`);
      }
    }
  }

  private processTask(task: Task, event: Event): void {
    // Re-narrow here (the caller narrows before dispatch; keep this safe).
    if (event.action !== 'add' && event.action !== 'modify' && event.action !== 'rename') return;
    const filePath = event.filePath;
    if (!filePath) return;
    const actions = task.watchActions ?? [...WATCH_ACTIONS_DEFAULT];
    if (!actions.includes(event.action)) return;
    if (!task.watchPattern || !matchWatchPattern(task.watchPattern, filePath)) return;

    // Cooldown per task+path: within the window → silent skip; passing the
    // check records the timestamp immediately (even if later steps skip).
    const cooldownKey = `${task.id}\u0000${filePath}`;
    const last = this.lastTriggered.get(cooldownKey);
    const nowMs = this.now().getTime();
    if (last !== undefined && nowMs - last < this.cooldownMs) return;
    this.lastTriggered.set(cooldownKey, nowMs);

    const repository = this.registry.get(task.repoId);
    if (!repository || repository.archived || repository.type !== 'local' || !repository.path || !fs.existsSync(repository.path)) {
      this.runner.recordSkipped(task, 'watch', 'REPO_UNAVAILABLE');
      return;
    }
    if (this.runner.isRunning(task.id)) return; // silent skip, avoid event floods
    this.runner.startRun(task, 'watch', { filePath });
  }
}
