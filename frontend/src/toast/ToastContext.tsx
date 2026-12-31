import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '../i18n/LanguageContext';
import styles from '../styles/toast.module.css';

export type ToastVariant = 'info' | 'success' | 'error';

export interface ToastItem {
  id: number;
  message: string;
  variant: ToastVariant;
}

export interface ToastContextValue {
  showToast(message: string, variant?: ToastVariant): void;
}

const NOOP: ToastContextValue = { showToast: () => undefined };
export const ToastContext = createContext<ToastContextValue>(NOOP);

const AUTO_DISMISS_MS = 4000;
const MAX_TOASTS = 3;

export function ToastProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [items, setItems] = useState<ToastItem[]>([]);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const seq = useRef(0);

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timers.current.delete(id);
    }
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const showToast = useCallback(
    (message: string, variant: ToastVariant = 'info') => {
      const id = ++seq.current;
      setItems((prev) => {
        const next = [...prev, { id, message, variant }].slice(-MAX_TOASTS);
        for (const item of prev) {
          if (!next.some((candidate) => candidate.id === item.id)) {
            const timer = timers.current.get(item.id);
            if (timer) {
              clearTimeout(timer);
              timers.current.delete(item.id);
            }
          }
        }
        return next;
      });
      timers.current.set(
        id,
        setTimeout(() => dismiss(id), AUTO_DISMISS_MS),
      );
    },
    [dismiss],
  );

  useEffect(() => {
    const map = timers.current;
    return () => {
      for (const timer of map.values()) {
        clearTimeout(timer);
      }
      map.clear();
    };
  }, []);

  const value = useMemo<ToastContextValue>(() => ({ showToast }), [showToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className={styles.host} data-testid="toast-host" aria-live="polite">
        {items.map((item) => (
          <div key={item.id} className={styles.toast} role="status" data-variant={item.variant}>
            <span>{item.message}</span>
            <button
              type="button"
              className={styles.close}
              aria-label={t('toast.close')}
              onClick={() => dismiss(item.id)}
            >
              <X aria-hidden="true" size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  return useContext(ToastContext);
}
