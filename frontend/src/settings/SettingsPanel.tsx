import { useCallback, useEffect, useRef, useState } from 'react';
import { Settings, X } from 'lucide-react';
import { useI18n } from '../i18n/LanguageContext';
import {
  useSettings,
  type Accent,
  type ThemeMode,
  type TimelineDensity,
} from './SettingsContext';
import styles from '../styles/settingsPanel.module.css';

const ACCENTS: Accent[] = ['blue', 'green', 'purple', 'orange', 'cyan'];

/** 右上角齿轮 + 设置面板（role=dialog、aria-modal、Esc 关闭并还原焦点）。 */
export function SettingsPanel() {
  const { t } = useI18n();
  const { settings, setTheme, setAccent, setSidebarCollapsed, setTimelineDensity } =
    useSettings();
  const [open, setOpen] = useState(false);
  const gearRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    gearRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) {
      return;
    }
    closeButtonRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, close]);

  return (
    <div className={styles.wrapper}>
      <button
        ref={gearRef}
        type="button"
        className={styles.gear}
        aria-label={t('settingsPanel.open')}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((value) => !value)}
      >
        <Settings aria-hidden="true" size={18} />
      </button>
      {open ? (
        <div
          className={styles.panel}
          role="dialog"
          aria-modal="true"
          aria-label={t('settingsPanel.dialog')}
        >
          <header className={styles.panelHeader}>
            <h2 className={styles.panelTitle}>{t('settingsPanel.title')}</h2>
            <button
              ref={closeButtonRef}
              type="button"
              className={styles.close}
              aria-label={t('settingsPanel.close')}
              onClick={close}
            >
              <X aria-hidden="true" size={16} />
            </button>
          </header>

          <div className={styles.field}>
            <label htmlFor="settings-theme">{t('settings.theme')}</label>
            <select
              id="settings-theme"
              value={settings.theme}
              onChange={(event) => setTheme(event.target.value as ThemeMode)}
            >
              <option value="dark">{t('settings.dark')}</option>
              <option value="light">{t('settings.light')}</option>
              <option value="system">{t('settings.system')}</option>
            </select>
          </div>

          <div className={styles.field}>
            <label htmlFor="settings-accent">{t('settings.accent')}</label>
            <select
              id="settings-accent"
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
            <label htmlFor="settings-density">{t('settings.density')}</label>
            <select
              id="settings-density"
              value={settings.timelineDensity}
              onChange={(event) => setTimelineDensity(event.target.value as TimelineDensity)}
            >
              <option value="comfortable">{t('settings.comfortable')}</option>
              <option value="compact">{t('settings.compact')}</option>
            </select>
          </div>

          <label className={styles.checkbox} htmlFor="settings-sidebar-collapsed">
            <input
              id="settings-sidebar-collapsed"
              type="checkbox"
              checked={settings.sidebarCollapsed}
              onChange={(event) => setSidebarCollapsed(event.target.checked)}
            />
            {t('settings.sidebarCollapsed')}
          </label>
        </div>
      ) : null}
    </div>
  );
}
