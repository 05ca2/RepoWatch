import type { EventAction, EventCategory } from '../types';

export const ACTION_LABELS: Record<EventAction, string> = {
  add: '新增',
  modify: '修改',
  delete: '删除',
  rename: '重命名',
  commit: '提交',
  push: '推送',
  pull: '拉取',
  fetch: '获取',
  merge: '合并',
  branch: '分支',
  tag: '标签',
  cloud_push: '云端推送',
  pr_open: 'PR 开启',
  pr_merge: 'PR 合并',
  pr_close: 'PR 关闭',
  issue_open: 'Issue 开启',
  issue_close: 'Issue 关闭',
};

export const CATEGORY_LABELS: Record<EventCategory, string> = {
  file: '文件',
  git: 'Git',
  cloud: '云端',
};

export const EVENT_ACTIONS: EventAction[] = [
  'add',
  'modify',
  'delete',
  'rename',
  'commit',
  'push',
  'pull',
  'fetch',
  'merge',
  'branch',
  'tag',
  'cloud_push',
  'pr_open',
  'pr_merge',
  'pr_close',
  'issue_open',
  'issue_close',
];

export function formatDateTime(iso: string | null): string {
  if (!iso) {
    return '尚未同步';
  }
  return iso.replace('T', ' ').slice(0, 19);
}

export function formatBytes(bytes: number | null): string {
  if (bytes === null) {
    return '—';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

export function shortHash(hash: string, length = 7): string {
  if (hash.length <= length) {
    return hash;
  }
  return `${hash.slice(0, length)}…`;
}
