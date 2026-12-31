import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAutomationSettings } from '../automation/AutomationContext';
import { useI18n, type Language } from '../i18n/LanguageContext';
import { useNotification } from '../notifications/NotificationContext';
import {
  useSettings,
  type Accent,
  type ThemeMode,
  type TimelineDensity,
} from '../settings/SettingsContext';
import styles from '../styles/settingsPage.module.css';

const ACCENTS: Accent[] = ['blue', 'green', 'purple', 'orange', 'cyan'];

const SHORTCUT_KEYS: Array<{ keys: string; descriptionKey: string }> = [
  { keys: '⌘K / Ctrl+K', descriptionKey: 'settings.shortcutPalette' },
  { keys: 'Esc', descriptionKey: 'settings.shortcutEsc' },
  { keys: '↑ / ↓', descriptionKey: 'settings.shortcutArrows' },
  { keys: 'Enter', descriptionKey: 'settings.shortcutEnter' },
];

function permissionLabelKey(): string {
  if (typeof Notification === 'undefined') {
    return 'settings.permUnsupported';
  }
  switch (Notification.permission) {
    case 'granted':
      return 'settings.permGranted';
    case 'denied':
      return 'settings.permDenied';
    default:
      return 'settings.permDefault';
  }
}

export function Settings() {
  const { t, language, setLanguage } = useI18n();
  const { settings: automationSettings, updateSettings: updateAutomationSettings } = useAutomationSettings();
  const { settings, setTheme, setAccent, setSidebarCollapsed, setTimelineDensity } = useSettings();
  const { preferences, updatePreferences } = useNotification();
  const [statusKey, setStatusKey] = useState(permissionLabelKey);

  function handleBrowserNotifications(enabled: boolean) {
    updatePreferences({ browserNotifications: enabled });
    if (
      enabled &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'default' &&
      typeof Notification.requestPermission === 'function'
    ) {
      try {
        void Promise.resolve(Notification.requestPermission()).finally(() =>
          setStatusKey(permissionLabelKey()),
        );
      } catch {
        setStatusKey(permissionLabelKey());
      }
    }
  }

  return (
    <div className={styles.page} data-testid="settings-page">
      <header className={styles.header}>
        <h1 className={styles.title}>{t('settings.pageTitle')}</h1>
        <p className={styles.lead}>{t('settings.pageLead')}</p>
      </header>

      <section className={styles.section} aria-label={t('settings.appearance')}>
        <h2 className={styles.sectionTitle}>{t('settings.appearance')}</h2>
        <div className={styles.grid}>
          <div className={styles.field}>
            <label htmlFor="page-settings-theme">{t('settings.theme')}</label>
            <select
              id="page-settings-theme"
              value={settings.theme}
              onChange={(event) => setTheme(event.target.value as ThemeMode)}
            >
              <option value="dark">{t('settings.dark')}</option>
              <option value="light">{t('settings.light')}</option>
              <option value="system">{t('settings.system')}</option>
            </select>
          </div>
          <div className={styles.field}>
            <label htmlFor="page-settings-accent">{t('settings.accent')}</label>
            <select
              id="page-settings-accent"
              value={settings.accent}
              onChange={(event) => setAccent(event.target.value as Accent)}
            >
              {ACCENTS.map((accent) => (
                <option key={accent} value={accent}>
                  {t(`settings.accent.${accent}`)}
                </option>
              ))}
            </select>
          </div>
          <div className={styles.field}>
            <label htmlFor="page-settings-density">{t('settings.density')}</label>
            <select
              id="page-settings-density"
              value={settings.timelineDensity}
              onChange={(event) => setTimelineDensity(event.target.value as TimelineDensity)}
            >
              <option value="comfortable">{t('settings.comfortable')}</option>
              <option value="compact">{t('settings.compact')}</option>
            </select>
          </div>
          <div className={styles.field}>
            <label htmlFor="page-settings-language">{t('settings.language')}</label>
            <select
              id="page-settings-language"
              value={language}
              onChange={(event) => setLanguage(event.target.value as Language)}
            >
              <option value="zh">{t('settings.language.zh')}</option>
              <option value="en">{t('settings.language.en')}</option>
            </select>
          </div>
          <label className={styles.checkbox} htmlFor="page-settings-sidebar-collapsed">
            <input
              id="page-settings-sidebar-collapsed"
              type="checkbox"
              checked={settings.sidebarCollapsed}
              onChange={(event) => setSidebarCollapsed(event.target.checked)}
            />
            {t('settings.sidebarCollapsed')}
          </label>
        </div>
      </section>

      <section className={styles.section} aria-label={t('settings.notifications')}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>{t('settings.notifications')}</h2>
          <span className={styles.permission} data-testid="notification-permission">
            {t('settings.permission', { status: t(statusKey) })}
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
            {t('settings.notifyBrowser')}
          </label>
          <label className={styles.checkbox} htmlFor="page-notify-cloud">
            <input
              id="page-notify-cloud"
              type="checkbox"
              checked={preferences.notifyCloud}
              onChange={(event) => updatePreferences({ notifyCloud: event.target.checked })}
            />
            {t('settings.notifyCloud')}
          </label>
          <label className={styles.checkbox} htmlFor="page-notify-task">
            <input
              id="page-notify-task"
              type="checkbox"
              checked={preferences.notifyTaskFailure}
              onChange={(event) => updatePreferences({ notifyTaskFailure: event.target.checked })}
            />
            {t('settings.notifyTask')}
          </label>
        </div>
      </section>

      <section className={styles.section} aria-label={t('settings.syncTitle')}>
        <h2 className={styles.sectionTitle}>{t('settings.syncTitle')}</h2>
        <div className={styles.grid}>
          <div className={styles.field}>
            <label htmlFor="page-settings-sync-interval">{t('settings.syncInterval')}</label>
            <select
              id="page-settings-sync-interval"
              value={automationSettings.syncIntervalMs}
              onChange={(event) =>
                void updateAutomationSettings({
                  syncIntervalMs: Number(event.target.value) as 60000 | 180000 | 300000 | 600000,
                })
              }
            >
              <option value={60000}>{t('settings.sync1m')}</option>
              <option value={180000}>{t('settings.sync3m')}</option>
              <option value={300000}>{t('settings.sync5m')}</option>
              <option value={600000}>{t('settings.sync10m')}</option>
            </select>
          </div>
        </div>
        <p className={styles.muted}>{t('settings.syncHint')}</p>
      </section>

      <section className={styles.section} aria-label={t('settings.shortcuts')}>
        <h2 className={styles.sectionTitle}>{t('settings.shortcuts')}</h2>
        <ul className={styles.shortcuts}>
          {SHORTCUT_KEYS.map((item) => (
            <li key={item.keys}>
              <kbd>{item.keys}</kbd>
              <span>{t(item.descriptionKey)}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.section} aria-label={t('settings.about')}>
        <h2 className={styles.sectionTitle}>{t('settings.about')}</h2>
        <p>Repo Watch v1.0.0</p>
        <p className={styles.muted}>
          {t('settings.dataDir')}
          <code>~/.repository-control</code>
        </p>
        <p>
          <Link to="/manual">{t('settings.manualLink')}</Link>
        </p>
      </section>
    </div>
  );
}
