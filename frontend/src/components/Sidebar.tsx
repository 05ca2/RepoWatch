import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import {
  BookOpen,
  Bot,
  ChevronDown,
  ChevronRight,
  FolderGit2,
  FolderKanban,
  Gauge,
  LayoutDashboard,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
} from 'lucide-react';
import brandLogo from '../assets/brand.png';
import { useAutomationSettings } from '../automation/AutomationContext';
import { useI18n } from '../i18n/LanguageContext';
import { useSettings } from '../settings/SettingsContext';
import styles from '../styles/sidebar.module.css';

const AUTOMATION_DISTRIBUTION_KEY = 'repo-watch-sidebar-automation';
const DEFAULT_RATIO = 35;
const MIN_RATIO = 15;
const MAX_RATIO = 60;

function parseRatio(raw: string | null): number {
  if (!raw) return DEFAULT_RATIO;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      !Array.isArray(parsed) &&
      typeof (parsed as Record<string, unknown>).ratio === 'number'
    ) {
      const value = (parsed as Record<string, number>).ratio;
      if (Number.isFinite(value)) {
        return Math.min(MAX_RATIO, Math.max(MIN_RATIO, Math.round(value)));
      }
    }
  } catch {
    // 非法 JSON 回落默认值
  }
  return DEFAULT_RATIO;
}

function readRatio(): number {
  try {
    return parseRatio(localStorage.getItem(AUTOMATION_DISTRIBUTION_KEY));
  } catch {
    return DEFAULT_RATIO;
  }
}

/** 可折叠侧边栏：展开态显示图标+文本，折叠态仅图标（aria-label 保留可访问名）。 */
export function Sidebar() {
  const { t } = useI18n();
  const { settings, setSidebarCollapsed } = useSettings();
  const { settings: automationSettings, updateSettings } = useAutomationSettings();
  const collapsed = settings.sidebarCollapsed;
  const location = useLocation();
  const [automationOpen, setAutomationOpen] = useState(true);
  const [ratio, setRatio] = useState<number>(readRatio);

  useEffect(() => {
    if (location.pathname.startsWith('/automation')) {
      setAutomationOpen(true);
    }
  }, [location.pathname]);

  function handleRatioChange(value: number) {
    const clamped = Math.min(MAX_RATIO, Math.max(MIN_RATIO, value));
    setRatio(clamped);
    try {
      localStorage.setItem(AUTOMATION_DISTRIBUTION_KEY, JSON.stringify({ ratio: clamped }));
    } catch {
      // 存储不可用时仅保留内存态
    }
  }

  const automationLinks = (
    <>
      <NavLink
        to="/automation/console"
        aria-label={t('sidebar.console')}
        className={({ isActive }) => `${styles.subLink} ${isActive ? styles.active : ''}`}
      >
        <Gauge aria-hidden="true" size={16} />
        {collapsed ? null : <span>{t('sidebar.console')}</span>}
      </NavLink>
      <NavLink
        to="/automation/agents"
        aria-label={t('sidebar.agents')}
        className={({ isActive }) => `${styles.subLink} ${isActive ? styles.active : ''}`}
      >
        <Bot aria-hidden="true" size={16} />
        {collapsed ? null : <span>{t('sidebar.agents')}</span>}
      </NavLink>
    </>
  );

  return (
    <aside
      className={`${styles.sidebar} ${collapsed ? styles.collapsed : ''}`}
      data-testid="sidebar"
      data-collapsed={collapsed ? 'true' : 'false'}
      aria-label={t('sidebar.aria')}
      style={{ '--sidebar-automation-ratio': `${ratio}%` } as CSSProperties}
    >
      <Link to="/" className={styles.brand} aria-label={t('sidebar.brand')}>
        <img src={brandLogo} alt="" className={styles.brandLogo} width={20} height={20} />
        {collapsed ? null : <span className={styles.brandText}>Repo Watch</span>}
      </Link>

      <nav className={styles.nav} aria-label={t('sidebar.mainNav')}>
        <NavLink
          to="/"
          end
          aria-label={t('sidebar.overview')}
          className={({ isActive }) => `${styles.link} ${isActive ? styles.active : ''}`}
        >
          <LayoutDashboard aria-hidden="true" size={18} />
          {collapsed ? null : <span>{t('sidebar.overview')}</span>}
        </NavLink>
        <NavLink
          to="/repos"
          aria-label={t('sidebar.repos')}
          className={({ isActive }) => `${styles.link} ${isActive ? styles.active : ''}`}
        >
          <FolderKanban aria-hidden="true" size={18} />
          {collapsed ? null : <span>{t('sidebar.repos')}</span>}
        </NavLink>
        <NavLink
          to="/manage"
          aria-label={t('sidebar.manage')}
          className={({ isActive }) => `${styles.link} ${isActive ? styles.active : ''}`}
        >
          <FolderGit2 aria-hidden="true" size={18} />
          {collapsed ? null : <span>{t('sidebar.manage')}</span>}
        </NavLink>

        {collapsed ? null : (
          <button
            type="button"
            className={styles.groupHeader}
            aria-expanded={automationOpen}
            aria-controls="automation-subnav"
            aria-label={t('sidebar.automation')}
            onClick={() => setAutomationOpen((value) => !value)}
          >
            <Bot aria-hidden="true" size={18} />
            <span>{t('sidebar.automation')}</span>
            {automationOpen ? (
              <ChevronDown aria-hidden="true" size={14} className={styles.chevron} />
            ) : (
              <ChevronRight aria-hidden="true" size={14} className={styles.chevron} />
            )}
          </button>
        )}
        {collapsed || automationOpen ? (
          <div id="automation-subnav" className={styles.subnav}>
            {automationLinks}
          </div>
        ) : null}

        <NavLink
          to="/manual"
          aria-label={t('sidebar.manual')}
          className={({ isActive }) => `${styles.link} ${isActive ? styles.active : ''}`}
        >
          <BookOpen aria-hidden="true" size={18} />
          {collapsed ? null : <span>{t('sidebar.manual')}</span>}
        </NavLink>
        <NavLink
          to="/settings"
          aria-label={t('sidebar.settings')}
          className={({ isActive }) => `${styles.link} ${isActive ? styles.active : ''}`}
        >
          <Settings aria-hidden="true" size={18} />
          {collapsed ? null : <span>{t('sidebar.settings')}</span>}
        </NavLink>
      </nav>

      <div className={styles.automationPanel} data-testid="sidebar-automation-panel">
        {collapsed ? null : <div className={styles.automationTitle}>{t('sidebar.automationTitle')}</div>}
        <div className={styles.automationSwitchRow}>
          <button
            type="button"
            role="switch"
            aria-checked={automationSettings.realtimeAutomationEnabled}
            aria-label={t('sidebar.toggleRealtime')}
            data-testid="sidebar-toggle-realtime"
            className={`${styles.automationSwitch} ${
              automationSettings.realtimeAutomationEnabled ? styles.switchOn : ''
            }`}
            onClick={() =>
              void updateSettings({
                realtimeAutomationEnabled: !automationSettings.realtimeAutomationEnabled,
              })
            }
          >
            <span className={styles.switchDot} />
          </button>
          {collapsed ? null : <span>{t('sidebar.toggleRealtime')}</span>}
        </div>
        <div className={styles.automationSwitchRow}>
          <button
            type="button"
            role="switch"
            aria-checked={automationSettings.scheduledAutomationEnabled}
            aria-label={t('sidebar.toggleScheduled')}
            data-testid="sidebar-toggle-scheduled"
            className={`${styles.automationSwitch} ${
              automationSettings.scheduledAutomationEnabled ? styles.switchOn : ''
            }`}
            onClick={() =>
              void updateSettings({
                scheduledAutomationEnabled: !automationSettings.scheduledAutomationEnabled,
              })
            }
          >
            <span className={styles.switchDot} />
          </button>
          {collapsed ? null : <span>{t('sidebar.toggleScheduled')}</span>}
        </div>
        {collapsed ? null : (
          <div className={styles.distributionRow}>
            <div className={styles.distributionHeader}>
              <span>{t('sidebar.automationDistribution')}</span>
              <span>{ratio}%</span>
            </div>
            <input
              type="range"
              min={MIN_RATIO}
              max={MAX_RATIO}
              step={1}
              value={ratio}
              aria-label={t('sidebar.automationDistribution')}
              data-testid="sidebar-automation-distribution"
              onChange={(event) => handleRatioChange(Number(event.target.value))}
            />
          </div>
        )}
      </div>

      <button
        type="button"
        className={styles.collapseButton}
        aria-label={collapsed ? t('sidebar.expand') : t('sidebar.collapse')}
        onClick={() => setSidebarCollapsed(!collapsed)}
      >
        {collapsed ? (
          <PanelLeftOpen aria-hidden="true" size={18} />
        ) : (
          <PanelLeftClose aria-hidden="true" size={18} />
        )}
      </button>
    </aside>
  );
}
