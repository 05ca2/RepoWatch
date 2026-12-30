import { Outlet } from 'react-router-dom';
import { NotificationProvider } from '../notifications/NotificationContext';
import { SettingsPanel } from '../settings/SettingsPanel';
import { ToastProvider } from '../toast/ToastContext';
import { CommandPalette } from './CommandPalette';
import { NotificationBell } from './NotificationBell';
import { Sidebar } from './Sidebar';
import { StarPrompt } from './StarPrompt';
import styles from '../styles/layout.module.css';

export function Layout() {
  return (
    <ToastProvider>
      <NotificationProvider>
        <div className={styles.shell}>
          <Sidebar />
          <div className={styles.content}>
            <header className={styles.topbar}>
              <div className={styles.topbarActions}>
                <CommandPalette />
                <NotificationBell />
                <SettingsPanel />
              </div>
            </header>
            <main className={styles.main}>
              <Outlet />
            </main>
          </div>
          <StarPrompt />
        </div>
      </NotificationProvider>
    </ToastProvider>
  );
}
