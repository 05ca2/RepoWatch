import type { Event } from '@repo-watch/shared';

export type * from '@repo-watch/shared';

export type EventCategory = Event['category'];
export type EventAction = Event['action'];
export type EventSource = Event['source'];
