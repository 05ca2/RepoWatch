import { useCallback, useEffect, useRef, useState } from 'react';
import { Settings, X } from 'lucide-react';
import {
  useSettings,
  type Accent,
  type ThemeMode,
  type TimelineDensity,
} from './SettingsContext';
import styles from '../styles/settingsPanel.module.css';

const ACCENT_LABELS: Record<Accent, string> = {
  blue: '蓝色',
  green: '绿色',
  purple: '紫色',
  orange: '橙色',
  cyan: '青色',
};

/** 右上角齿轮 + 设置面板（role=dialog、aria-modal、Esc 关闭并还原焦点）。 */
export function SettingsPanel() {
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
        aria-label="打开设置"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((value) => !value)}
      >
        <Settings aria-hidden="true" size={18} />
      </button>
      {open ? (
        <div className={styles.panel} role="dialog" aria-modal="true" aria-label="设置">
          <header className={styles.panelHeader}>
            <h2 className={styles.panelTitle}>个性化设置</h2>
            <button
              ref={closeButtonRef}
              type="button"
              className={styles.close}
              aria-label="关闭设置"
              onClick={close}
            >
              <X aria-hidden="true" size={16} />
            </button>
          </header>

          <div className={styles.field}>
            <label htmlFor="settings-theme">主题</label>
            <select
              id="settings-theme"
              value={settings.theme}
              onChange={(event) => setTheme(event.target.value as ThemeMode)}
            >
              <option value="dark">暗色</option>
              <option value="light">亮色</option>
              <option value="system">跟随系统</option>
            </select>
          </div>

          <div className={styles.field}>
            <label htmlFor="settings-accent">强调色</label>
            <select
              id="settings-accent"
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
            <label htmlFor="settings-density">时间线密度</label>
            <select
              id="settings-density"
              value={settings.timelineDensity}
              onChange={(event) => setTimelineDensity(event.target.value as TimelineDensity)}
            >
              <option value="comfortable">舒适</option>
              <option value="compact">紧凑</option>
            </select>
          </div>

          <label className={styles.checkbox} htmlFor="settings-sidebar-collapsed">
            <input
              id="settings-sidebar-collapsed"
              type="checkbox"
              checked={settings.sidebarCollapsed}
              onChange={(event) => setSidebarCollapsed(event.target.checked)}
            />
            侧边栏折叠
          </label>
        </div>
      ) : null}
    </div>
  );
}
