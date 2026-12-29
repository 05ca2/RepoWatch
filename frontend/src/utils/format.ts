import type { EventAction, EventCategory, TaskRunStatus, TaskRunTrigger } from '../types';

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
  task_run: '任务执行',
};

export const CATEGORY_LABELS: Record<EventCategory, string> = {
  file: '文件',
  git: 'Git',
  cloud: '云端',
  task: '任务',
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
  'task_run',
];

export const CRON_PRESETS: Array<{ cron: string; label: string }> = [
  { cron: '0 8 * * *', label: '每天 8:00' },
  { cron: '0 * * * *', label: '每小时整点' },
  { cron: '*/5 * * * *', label: '每 5 分钟' },
  { cron: '0 9 * * 1-5', label: '工作日 9:00' },
];

export const RUN_STATUS_LABELS: Record<TaskRunStatus, string> = {
  running: '运行中',
  success: '成功',
  failed: '失败',
  timeout: '超时',
  skipped: '已跳过',
};

export const TRIGGER_LABELS: Record<TaskRunTrigger, string> = {
  schedule: '定时',
  manual: '手动',
};

/** 常用表达式转中文文案；无法识别时原样展示 cron。 */
export function describeCron(cron: string): string {
  const preset = CRON_PRESETS.find((item) => item.cron === cron.trim());
  if (preset) {
    return preset.label;
  }
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) {
    return cron;
  }
  const [minute, hour, dom, month, dow] = fields;
  if (dom === '*' && month === '*' && dow === '*') {
    if (minute === '*' && hour === '*') {
      return '每分钟';
    }
    if (minute.startsWith('*/') && hour === '*') {
      return `每 ${minute.slice(2)} 分钟`;
    }
    if (hour.startsWith('*/') && minute === '0') {
      return `每 ${hour.slice(2)} 小时`;
    }
    if (/^\d{1,2}$/.test(hour) && /^\d{1,2}$/.test(minute)) {
      return `每天 ${hour.padStart(2, '0')}:${minute.padStart(2, '0')}`;
    }
  }
  return cron;
}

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
