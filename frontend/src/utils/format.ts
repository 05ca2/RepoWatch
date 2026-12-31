import { tr } from '../i18n/translate';
import type { EventAction, EventCategory, TaskRunStatus, TaskRunTrigger } from '../types';


/** 按当前语言动态取值的标签映射，兼容既有 import 用法。 */
function localizedRecord<K extends string>(
  keys: readonly K[],
  prefix: string,
): Record<K, string> {
  return new Proxy({} as Record<K, string>, {
    get(_target, prop) {
      if (typeof prop !== 'string') return undefined;
      return tr(`${prefix}.${prop}`);
    },
    ownKeys: () => [...keys],
    getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
  });
}

export const ACTION_LABELS: Record<EventAction, string> = localizedRecord(
  [
    'add', 'modify', 'delete', 'rename', 'commit', 'push', 'pull', 'fetch',
    'merge', 'branch', 'tag', 'cloud_push', 'pr_open', 'pr_merge', 'pr_close',
    'issue_open', 'issue_close', 'task_run',
  ] as const,
  'action',
);

export const CATEGORY_LABELS: Record<EventCategory, string> = localizedRecord(
  ['file', 'git', 'cloud', 'task'] as const,
  'category',
);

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
  { cron: '0 8 * * *', get label() { return tr('cron.daily8'); } },
  { cron: '0 * * * *', get label() { return tr('cron.hourly'); } },
  { cron: '*/5 * * * *', get label() { return tr('cron.every5'); } },
  { cron: '0 9 * * 1-5', get label() { return tr('cron.weekdays9'); } },
];

export const RUN_STATUS_LABELS: Record<TaskRunStatus, string> = localizedRecord(
  ['running', 'success', 'failed', 'timeout', 'skipped'] as const,
  'runStatus',
);

export const TRIGGER_LABELS: Record<TaskRunTrigger, string> = localizedRecord(
  ['schedule', 'manual', 'watch'] as const,
  'trigger',
);

/** 常用表达式转本地化文案；无法识别时原样展示 cron。 */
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
      return tr('cron.everyMinute');
    }
    if (minute.startsWith('*/') && hour === '*') {
      return tr('cron.everyNMinutes', { n: minute.slice(2) });
    }
    if (hour.startsWith('*/') && minute === '0') {
      return tr('cron.everyNHours', { n: hour.slice(2) });
    }
    if (/^\d{1,2}$/.test(hour) && /^\d{1,2}$/.test(minute)) {
      return tr('cron.dailyAt', { time: `${hour.padStart(2, '0')}:${minute.padStart(2, '0')}` });
    }
  }
  return cron;
}

export function formatDateTime(iso: string | null): string {
  if (!iso) {
    return tr('common.notSynced');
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
