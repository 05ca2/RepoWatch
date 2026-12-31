import type { Event } from '../types';
import { useI18n } from '../i18n/LanguageContext';
import { useSettings } from '../settings/SettingsContext';
import { EventItem } from './EventItem';
import styles from '../styles/eventList.module.css';

export interface EventListProps {
  events: Event[];
  loading?: boolean;
  error?: string | null;
  emptyText?: string;
  /** repoId → 仓库名，用于事件卡片展示仓库名（Dashboard/RepoDetail 传入）。 */
  repoNames?: Record<string, string>;
}

export function EventList({
  events,
  loading = false,
  error = null,
  emptyText,
  repoNames,
}: EventListProps) {
  const { t } = useI18n();
  const resolvedEmptyText = emptyText ?? t('event.empty');
  const { settings } = useSettings();
  const density = settings.timelineDensity;

  if (error) {
    return (
      <div className={styles.state} role="alert" data-density={density}>
        {t('common.loadFailed', { error })}
      </div>
    );
  }
  if (loading) {
    return (
      <div className={styles.state} data-density={density}>
        {t('common.loading')}
      </div>
    );
  }
  if (events.length === 0) {
    return (
      <div className={styles.state} data-density={density}>
        {resolvedEmptyText}
      </div>
    );
  }
  return (
    <div className={styles.list} role="list" aria-label={t('event.listAria')} data-density={density}>
      {events.map((event) => (
        <div role="listitem" key={event.id}>
          <EventItem event={event} repoName={repoNames?.[event.repoId]} />
        </div>
      ))}
    </div>
  );
}
