import { Outlet } from 'react-router-dom';
import { SettingsPanel } from '../settings/SettingsPanel';
import { Sidebar } from './Sidebar';
import { StarPrompt } from './StarPrompt';
import styles from '../styles/layout.module.css';

export function Layout() {
  return (
    <div className={styles.shell}>
      <Sidebar />
      <div className={styles.content}>
        <header className={styles.topbar}>
          <div className={styles.topbarActions}>
            <SettingsPanel />
          </div>
        </header>
        <main className={styles.main}>
          <Outlet />
        </main>
      </div>
      <StarPrompt />
    </div>
  );
}
