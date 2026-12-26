import type { WatcherState } from '../viewModel';
import styles from '../styles/statusBadge.module.css';

const LABELS: Record<WatcherState, string> = {
  running: '运行中',
  stopped: '已停止',
  error: '异常',
};

export function StatusBadge({ state }: { state: WatcherState }) {
  return (
    <span className={`${styles.badge} ${styles[state]}`} data-state={state}>
      {LABELS[state]}
    </span>
  );
}
