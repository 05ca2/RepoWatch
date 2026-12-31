import { tr } from '../i18n/translate';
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
          <span>{tr('event.size', { size: formatBytes(detail.sizeBytes) })}</span>
          {detail.isBinary ? <span className={styles.tag}>{tr('event.binary')}</span> : null}
        </div>
      );
    case 'rename':
      return (
        <div className={styles.detail}>
          <span className={styles.path}>
            {detail.oldPath} → {detail.newPath}
          </span>
          <span>{tr('event.similarity', { similarity: Math.round(detail.similarity * 100) })}</span>
        </div>
      );
    case 'commit':
      return (
        <div className={styles.detail}>
          <code className={styles.hash}>{shortHash(detail.commitHash)}</code>
          <span className={styles.message}>{detail.message}</span>
          <span>{tr('event.author', { author: detail.author })}</span>
          <span>{tr('event.branch', { branch: detail.branch })}</span>
          <span>
            {tr('event.filesChanged', { files: detail.filesChanged, insertions: detail.insertions, deletions: detail.deletions })}
          </span>
        </div>
      );
    case 'push':
      return (
        <div className={styles.detail}>
          <span>{tr('event.branch', { branch: detail.branch })}</span>
          <span>
            {shortHash(detail.fromHash)} → {shortHash(detail.toHash)}
          </span>
          <span>{tr('event.commits', { count: detail.commitCount })}</span>
        </div>
      );
    case 'pull':
    case 'fetch':
    case 'merge':
      return (
        <div className={styles.detail}>
          <span>{tr('event.branch', { branch: detail.branch })}</span>
          <span>
            {shortHash(detail.fromHash)} → {shortHash(detail.toHash)}
          </span>
        </div>
      );
    case 'branch':
    case 'tag':
      return (
        <div className={styles.detail}>
          <span>{tr('event.ref', { ref: detail.refName })}</span>
          <span>{tr(detail.op === 'create' ? 'event.create' : 'event.remove')}</span>
        </div>
      );
    case 'cloud_push':
      return (
        <div className={styles.detail}>
          <span>{tr('event.ref', { ref: detail.ref })}</span>
          <span>
            {shortHash(detail.beforeHash)} → {shortHash(detail.afterHash)}
          </span>
          <span>{tr('event.commits', { count: detail.commitCount })}</span>
          <span>{tr('event.pusher', { pusher: detail.pusher })}</span>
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
          <span>{tr('event.author', { author: detail.author })}</span>
          <a href={detail.url} target="_blank" rel="noreferrer">
            {tr('common.viewLink')}
          </a>
        </div>
      );
    case 'task_run':
      return (
        <div className={styles.detail} data-testid="task-run-detail">
          <span className={styles.message}>{tr('event.task', { name: detail.taskName })}</span>
          <span>{tr('event.status', { status: RUN_STATUS_LABELS[detail.status] })}</span>
          {detail.exitCode !== null ? <span>{tr('event.exitCode', { code: detail.exitCode })}</span> : null}
          {detail.commitHash !== null ? (
            <span>
              {tr('event.commit')}<code className={styles.hash}>{shortHash(detail.commitHash)}</code>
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
        {repoName ? <span className={styles.repoName}>{tr('event.repo', { name: repoName })}</span> : null}
        <span>{tr('event.source', { source: event.source })}</span>
      </footer>
    </article>
  );
}
