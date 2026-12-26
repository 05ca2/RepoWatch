import type { ReactNode } from 'react';
import styles from '../styles/statCard.module.css';

export interface StatCardProps {
  testId: string;
  label: string;
  value: ReactNode;
  icon?: ReactNode;
}

/** Dashboard 统计卡片：数值由 data-testid 定位（stat-total / stat-today / ...）。 */
export function StatCard({ testId, label, value, icon }: StatCardProps) {
  return (
    <div className={styles.card} data-testid={testId}>
      <div className={styles.head}>
        {icon ? <span className={styles.icon}>{icon}</span> : null}
        <span className={styles.label}>{label}</span>
      </div>
      <div className={styles.value}>{value}</div>
    </div>
  );
}
