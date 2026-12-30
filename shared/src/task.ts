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

export const TaskRunTriggerSchema = z.enum(['schedule', 'manual']);
export type TaskRunTrigger = z.infer<typeof TaskRunTriggerSchema>;

export const TaskSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(100),
  repoId: z.string().uuid(),
  agent: AgentIdSchema,
  prompt: z.string().min(1).max(10000),
  cron: z.string().min(1).max(100),
  templateId: z.string().nullable(),
  enabled: z.boolean(),
  archived: z.boolean(),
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
  cron: z.string().min(1).max(100),
  templateId: z.string().nullable().optional().default(null),
  enabled: z.boolean().optional().default(true),
});
export type CreateTaskBody = z.infer<typeof CreateTaskBodySchema>;

export const UpdateTaskBodySchema = z.object({
  name: z.string().min(1).max(100).optional(),
  agent: AgentIdSchema.optional(),
  prompt: z.string().min(1).max(10000).optional(),
  cron: z.string().min(1).max(100).optional(),
  enabled: z.boolean().optional(),
  archived: z.boolean().optional(),
}).refine(value => Object.keys(value).length > 0, { message: 'At least one field is required' });
export type UpdateTaskBody = z.infer<typeof UpdateTaskBodySchema>;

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
