import { describe, expect, it } from 'vitest';
import { SearchResponseSchema, OverviewStatsSchema, WebhookDeliverySchema, WebhookDeliveryListSchema } from '../src/api';
import { EventSchema } from '../src/event';
import { RepositorySchema } from '../src/repository';
import { TaskSchema, TaskRunDetailSchema, CancelRunResponseSchema, TaskRunTriggerSchema, TaskTypeSchema, WatchActionSchema, CreateTaskBodySchema, UpdateTaskBodySchema, AutomationSettingsSchema, UpdateAutomationSettingsBodySchema, SYNC_INTERVAL_OPTIONS, DEFAULT_AUTOMATION_SETTINGS } from '../src/task';

const REPO = {
  id: '5e2a0a15-1b2c-4c3d-8d4e-5f6a7b8c9d0e',
  name: 'demo',
  type: 'local' as const,
  path: '/tmp/demo',
  isGit: true,
  archived: false,
  watchOptions: { fsWatch: true, gitPoll: true, cloudPoll: false },
  createdAt: '2026-12-01T00:00:00.000Z',
  lastSyncedAt: null,
};
const TASK = {
  id: '6f3b1b26-2c3d-4d4e-9e5f-6a7b8c9d0e1f',
  name: '每日资讯',
  repoId: REPO.id,
  agent: 'pi' as const,
  prompt: 'p',
  cron: '0 8 * * *',
  templateId: null,
  enabled: true,
  archived: false,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  nextRunAt: null,
};
const EVENT = {
  id: '7a4c2c37-3d4e-4e5f-af6a-7b8c9d0e1f2a',
  repoId: REPO.id,
  seq: 1,
  timestamp: '2026-12-24T12:00:00.000Z',
  category: 'file' as const,
  action: 'add',
  filePath: 'a.md',
  source: 'local-fs' as const,
  detail: { action: 'add', sizeBytes: 12, isBinary: false },
};

describe('Phase 12 §3.1 SearchResponseSchema', () => {
  it('parses a valid response (reusing Repository/Task/Event schemas)', () => {
    const parsed = SearchResponseSchema.parse({ query: 'demo', repos: [REPO], tasks: [TASK], events: [EVENT] });
    expect(parsed.query).toBe('demo');
    expect(parsed.repos).toHaveLength(1);
    expect(() => RepositorySchema.parse(REPO)).not.toThrow();
    expect(() => TaskSchema.parse(TASK)).not.toThrow();
    expect(() => EventSchema.parse(EVENT)).not.toThrow();
  });

  it('rejects invalid shapes (missing fields, wrong types)', () => {
    expect(() => SearchResponseSchema.parse({ query: 'x', repos: 'nope', tasks: [], events: [] })).toThrow();
    expect(() => SearchResponseSchema.parse({ repos: [], tasks: [], events: [] })).toThrow(); // query missing
    expect(() => SearchResponseSchema.parse({ query: 'x', repos: [{ ...REPO, id: 'not-uuid' }], tasks: [], events: [] })).toThrow();
    expect(() => SearchResponseSchema.parse({ query: 'x', repos: [], tasks: [{ ...TASK, agent: 'evil' }], events: [] })).toThrow();
    expect(() => SearchResponseSchema.parse({ query: 'x', repos: [], tasks: [], events: [{ ...EVENT, seq: 'one' }] })).toThrow();
  });
});

describe('Phase 12 §3.1 OverviewStatsSchema', () => {
  const valid = {
    days: 30,
    totals: { total: 3, file: 1, git: 1, cloud: 0, task: 1 },
    daily: [{ date: '2026-12-24', count: 2 }, { date: '2026-12-25', count: 1 }],
    topRepos: [{ repoId: REPO.id, name: 'demo', count: 3 }],
  };

  it('parses a valid payload', () => {
    expect(OverviewStatsSchema.parse(valid)).toMatchObject({ days: 30 });
  });

  it('rejects bad daily date format / negative counts / zero-or-negative topRepos / missing totals fields', () => {
    expect(() => OverviewStatsSchema.parse({ ...valid, daily: [{ date: '2026-12-2', count: 0 }] })).toThrow(); // date format
    expect(() => OverviewStatsSchema.parse({ ...valid, daily: [{ date: '2026-12-24', count: -1 }] })).toThrow(); // negative
    expect(() => OverviewStatsSchema.parse({ ...valid, topRepos: [{ repoId: REPO.id, name: 'x', count: 0 }] })).toThrow(); // 0 not positive
    expect(() => OverviewStatsSchema.parse({ ...valid, topRepos: [{ repoId: REPO.id, name: 'x', count: -2 }] })).toThrow();
    const missing = { ...valid } as Record<string, unknown>;
    delete missing.totals;
    expect(() => OverviewStatsSchema.parse(missing)).toThrow(); // totals missing
    expect(() => OverviewStatsSchema.parse({ ...valid, totals: { total: 1, file: 1, git: 0, cloud: 0 } })).toThrow(); // task missing
    expect(() => OverviewStatsSchema.parse({ ...valid, days: 0 })).toThrow();
    expect(() => OverviewStatsSchema.parse({ ...valid, days: 2.5 })).toThrow();
  });
});
describe('Phase 13 §3.1 TaskRunDetailSchema & CancelRunResponseSchema', () => {
  const RUN = {
    id: '8b5d3d48-4e5f-4f6a-b07b-8c9d0e1f2a3b',
    taskId: '9c6e4e59-5f6a-4a7b-c18c-9d0e1f2a3b4c',
    trigger: 'manual' as const,
    status: 'success' as const,
    startedAt: '2026-12-24T08:00:00.000Z',
    finishedAt: '2026-12-24T08:01:05.000Z',
    exitCode: 0,
    commitHash: null,
    error: null,
    logTail: 'tail text',
  };
  it('TaskRunDetail parses valid detail (TaskRun fields + taskName + log + logTruncated)', () => {
    const parsed = TaskRunDetailSchema.parse({ ...RUN, taskName: '每日资讯', log: 'full log', logTruncated: false });
    expect(parsed.taskName).toBe('每日资讯');
    expect(parsed.logTail).toBe('tail text');
  });
  it('TaskRunDetail rejects bad logTruncated / missing taskName / bad base fields', () => {
    expect(() => TaskRunDetailSchema.parse({ ...RUN, taskName: 'x', log: '', logTruncated: 'yes' })).toThrow();
    expect(() => TaskRunDetailSchema.parse({ ...RUN, log: '', logTruncated: false })).toThrow(); // taskName missing
    expect(() => TaskRunDetailSchema.parse({ ...RUN, taskName: '', log: '', logTruncated: false })).toThrow(); // empty taskName
    expect(() => TaskRunDetailSchema.parse({ ...RUN, taskName: 'x', log: '', logTruncated: false, status: 'exploded' })).toThrow();
  });
  it('CancelRunResponse parses the fixed shape and rejects other status/error values', () => {
    expect(CancelRunResponseSchema.parse({ runId: RUN.id, status: 'failed', error: 'CANCELLED_BY_USER' })).toMatchObject({ status: 'failed' });
    expect(() => CancelRunResponseSchema.parse({ runId: RUN.id, status: 'success', error: 'CANCELLED_BY_USER' })).toThrow();
    expect(() => CancelRunResponseSchema.parse({ runId: RUN.id, status: 'failed', error: 'TIMEOUT' })).toThrow();
    expect(() => CancelRunResponseSchema.parse({ runId: 'not-uuid', status: 'failed', error: 'CANCELLED_BY_USER' })).toThrow();
  });
});

describe('Phase 13 §3.1 WebhookDelivery schemas', () => {
  const DELIVERY = {
    id: 'ad7e5f6a-6a7b-4b8c-d29d-0e1f2a3b4c5d',
    platform: 'github' as const,
    deliveryId: 'gh-123',
    eventType: 'push',
    outcome: 'accepted' as const,
    statusCode: 200,
    repoId: 'be8f6a7b-7b8c-4c9d-e3ae-1f2a3b4c5d6e',
    eventId: 'cf9a7b8c-8c9d-4dae-f4bf-2a3b4c5d6e7f',
    summary: 'cloud_push',
    receivedAt: '2026-12-24T09:00:00.000Z',
  };
  it('WebhookDelivery parses valid records for all 6 outcomes and both platforms', () => {
    for (const outcome of ['accepted', 'ignored', 'unmatched', 'invalid_signature', 'invalid_payload', 'secret_unconfigured'] as const) {
      expect(() => WebhookDeliverySchema.parse({ ...DELIVERY, outcome })).not.toThrow();
    }
    expect(() => WebhookDeliverySchema.parse({ ...DELIVERY, platform: 'gitlab', repoId: null, eventId: null, summary: null, deliveryId: null, eventType: null })).not.toThrow();
  });
  it('WebhookDelivery rejects bad platform/outcome/eventId/statusCode', () => {
    expect(() => WebhookDeliverySchema.parse({ ...DELIVERY, platform: 'gitea' })).toThrow();
    expect(() => WebhookDeliverySchema.parse({ ...DELIVERY, outcome: 'ok' })).toThrow();
    expect(() => WebhookDeliverySchema.parse({ ...DELIVERY, eventId: 'not-uuid' })).toThrow();
    expect(() => WebhookDeliverySchema.parse({ ...DELIVERY, statusCode: 20.5 })).toThrow();
    expect(() => WebhookDeliverySchema.parse({ ...DELIVERY, repoId: 'nope' })).toThrow();
    expect(() => WebhookDeliverySchema.parse({ ...DELIVERY, receivedAt: 'yesterday' })).toThrow();
  });
  it('WebhookDeliveryList parses {items,total} and rejects negative total / non-array items', () => {
    expect(WebhookDeliveryListSchema.parse({ items: [DELIVERY], total: 1 })).toMatchObject({ total: 1 });
    expect(() => WebhookDeliveryListSchema.parse({ items: [DELIVERY], total: -1 })).toThrow();
    expect(() => WebhookDeliveryListSchema.parse({ items: 'nope', total: 0 })).toThrow();
    expect(() => WebhookDeliveryListSchema.parse({ total: 0 })).toThrow();
  });
});
describe('Phase 16 §3.1 TaskType / WatchAction / Task extensions', () => {
  const WATCH_TASK = {
    id: 'aa1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
    name: '会议纪要',
    repoId: '5e2a0a15-1b2c-4c3d-8d4e-5f6a7b8c9d0e',
    agent: 'pi' as const,
    prompt: '整理 {{file}}',
    cron: '',
    templateId: null,
    enabled: true,
    archived: false,
    type: 'watch' as const,
    watchPattern: 'meetings/**/*.md',
    watchActions: ['add', 'modify'],
    createdAt: '2026-12-31T00:00:00.000Z',
    updatedAt: '2026-12-31T00:00:00.000Z',
    nextRunAt: null,
  };
  it('TaskSchema parses watch tasks with type/watchPattern/watchActions and schedule tasks without them', () => {
    expect(() => TaskSchema.parse(WATCH_TASK)).not.toThrow();
    expect(() => TaskSchema.parse({ ...WATCH_TASK, type: undefined, watchPattern: undefined, watchActions: undefined, cron: '0 8 * * *' })).not.toThrow();
    expect(() => TaskSchema.parse({ ...WATCH_TASK, watchActions: ['explode'] })).toThrow();
    expect(() => TaskSchema.parse({ ...WATCH_TASK, watchActions: [] })).toThrow();
    expect(() => TaskSchema.parse({ ...WATCH_TASK, watchPattern: 'x'.repeat(201) })).toThrow();
    expect(() => TaskSchema.parse({ ...WATCH_TASK, type: 'realtime' })).toThrow();
    expect(TaskRunTriggerSchema.parse('watch')).toBe('watch');
  });
  it('CreateTaskBodySchema: schedule requires cron; watch requires watchPattern; watch valid passes', () => {
    expect(() => CreateTaskBodySchema.parse({ name: 'x', repoId: WATCH_TASK.repoId, agent: 'pi', prompt: 'p', cron: '0 8 * * *' })).not.toThrow();
    expect(() => CreateTaskBodySchema.parse({ name: 'x', repoId: WATCH_TASK.repoId, agent: 'pi', prompt: 'p' })).toThrow(); // schedule, no cron
    expect(() => CreateTaskBodySchema.parse({ name: 'x', repoId: WATCH_TASK.repoId, agent: 'pi', prompt: 'p', cron: '   ' })).toThrow();
    expect(() => CreateTaskBodySchema.parse({ name: 'x', repoId: WATCH_TASK.repoId, agent: 'pi', prompt: 'p', type: 'watch' })).toThrow(); // no pattern
    expect(() => CreateTaskBodySchema.parse({ name: 'x', repoId: WATCH_TASK.repoId, agent: 'pi', prompt: 'p', type: 'watch', watchPattern: 'a/*.md' })).not.toThrow();
    expect(() => CreateTaskBodySchema.parse({ name: 'x', repoId: WATCH_TASK.repoId, agent: 'pi', prompt: 'p', type: 'watch', watchPattern: 'a/*.md', watchActions: ['add', 'modify', 'rename'] })).not.toThrow();
    expect(() => CreateTaskBodySchema.parse({ name: 'x', repoId: WATCH_TASK.repoId, agent: 'pi', prompt: 'p', type: 'watch', watchPattern: 'a/*.md', watchActions: [] })).toThrow();
  });
  it('UpdateTaskBodySchema accepts watchPattern/watchActions; still requires at least one field', () => {
    expect(() => UpdateTaskBodySchema.parse({ watchPattern: 'a/*.md' })).not.toThrow();
    expect(() => UpdateTaskBodySchema.parse({ watchActions: ['rename'] })).not.toThrow();
    expect(() => UpdateTaskBodySchema.parse({})).toThrow();
  });
});

describe('Phase 16 §3.1 AutomationSettings schemas', () => {
  it('AutomationSettings parses valid values and rejects unknown intervals/booleans', () => {
    expect(() => AutomationSettingsSchema.parse({ realtimeAutomationEnabled: true, scheduledAutomationEnabled: false, syncIntervalMs: 180_000 })).not.toThrow();
    for (const interval of [60_000, 180_000, 300_000, 600_000]) {
      expect(() => AutomationSettingsSchema.parse({ realtimeAutomationEnabled: true, scheduledAutomationEnabled: true, syncIntervalMs: interval })).not.toThrow();
    }
    expect(() => AutomationSettingsSchema.parse({ realtimeAutomationEnabled: true, scheduledAutomationEnabled: true, syncIntervalMs: 120_000 })).toThrow();
    expect(() => AutomationSettingsSchema.parse({ realtimeAutomationEnabled: 'yes', scheduledAutomationEnabled: true, syncIntervalMs: 180_000 })).toThrow();
    expect(DEFAULT_AUTOMATION_SETTINGS).toEqual({ realtimeAutomationEnabled: true, scheduledAutomationEnabled: true, syncIntervalMs: 180_000 });
    expect(SYNC_INTERVAL_OPTIONS).toEqual([60_000, 180_000, 300_000, 600_000]);
  });
  it('UpdateAutomationSettingsBodySchema: at least one field, valid interval subset only', () => {
    expect(() => UpdateAutomationSettingsBodySchema.parse({ syncIntervalMs: 60_000 })).not.toThrow();
    expect(() => UpdateAutomationSettingsBodySchema.parse({ realtimeAutomationEnabled: false })).not.toThrow();
    expect(() => UpdateAutomationSettingsBodySchema.parse({})).toThrow();
    expect(() => UpdateAutomationSettingsBodySchema.parse({ syncIntervalMs: 12345 })).toThrow();
    expect(() => UpdateAutomationSettingsBodySchema.parse({ syncIntervalMs: 180_000, scheduledAutomationEnabled: true })).not.toThrow();
  });
});
