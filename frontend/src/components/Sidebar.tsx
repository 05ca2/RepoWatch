import { useEffect, useState } from 'react';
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
import { useI18n } from '../i18n/LanguageContext';
import { useSettings } from '../settings/SettingsContext';
import styles from '../styles/sidebar.module.css';

/** 可折叠侧边栏：展开态显示图标+文本，折叠态仅图标（aria-label 保留可访问名）。 */
export function Sidebar() {
  const { t } = useI18n();
  const { settings, setSidebarCollapsed } = useSettings();
  const collapsed = settings.sidebarCollapsed;
  const location = useLocation();
  const [automationOpen, setAutomationOpen] = useState(true);

  useEffect(() => {
    if (location.pathname.startsWith('/automation')) {
      setAutomationOpen(true);
    }
  }, [location.pathname]);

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
