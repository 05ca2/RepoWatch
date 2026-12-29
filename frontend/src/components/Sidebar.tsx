import { Link, NavLink } from 'react-router-dom';
import {
  BookOpen,
  Clock,
  FolderGit2,
  LayoutDashboard,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import brandLogo from '../assets/brand.png';
import { useSettings } from '../settings/SettingsContext';
import styles from '../styles/sidebar.module.css';

/** 可折叠侧边栏：展开态显示图标+文本，折叠态仅图标（aria-label 保留可访问名）。 */
export function Sidebar() {
  const { settings, setSidebarCollapsed } = useSettings();
  const collapsed = settings.sidebarCollapsed;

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
          to="/manage"
          aria-label="仓库管理"
          className={({ isActive }) => `${styles.link} ${isActive ? styles.active : ''}`}
        >
          <FolderGit2 aria-hidden="true" size={18} />
          {collapsed ? null : <span>仓库管理</span>}
        </NavLink>
        <NavLink
          to="/tasks"
          aria-label="自动化任务"
          className={({ isActive }) => `${styles.link} ${isActive ? styles.active : ''}`}
        >
          <Clock aria-hidden="true" size={18} />
          {collapsed ? null : <span>自动化任务</span>}
        </NavLink>
        <NavLink
          to="/manual"
          aria-label="手册"
          className={({ isActive }) => `${styles.link} ${isActive ? styles.active : ''}`}
        >
          <BookOpen aria-hidden="true" size={18} />
          {collapsed ? null : <span>手册</span>}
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
