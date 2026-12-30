import { z } from 'zod';
import { EventCategorySchema, EventSchema } from './event';
import { RepositorySchema, WatchOptionsSchema } from './repository';
import { TaskSchema } from './task';

export const PREVIEW_LIMIT_BYTES = 50 * 1024 * 1024;
export const FileEntrySchema = z.object({
  path: z.string(), name: z.string(), type: z.enum(['file', 'dir']),
  size: z.number().nonnegative(), modifiedAt: z.string().datetime(), previewable: z.boolean(),
});
export type FileEntry = z.infer<typeof FileEntrySchema>;

export const RegisterRepositoryBodySchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('local'), path: z.string(), watchOptions: WatchOptionsSchema.partial().optional() }),
  z.object({ type: z.enum(['github', 'gitlab']), remoteUrl: z.string(), credentialId: z.string().uuid() }),
]);
export type RegisterRepositoryBody = z.infer<typeof RegisterRepositoryBodySchema>;
export const ScanResultSchema = z.object({
  found: z.array(z.object({ path: z.string(), name: z.string() })),
  registered: z.array(RepositorySchema),
});
export type ScanResult = z.infer<typeof ScanResultSchema>;
export const RepoStatusSchema = z.object({
  id: z.string().uuid(), lastSyncedAt: z.string().datetime().nullable(), watcherState: z.enum(['running', 'stopped', 'error']),
});
export type RepoStatus = z.infer<typeof RepoStatusSchema>;
export const StatusResponseSchema = z.object({ uptime: z.number().nonnegative(), repos: z.array(RepoStatusSchema) });
export type StatusResponse = z.infer<typeof StatusResponseSchema>;
export const CloudRepoSchema = z.object({ id: z.string(), name: z.string(), url: z.string().url() });
export type CloudRepo = z.infer<typeof CloudRepoSchema>;
export const CloudCredentialMetaSchema = z.object({ id: z.string().uuid(), platform: z.enum(['github', 'gitlab']), scopes: z.array(z.string()), createdAt: z.string().datetime() });
export type CloudCredentialMeta = z.infer<typeof CloudCredentialMetaSchema>;
export const ApiErrorBodySchema = z.object({ error: z.object({ code: z.string(), message: z.string(), details: z.record(z.unknown()).optional() }) });
export type ApiErrorBody = z.infer<typeof ApiErrorBodySchema>;
// Phase 7 §3.6 — webhook secret management contract (fixed shapes).
export const WebhookConfigSchema = z.object({
  secretConfigured: z.boolean(),
  githubUrl: z.string().url(),
  gitlabUrl: z.string().url(),
  tunnelHint: z.string(),
});
export type WebhookConfig = z.infer<typeof WebhookConfigSchema>;
export const WebhookSecretRotateResponseSchema = z.object({ secret: z.string().min(1) });
export type WebhookSecretRotateResponse = z.infer<typeof WebhookSecretRotateResponseSchema>;
export const EventQuerySchema = z.object({
  category: EventCategorySchema.optional(), action: z.string().optional(),
  from: z.string().datetime().optional(), to: z.string().datetime().optional(), q: z.string().optional(),
  page: z.coerce.number().int().positive().default(1), pageSize: z.coerce.number().int().positive().max(200).default(50),
});
export type EventQuery = z.input<typeof EventQuerySchema>;
export { EventSchema };

// Phase 12 §3.1 — global search & dashboard overview contracts (fixed shapes).
export const SearchResponseSchema = z.object({
  query: z.string(),
  repos: z.array(RepositorySchema),
  tasks: z.array(TaskSchema),
  events: z.array(EventSchema),
});
export type SearchResponse = z.infer<typeof SearchResponseSchema>;

export const OverviewStatsSchema = z.object({
  days: z.number().int().positive(),
  totals: z.object({
    total: z.number().int().nonnegative(),
    file: z.number().int().nonnegative(),
    git: z.number().int().nonnegative(),
    cloud: z.number().int().nonnegative(),
    task: z.number().int().nonnegative(),
  }),
  daily: z.array(z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    count: z.number().int().nonnegative(),
  })),
  topRepos: z.array(z.object({
    repoId: z.string().uuid(),
    name: z.string(),
    count: z.number().int().positive(),
  })),
});
export type OverviewStats = z.infer<typeof OverviewStatsSchema>;

// Phase 13 §3.1.2 — webhook delivery history contracts (fixed shapes).
export const WebhookDeliveryPlatformSchema = z.enum(['github', 'gitlab']);
export type WebhookDeliveryPlatform = z.infer<typeof WebhookDeliveryPlatformSchema>;

export const WebhookDeliveryOutcomeSchema = z.enum([
  'accepted', 'ignored', 'unmatched', 'invalid_signature', 'invalid_payload', 'secret_unconfigured',
]);
export type WebhookDeliveryOutcome = z.infer<typeof WebhookDeliveryOutcomeSchema>;

export const WebhookDeliverySchema = z.object({
  id: z.string().uuid(),
  platform: WebhookDeliveryPlatformSchema,
  deliveryId: z.string().nullable(),
  eventType: z.string().nullable(),
  outcome: WebhookDeliveryOutcomeSchema,
  statusCode: z.number().int(),
  repoId: z.string().uuid().nullable(),
  eventId: z.string().uuid().nullable(),
  summary: z.string().nullable(),
  receivedAt: z.string().datetime(),
});
export type WebhookDelivery = z.infer<typeof WebhookDeliverySchema>;

export const WebhookDeliveryListSchema = z.object({
  items: z.array(WebhookDeliverySchema),
  total: z.number().int().nonnegative(),
});
export type WebhookDeliveryList = z.infer<typeof WebhookDeliveryListSchema>;
