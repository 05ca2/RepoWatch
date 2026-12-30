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
import { useSettings } from '../settings/SettingsContext';
import styles from '../styles/sidebar.module.css';

/** 可折叠侧边栏：展开态显示图标+文本，折叠态仅图标（aria-label 保留可访问名）。 */
export function Sidebar() {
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
        aria-label="总控制台"
        className={({ isActive }) => `${styles.subLink} ${isActive ? styles.active : ''}`}
      >
        <Gauge aria-hidden="true" size={16} />
        {collapsed ? null : <span>总控制台</span>}
      </NavLink>
      <NavLink
        to="/automation/agents"
        aria-label="智能体面板"
        className={({ isActive }) => `${styles.subLink} ${isActive ? styles.active : ''}`}
      >
        <Bot aria-hidden="true" size={16} />
        {collapsed ? null : <span>智能体面板</span>}
      </NavLink>
    </>
  );

  return (
    <aside
      className={`${styles.sidebar} ${collapsed ? styles.collapsed : ''}`}
      data-testid="sidebar"
      data-collapsed={collapsed ? 'true' : 'false'}
      aria-label="侧边栏"
    >
      <Link to="/" className={styles.brand} aria-label="Repo Watch 首页">
        <img src={brandLogo} alt="" className={styles.brandLogo} width={20} height={20} />
        {collapsed ? null : <span className={styles.brandText}>Repo Watch</span>}
      </Link>

      <nav className={styles.nav} aria-label="主导航">
        <NavLink
          to="/"
          end
          aria-label="概览"
          className={({ isActive }) => `${styles.link} ${isActive ? styles.active : ''}`}
        >
          <LayoutDashboard aria-hidden="true" size={18} />
          {collapsed ? null : <span>概览</span>}
        </NavLink>
        <NavLink
          to="/repos"
          aria-label="仓库目录"
          className={({ isActive }) => `${styles.link} ${isActive ? styles.active : ''}`}
        >
          <FolderKanban aria-hidden="true" size={18} />
          {collapsed ? null : <span>仓库目录</span>}
        </NavLink>
        <NavLink
          to="/manage"
          aria-label="仓库管理"
          className={({ isActive }) => `${styles.link} ${isActive ? styles.active : ''}`}
        >
          <FolderGit2 aria-hidden="true" size={18} />
          {collapsed ? null : <span>仓库管理</span>}
        </NavLink>

        {collapsed ? null : (
          <button
            type="button"
            className={styles.groupHeader}
            aria-expanded={automationOpen}
            aria-controls="automation-subnav"
            aria-label="自动化"
            onClick={() => setAutomationOpen((value) => !value)}
          >
            <Bot aria-hidden="true" size={18} />
            <span>自动化</span>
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
          aria-label="手册"
          className={({ isActive }) => `${styles.link} ${isActive ? styles.active : ''}`}
        >
          <BookOpen aria-hidden="true" size={18} />
          {collapsed ? null : <span>手册</span>}
        </NavLink>
        <NavLink
          to="/settings"
          aria-label="设置"
          className={({ isActive }) => `${styles.link} ${isActive ? styles.active : ''}`}
        >
          <Settings aria-hidden="true" size={18} />
          {collapsed ? null : <span>设置</span>}
        </NavLink>
      </nav>

      <button
        type="button"
        className={styles.collapseButton}
        aria-label={collapsed ? '展开侧边栏' : '折叠侧边栏'}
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
