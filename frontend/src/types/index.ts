import type { Event } from '@repo-watch/shared';

export type * from '@repo-watch/shared';

export type EventCategory = Event['category'];
export type EventAction = Event['action'];
export type EventSource = Event['source'];

// Phase 10a 轨道 B（前端）：镜像状态与 Star 检测契约（与 pi 轨道 A 对齐，不落 shared 以免跨轨并发改同一文件）。
export type MirrorStatus = 'syncing' | 'ready' | 'error';
export interface MirrorInfo {
  status: MirrorStatus;
  lastSyncedAt: string | null;
  message?: string;
}
export interface StarCheckResponse {
  starred: boolean | null;
  reason?: string;
}
