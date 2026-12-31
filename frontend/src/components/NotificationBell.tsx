import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bell } from 'lucide-react';
import { useI18n } from '../i18n/LanguageContext';
import { useNotification } from '../notifications/NotificationContext';
import { formatDateTime } from '../utils/format';
import styles from '../styles/notificationBell.module.css';

export function NotificationBell() {
  const { t } = useI18n();
  const { items, unreadCount, markRead, markAllRead, clearAll } = useNotification();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    buttonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    };
    const handlePointerDown = (event: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [open, close]);

  return (
    <div className={styles.wrapper} ref={wrapperRef}>
      <button
        ref={buttonRef}
        type="button"
        className={styles.bell}
        aria-label={t('bell.open')}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((value) => !value)}
      >
        <Bell aria-hidden="true" size={18} />
        {unreadCount > 0 ? (
          <span className={styles.badge} data-testid="notification-badge">
            {unreadCount > 99 ? '99+' : String(unreadCount)}
          </span>
        ) : null}
      </button>
      {open ? (
        <div className={styles.panel} role="dialog" aria-label={t('bell.open')}>
          <header className={styles.header}>
            <h2 className={styles.title}>{t('bell.open')}</h2>
            <div className={styles.headerActions}>
              <button type="button" disabled={unreadCount === 0} onClick={markAllRead}>
                {t('bell.markAll')}
              </button>
              <button type="button" disabled={items.length === 0} onClick={clearAll}>
                {t('bell.clear')}
              </button>
            </div>
          </header>
          {items.length === 0 ? (
            <div className={styles.empty}>{t('bell.empty')}</div>
          ) : (
            <ul className={styles.list}>
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className={styles.item}
                    data-testid="notification-item"
                    data-unread={item.read ? 'false' : 'true'}
                    onClick={() => {
                      markRead(item.id);
                      navigate(item.link);
                      close();
                    }}
                  >
                    <span className={styles.itemTitle}>{item.title}</span>
                    <span className={styles.itemBody}>{item.body}</span>
                    <time className={styles.itemTime} dateTime={item.timestamp}>
                      {formatDateTime(item.timestamp)}
                    </time>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <footer className={styles.footer}>
            <Link to="/settings" onClick={() => setOpen(false)}>
              {t('bell.settings')}
            </Link>
          </footer>
        </div>
      ) : null}
    </div>
  );
}
