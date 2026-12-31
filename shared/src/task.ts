import { z } from 'zod';

const sha = z.string().regex(/^[0-9a-f]{40}$/, 'expected a full commit SHA');

export const AgentIdSchema = z.enum([
  'pi', 'codebuddy', 'codex', 'claude', 'opencode',
  'gemini', 'cursor-agent', 'goose', 'grok', 'qoder', 'aider',
  'trae', 'zcode', 'copilot', 'kimi',
]);
export type AgentId = z.infer<typeof AgentIdSchema>;

export const TaskRunStatusSchema = z.enum(['running', 'success', 'failed', 'timeout', 'skipped']);
export type TaskRunStatus = z.infer<typeof TaskRunStatusSchema>;

export const TaskRunTriggerSchema = z.enum(['schedule', 'manual', 'watch']);
export type TaskRunTrigger = z.infer<typeof TaskRunTriggerSchema>;

// Phase 16 §3.1 — task types & watch automation.
export const TaskTypeSchema = z.enum(['schedule', 'watch']);
export type TaskType = z.infer<typeof TaskTypeSchema>;

export const WatchActionSchema = z.enum(['add', 'modify', 'rename']);
export type WatchAction = z.infer<typeof WatchActionSchema>;

export const TaskSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(100),
  repoId: z.string().uuid(),
  agent: AgentIdSchema,
  prompt: z.string().min(1).max(10000),
  cron: z.string().max(100), // watch tasks carry ''; schedule validated by routes
  templateId: z.string().nullable(),
  enabled: z.boolean(),
  archived: z.boolean(),
  type: TaskTypeSchema.optional(),
  watchPattern: z.string().max(200).nullable().optional(),
  watchActions: z.array(WatchActionSchema).min(1).max(3).nullable().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  nextRunAt: z.string().datetime().nullable(),
});
export type Task = z.infer<typeof TaskSchema>;

export const TaskRunSchema = z.object({
  id: z.string().uuid(),
  taskId: z.string().uuid(),
  trigger: TaskRunTriggerSchema,
  status: TaskRunStatusSchema,
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime().nullable(),
  exitCode: z.number().int().nullable(),
  commitHash: sha.nullable(),
  error: z.string().nullable(),
  logTail: z.string(),
});
export type TaskRun = z.infer<typeof TaskRunSchema>;

export const TaskTemplateSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  prompt: z.string(),
  suggestedCron: z.string(),
  defaultAgent: AgentIdSchema,
});
export type TaskTemplate = z.infer<typeof TaskTemplateSchema>;

export const TaskAgentInfoSchema = z.object({
  id: AgentIdSchema,
  label: z.string(),
  binary: z.string(),
  path: z.string().nullable(),
  available: z.boolean(),
});
export type TaskAgentInfo = z.infer<typeof TaskAgentInfoSchema>;

export const CreateTaskBodySchema = z.object({
  name: z.string().min(1).max(100),
  repoId: z.string().uuid(),
  agent: AgentIdSchema,
  prompt: z.string().min(1).max(10000),
  type: TaskTypeSchema.optional(),
  cron: z.string().max(100).optional(),
  watchPattern: z.string().min(1).max(200).optional(),
  watchActions: z.array(WatchActionSchema).min(1).max(3).optional(),
  templateId: z.string().nullable().optional().default(null),
  enabled: z.boolean().optional().default(true),
}).superRefine((body, ctx) => {
  if ((body.type ?? 'schedule') === 'schedule') {
    if (body.cron === undefined || body.cron.trim().length === 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'cron is required for schedule tasks', path: ['cron'] });
    }
  } else if (body.watchPattern === undefined || body.watchPattern.trim().length === 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'watchPattern is required for watch tasks', path: ['watchPattern'] });
  }
});
export type CreateTaskBody = z.infer<typeof CreateTaskBodySchema>;

export const UpdateTaskBodySchema = z.object({
  name: z.string().min(1).max(100).optional(),
  agent: AgentIdSchema.optional(),
  prompt: z.string().min(1).max(10000).optional(),
  cron: z.string().max(100).optional(),
  enabled: z.boolean().optional(),
  archived: z.boolean().optional(),
  watchPattern: z.string().min(1).max(200).optional(),
  watchActions: z.array(WatchActionSchema).min(1).max(3).optional(),
}).refine(value => Object.keys(value).length > 0, { message: 'At least one field is required' });
export type UpdateTaskBody = z.infer<typeof UpdateTaskBodySchema>;

// Phase 16 §3.1 — automation settings (sync interval & toggles).
export const SYNC_INTERVAL_OPTIONS = [60_000, 180_000, 300_000, 600_000] as const;
export type SyncIntervalMs = (typeof SYNC_INTERVAL_OPTIONS)[number];
export const SyncIntervalMsSchema = z.union([
  z.literal(60_000), z.literal(180_000), z.literal(300_000), z.literal(600_000),
]);
export const DEFAULT_AUTOMATION_SETTINGS = {
  realtimeAutomationEnabled: true,
  scheduledAutomationEnabled: true,
  syncIntervalMs: 180_000,
} as const;
export const AutomationSettingsSchema = z.object({
  realtimeAutomationEnabled: z.boolean(),
  scheduledAutomationEnabled: z.boolean(),
  syncIntervalMs: SyncIntervalMsSchema,
});
export type AutomationSettings = z.infer<typeof AutomationSettingsSchema>;
export const UpdateAutomationSettingsBodySchema = z.object({
  realtimeAutomationEnabled: z.boolean().optional(),
  scheduledAutomationEnabled: z.boolean().optional(),
  syncIntervalMs: SyncIntervalMsSchema.optional(),
}).refine(value => Object.keys(value).length > 0, { message: 'At least one field is required' });
export type UpdateAutomationSettingsBody = z.infer<typeof UpdateAutomationSettingsBodySchema>;

// Phase 13 §3.1.1 — run detail & cancel contracts (fixed shapes).
export const TaskRunDetailSchema = TaskRunSchema.extend({
  taskName: z.string().min(1),
  log: z.string(),
  logTruncated: z.boolean(),
});
export type TaskRunDetail = z.infer<typeof TaskRunDetailSchema>;

export const CancelRunResponseSchema = z.object({
  runId: z.string().uuid(),
  status: z.literal('failed'),
  error: z.literal('CANCELLED_BY_USER'),
});
export type CancelRunResponse = z.infer<typeof CancelRunResponseSchema>;
