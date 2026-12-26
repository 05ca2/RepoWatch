import { describe, expect, it } from 'vitest';
import { EventDetailSchema, EventSchema, RepositorySchema } from '../src';

const base = { id: crypto.randomUUID(), repoId: crypto.randomUUID(), seq: 1, timestamp: new Date().toISOString(), source: 'local-git' as const };
describe('shared contracts', () => {
  it('supports complete file/git/cloud EventDetail including fetch', () => {
    const hash = 'a'.repeat(40);
    expect(EventDetailSchema.parse({ action: 'fetch', branch: 'main', fromHash: hash, toHash: 'b'.repeat(40) }).action).toBe('fetch');
    expect(EventDetailSchema.parse({ action: 'cloud_push', ref: 'main', beforeHash: 'a', afterHash: 'b', commitCount: 1, pusher: 'me' }).action).toBe('cloud_push');
    expect(EventDetailSchema.parse({ action: 'pr_open', number: 1, title: 't', author: 'a', url: 'https://github.com/a/b/pull/1' }).action).toBe('pr_open');
  });
  it('enforces discriminant and rename newPath consistency', () => {
    const event = { ...base, category: 'file', action: 'rename', filePath: 'new', detail: { action: 'rename', oldPath: 'old', newPath: 'new', similarity: 1 } };
    expect(EventSchema.parse(event).filePath).toBe('new');
    expect(() => EventSchema.parse({ ...event, filePath: 'old' })).toThrow();
    expect(() => EventSchema.parse({ ...event, action: 'add' })).toThrow();
  });
  it('defines archived repository with default watch options', () => {
    const repository = RepositorySchema.parse({ id: crypto.randomUUID(), name: 'r', type: 'local', path: '/tmp/r', isGit: true, createdAt: new Date().toISOString(), lastSyncedAt: null });
    expect(repository.archived).toBe(false);
    expect(repository.watchOptions.gitPoll).toBe(true);
  });
});
