import {
  ArrowRightLeft,
  CircleCheck,
  CircleDot,
  CloudUpload,
  Download,
  FilePen,
  FilePlus,
  GitBranch,
  GitCommit,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  Clock,
  Tag,
  Trash2,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { EventAction } from '../types';

export type EventTone = 'add' | 'modify' | 'delete' | 'rename' | 'git' | 'cloud' | 'task';

/** 事件动作 → 色彩语义（data-tone），见 Phase 6 spec §3.2。 */
export const ACTION_TONE: Record<EventAction, EventTone> = {
  add: 'add',
  modify: 'modify',
  delete: 'delete',
  rename: 'rename',
  commit: 'git',
  push: 'git',
  pull: 'git',
  fetch: 'git',
  merge: 'git',
  branch: 'git',
  tag: 'git',
  cloud_push: 'cloud',
  pr_open: 'cloud',
  pr_merge: 'cloud',
  pr_close: 'cloud',
  issue_open: 'cloud',
  issue_close: 'cloud',
  task_run: 'task',
};

/** 18 种 action 完整图标映射（lucide-react 具名 import，可 tree-shaking）。 */
export const ACTION_ICON: Record<EventAction, LucideIcon> = {
  add: FilePlus,
  modify: FilePen,
  delete: Trash2,
  rename: ArrowRightLeft,
  commit: GitCommit,
  push: GitBranch,
  pull: GitPullRequest,
  fetch: Download,
  merge: GitMerge,
  branch: GitBranch,
  tag: Tag,
  cloud_push: CloudUpload,
  pr_open: GitPullRequest,
  pr_merge: GitMerge,
  pr_close: GitPullRequestClosed,
  issue_open: CircleDot,
  issue_close: CircleCheck,
  task_run: Clock,
};
