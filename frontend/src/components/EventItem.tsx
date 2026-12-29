import type { Event } from '../types';
import {
  ACTION_LABELS,
  CATEGORY_LABELS,
  RUN_STATUS_LABELS,
  formatBytes,
  formatDateTime,
  shortHash,
} from '../utils/format';
import { ACTION_ICON, ACTION_TONE } from '../utils/eventMeta';
import styles from '../styles/eventList.module.css';

function renderDetail(event: Event) {
  const detail = event.detail;
  switch (detail.action) {
    case 'add':
    case 'modify':
    case 'delete':
      return (
        <div className={styles.detail}>
          <span className={styles.path}>{event.filePath}</span>
          <span>大小：{formatBytes(detail.sizeBytes)}</span>
          {detail.isBinary ? <span className={styles.tag}>二进制</span> : null}
        </div>
      );
    case 'rename':
      return (
        <div className={styles.detail}>
          <span className={styles.path}>
            {detail.oldPath} → {detail.newPath}
          </span>
          <span>相似度：{Math.round(detail.similarity * 100)}%</span>
        </div>
      );
    case 'commit':
      return (
        <div className={styles.detail}>
          <code className={styles.hash}>{shortHash(detail.commitHash)}</code>
          <span className={styles.message}>{detail.message}</span>
          <span>作者：{detail.author}</span>
          <span>分支：{detail.branch}</span>
          <span>
            {detail.filesChanged} 个文件，+{detail.insertions} / -{detail.deletions}
          </span>
        </div>
      );
    case 'push':
      return (
        <div className={styles.detail}>
          <span>分支：{detail.branch}</span>
          <span>
            {shortHash(detail.fromHash)} → {shortHash(detail.toHash)}
          </span>
          <span>{detail.commitCount} 个提交</span>
        </div>
      );
    case 'pull':
    case 'fetch':
    case 'merge':
      return (
        <div className={styles.detail}>
          <span>分支：{detail.branch}</span>
          <span>
            {shortHash(detail.fromHash)} → {shortHash(detail.toHash)}
          </span>
        </div>
      );
    case 'branch':
    case 'tag':
      return (
        <div className={styles.detail}>
          <span>引用：{detail.refName}</span>
          <span>{detail.op === 'create' ? '创建' : '删除'}</span>
        </div>
      );
    case 'cloud_push':
      return (
        <div className={styles.detail}>
          <span>引用：{detail.ref}</span>
          <span>
            {shortHash(detail.beforeHash)} → {shortHash(detail.afterHash)}
          </span>
          <span>{detail.commitCount} 个提交</span>
          <span>推送者：{detail.pusher}</span>
        </div>
      );
    case 'pr_open':
    case 'pr_merge':
    case 'pr_close':
    case 'issue_open':
    case 'issue_close':
      return (
        <div className={styles.detail}>
          <span className={styles.message}>
            #{detail.number} {detail.title}
          </span>
          <span>作者：{detail.author}</span>
          <a href={detail.url} target="_blank" rel="noreferrer">
            查看链接
          </a>
        </div>
      );
    case 'task_run':
      return (
        <div className={styles.detail} data-testid="task-run-detail">
          <span className={styles.message}>任务：{detail.taskName}</span>
          <span>状态：{RUN_STATUS_LABELS[detail.status]}</span>
          {detail.exitCode !== null ? <span>退出码：{detail.exitCode}</span> : null}
          {detail.commitHash !== null ? (
            <span>
              提交：<code className={styles.hash}>{shortHash(detail.commitHash)}</code>
            </span>
          ) : null}
        </div>
      );
  }
}

export interface EventItemProps {
  event: Event;
  repoName?: string;
}

export function EventItem({ event, repoName }: EventItemProps) {
  const tone = ACTION_TONE[event.action];
  const Icon = ACTION_ICON[event.action];
  return (
    <article
      className={styles.item}
      data-testid={`event-${event.id}`}
      data-action={event.action}
      data-tone={tone}
    >
      <header className={styles.header}>
        <span className={styles.iconWrap}>
          <Icon aria-hidden="true" size={16} />
        </span>
        <span className={styles.seq}>#{event.seq}</span>
        <span className={`${styles.category} ${styles[event.category]}`}>
          {CATEGORY_LABELS[event.category]}
        </span>
        <span className={styles.action}>{ACTION_LABELS[event.action]}</span>
        <time className={styles.time} dateTime={event.timestamp}>
          {formatDateTime(event.timestamp)}
        </time>
      </header>
      {renderDetail(event)}
      <footer className={styles.footer}>
        {repoName ? <span className={styles.repoName}>仓库：{repoName}</span> : null}
        <span>来源：{event.source}</span>
      </footer>
    </article>
  );
}
