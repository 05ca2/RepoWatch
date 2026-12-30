import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useNotification } from '../notifications/NotificationContext';
import {
  useSettings,
  type Accent,
  type ThemeMode,
  type TimelineDensity,
} from '../settings/SettingsContext';
import styles from '../styles/settingsPage.module.css';

const ACCENT_LABELS: Record<Accent, string> = {
  blue: '蓝色',
  green: '绿色',
  purple: '紫色',
  orange: '橙色',
  cyan: '青色',
};

const SHORTCUTS: Array<{ keys: string; description: string }> = [
  { keys: '⌘K / Ctrl+K', description: '打开命令面板' },
  { keys: 'Esc', description: '关闭面板 / 弹窗' },
  { keys: '↑ / ↓', description: '命令面板选择' },
  { keys: 'Enter', description: '执行当前项' },
];

function permissionLabel(): string {
  if (typeof Notification === 'undefined') {
    return '不支持';
  }
  switch (Notification.permission) {
    case 'granted':
      return '已授权';
    case 'denied':
      return '已拒绝';
    default:
      return '未授权';
  }
}

export function Settings() {
  const { settings, setTheme, setAccent, setSidebarCollapsed, setTimelineDensity } = useSettings();
  const { preferences, updatePreferences } = useNotification();
  const [status, setStatus] = useState(permissionLabel);

  function handleBrowserNotifications(enabled: boolean) {
    updatePreferences({ browserNotifications: enabled });
    if (
      enabled &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'default' &&
      typeof Notification.requestPermission === 'function'
    ) {
      try {
        void Promise.resolve(Notification.requestPermission()).finally(() => setStatus(permissionLabel()));
      } catch {
        setStatus(permissionLabel());
      }
    }
  }

  return (
    <div className={styles.page} data-testid="settings-page">
      <header className={styles.header}>
        <h1 className={styles.title}>设置</h1>
        <p className={styles.lead}>管理外观布局、通知偏好与快捷键，设置保存在本机浏览器。</p>
      </header>

      <section className={styles.section} aria-label="外观与布局">
        <h2 className={styles.sectionTitle}>外观与布局</h2>
        <div className={styles.grid}>
          <div className={styles.field}>
            <label htmlFor="page-settings-theme">主题</label>
            <select
              id="page-settings-theme"
              value={settings.theme}
              onChange={(event) => setTheme(event.target.value as ThemeMode)}
            >
              <option value="dark">暗色</option>
              <option value="light">亮色</option>
              <option value="system">跟随系统</option>
            </select>
          </div>
          <div className={styles.field}>
            <label htmlFor="page-settings-accent">强调色</label>
            <select
              id="page-settings-accent"
              value={settings.accent}
              onChange={(event) => setAccent(event.target.value as Accent)}
            >
              {(Object.keys(ACCENT_LABELS) as Accent[]).map((accent) => (
                <option key={accent} value={accent}>
                  {ACCENT_LABELS[accent]}
                </option>
              ))}
            </select>
          </div>
          <div className={styles.field}>
            <label htmlFor="page-settings-density">时间线密度</label>
            <select
              id="page-settings-density"
              value={settings.timelineDensity}
              onChange={(event) => setTimelineDensity(event.target.value as TimelineDensity)}
            >
              <option value="comfortable">舒适</option>
              <option value="compact">紧凑</option>
            </select>
          </div>
          <label className={styles.checkbox} htmlFor="page-settings-sidebar-collapsed">
            <input
              id="page-settings-sidebar-collapsed"
              type="checkbox"
              checked={settings.sidebarCollapsed}
              onChange={(event) => setSidebarCollapsed(event.target.checked)}
            />
            侧边栏折叠
          </label>
        </div>
      </section>

      <section className={styles.section} aria-label="通知">
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>通知</h2>
          <span className={styles.permission} data-testid="notification-permission">
            浏览器通知权限：{status}
          </span>
        </div>
        <div className={styles.checkboxList}>
          <label className={styles.checkbox} htmlFor="page-notify-browser">
            <input
              id="page-notify-browser"
              type="checkbox"
              checked={preferences.browserNotifications}
              onChange={(event) => handleBrowserNotifications(event.target.checked)}
            />
            浏览器桌面通知
          </label>
          <label className={styles.checkbox} htmlFor="page-notify-cloud">
            <input
              id="page-notify-cloud"
              type="checkbox"
              checked={preferences.notifyCloud}
              onChange={(event) => updatePreferences({ notifyCloud: event.target.checked })}
            />
            云端事件通知
          </label>
          <label className={styles.checkbox} htmlFor="page-notify-task">
            <input
              id="page-notify-task"
              type="checkbox"
              checked={preferences.notifyTaskFailure}
              onChange={(event) => updatePreferences({ notifyTaskFailure: event.target.checked })}
            />
            任务失败通知
          </label>
        </div>
      </section>

      <section className={styles.section} aria-label="快捷键">
        <h2 className={styles.sectionTitle}>快捷键</h2>
        <ul className={styles.shortcuts}>
          {SHORTCUTS.map((item) => (
            <li key={item.keys}>
              <kbd>{item.keys}</kbd>
              <span>{item.description}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.section} aria-label="关于与数据">
        <h2 className={styles.sectionTitle}>关于与数据</h2>
        <p>Repo Watch v1.0.0</p>
        <p className={styles.muted}>数据目录：<code>~/.repository-control</code></p>
        <p>
          <Link to="/manual">查看站内用户手册</Link>
        </p>
      </section>
    </div>
  );
}
