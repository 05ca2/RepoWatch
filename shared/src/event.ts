import { z } from 'zod';

const sha = z.string().regex(/^[0-9a-f]{40}$/, 'expected a full commit SHA');

export const FileActionSchema = z.enum(['add', 'modify', 'delete', 'rename']);
export const GitActionSchema = z.enum(['commit', 'push', 'pull', 'fetch', 'merge', 'branch', 'tag']);
export const CloudActionSchema = z.enum(['cloud_push', 'pr_open', 'pr_merge', 'pr_close', 'issue_open', 'issue_close']);
export const EventCategorySchema = z.enum(['file', 'git', 'cloud', 'task']);
export const EventSourceSchema = z.enum(['local-fs', 'local-git', 'github', 'gitlab', 'task-scheduler']);

export const EventDetailSchema = z.discriminatedUnion('action', [
  z.object({ action: z.enum(['add', 'modify', 'delete']), sizeBytes: z.number().int().nonnegative().nullable(), isBinary: z.boolean() }),
  z.object({ action: z.literal('rename'), oldPath: z.string().min(1), newPath: z.string().min(1), similarity: z.number().min(0).max(1) }),
  z.object({ action: z.literal('commit'), commitHash: sha, message: z.string(), author: z.string(), branch: z.string(), filesChanged: z.number().int().nonnegative(), insertions: z.number().int().nonnegative(), deletions: z.number().int().nonnegative() }),
  z.object({ action: z.literal('push'), branch: z.string().min(1), fromHash: sha, toHash: sha, commitCount: z.number().int().nonnegative() }),
  z.object({ action: z.enum(['pull', 'fetch', 'merge']), branch: z.string().min(1), fromHash: sha, toHash: sha }),
  z.object({ action: z.enum(['branch', 'tag']), refName: z.string().min(1), op: z.enum(['create', 'delete']) }),
  z.object({ action: z.literal('cloud_push'), ref: z.string(), beforeHash: z.string(), afterHash: z.string(), commitCount: z.number().int().nonnegative(), pusher: z.string() }),
  z.object({ action: z.enum(['pr_open', 'pr_merge', 'pr_close']), number: z.number().int().positive(), title: z.string(), author: z.string(), url: z.string().url() }),
  z.object({ action: z.enum(['issue_open', 'issue_close']), number: z.number().int().positive(), title: z.string(), author: z.string(), url: z.string().url() }),
  z.object({
    action: z.literal('task_run'),
    taskId: z.string().uuid(), taskName: z.string(),
    runId: z.string().uuid(),
    status: z.enum(['success', 'failed', 'timeout', 'skipped']),
    commitHash: sha.nullable(), exitCode: z.number().int().nullable(),
  }),
]);

export const EventSchema = z.object({
  id: z.string().uuid(),
  repoId: z.string().uuid(),
  seq: z.number().int().positive(),
  timestamp: z.string().datetime(),
  category: EventCategorySchema,
  action: z.enum(['add', 'modify', 'delete', 'rename', 'commit', 'push', 'pull', 'fetch', 'merge', 'branch', 'tag', 'cloud_push', 'pr_open', 'pr_merge', 'pr_close', 'issue_open', 'issue_close', 'task_run']),
  filePath: z.string().optional(),
  source: EventSourceSchema,
  detail: EventDetailSchema,
}).superRefine((event, ctx) => {
  if (event.action !== event.detail.action) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'action must match detail.action', path: ['action'] });
  }
  if (event.action === 'rename' && event.detail.action === 'rename' && event.filePath !== event.detail.newPath) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'rename filePath must be newPath', path: ['filePath'] });
  }
});

export type Event = z.infer<typeof EventSchema>;
export type EventDetail = z.infer<typeof EventDetailSchema>;
export type FileAction = z.infer<typeof FileActionSchema>;
export type GitAction = z.infer<typeof GitActionSchema>;
export type CloudAction = z.infer<typeof CloudActionSchema>;
export type NewEvent = Omit<Event, 'id' | 'seq' | 'timestamp'> & { id?: string; timestamp?: string };

export const EventFilterSchema = z.object({
  repoId: z.string().uuid(),
  category: EventCategorySchema.optional(),
  action: z.string().optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  q: z.string().optional(),
  page: z.number().int().positive().default(1),
  pageSize: z.number().int().positive().max(200).default(50),
});
export type EventFilter = z.infer<typeof EventFilterSchema>;
export interface Page<T> { items: T[]; total: number; page: number; pageSize: number; }
