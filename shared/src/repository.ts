import { z } from 'zod';

export const WatchOptionsSchema = z.object({
  fsWatch: z.boolean().default(true),
  gitPoll: z.boolean().default(true),
  cloudPoll: z.boolean().default(false),
});

export const RepositorySchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1),
  type: z.enum(['local', 'github', 'gitlab']),
  path: z.string().optional(),
  remoteUrl: z.string().optional(),
  cloudId: z.string().optional(),
  isGit: z.boolean(),
  archived: z.boolean().default(false),
  watchOptions: WatchOptionsSchema.default({}),
  createdAt: z.string().datetime(),
  lastSyncedAt: z.string().datetime().nullable(),
});

export type Repository = z.infer<typeof RepositorySchema>;
export type WatchOptions = z.infer<typeof WatchOptionsSchema>;
export type RegisterLocalRepository = { type: 'local'; path: string; watchOptions?: Partial<WatchOptions> };
