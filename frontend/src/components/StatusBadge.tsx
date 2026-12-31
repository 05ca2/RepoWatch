import type { WatcherState } from '../viewModel';
import { useI18n } from '../i18n/LanguageContext';
import styles from '../styles/statusBadge.module.css';

const STATE_KEYS: Record<WatcherState, string> = {
  running: 'status.running',
  stopped: 'status.stopped',
  error: 'status.error',
};

export function StatusBadge({ state }: { state: WatcherState }) {
  const { t } = useI18n();
  return (
    <span className={`${styles.badge} ${styles[state]}`} data-state={state}>
      {t(STATE_KEYS[state])}
    </span>
  );
}
