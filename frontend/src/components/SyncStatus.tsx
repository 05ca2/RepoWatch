import type { Repository } from '../types';
import { useI18n } from '../i18n/LanguageContext';
import { formatDateTime } from '../utils/format';
import type { WatcherState } from '../viewModel';
import { StatusBadge } from './StatusBadge';
import styles from '../styles/syncStatus.module.css';

export interface SyncStatusProps {
  lastSyncedAt: string | null;
  watcherState?: WatcherState;
  repoType?: Repository['type'];
}

/** 仓库同步状态：watcherState（含云端轮询状态）+ lastSyncedAt。 */
export function SyncStatus({ lastSyncedAt, watcherState, repoType }: SyncStatusProps) {
  const { t } = useI18n();
  const isCloud = repoType === 'github' || repoType === 'gitlab';
  return (
    <span className={styles.syncStatus} data-testid="sync-status">
      {watcherState ? <StatusBadge state={watcherState} /> : null}
      {isCloud ? (
        <span className={styles.cloudTag} data-testid="sync-cloud">
          {t('common.cloudPoll')}
        </span>
      ) : null}
      <span className={styles.synced} data-testid="last-synced">
        {t('common.lastSync', { time: formatDateTime(lastSyncedAt) })}
      </span>
    </span>
  );
}
