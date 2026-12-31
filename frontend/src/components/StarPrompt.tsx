import { useEffect, useState } from 'react';
import { Star, X } from 'lucide-react';
import type { ApiClient } from '../api/client';
import { checkStarred } from '../api/endpoints';
import { apiClient } from '../api/instance';
import { useI18n } from '../i18n/LanguageContext';
import styles from '../styles/starPrompt.module.css';

export const STAR_REPO_URL = 'https://github.com/05ca2/repository-control-app';
export const STAR_CLICKED_KEY = 'repo-watch-star-clicked';
export const STAR_DISMISSED_KEY = 'repo-watch-star-dismissed';
export const STAR_DISMISSED_AT_KEY = 'repo-watch-star-dismissed-at';
export const STAR_DONE_KEY = 'repo-watch-star-done';
export const STAR_REAPPEAR_MS = 3 * 24 * 60 * 60 * 1000;

const STAR_OWNER = new URL(STAR_REPO_URL).pathname.split('/').filter(Boolean)[0] ?? '';
const STAR_REPO = new URL(STAR_REPO_URL).pathname.split('/').filter(Boolean)[1] ?? '';

type Phase = 'ask' | 'confirm' | 'thanks' | 'not-starred' | 'hidden';

function readStorage(key: string): string | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // localStorage 不可用时仅本次会话生效
  }
}

function removeStorage(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // 忽略
  }
}

function initialPhase(now: () => number): Phase {
  if (readStorage(STAR_DONE_KEY) === '1') {
    return 'hidden';
  }
  if (readStorage(STAR_CLICKED_KEY) === '1') {
    return 'confirm';
  }
  const dismissedAt = readStorage(STAR_DISMISSED_AT_KEY);
  if (dismissedAt !== null) {
    const timestamp = Number(dismissedAt);
    if (Number.isFinite(timestamp) && now() < timestamp + STAR_REAPPEAR_MS) {
      return 'hidden';
    }
    return 'ask';
  }
  // Phase 9.1 旧键：视为 dismissed-at 未知，按当前时间起 3 天后重现一次（迁移在 effect 中落时间戳）。
  if (readStorage(STAR_DISMISSED_KEY) === '1') {
    return 'hidden';
  }
  return 'ask';
}

export interface StarPromptProps {
  client?: ApiClient;
  now?: () => number;
}

/** 右下角 GitHub Star 推荐卡片（v2 三态：ask → confirm → thanks/not-starred）。 */
export function StarPrompt({ client = apiClient, now = () => Date.now() }: StarPromptProps) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<Phase>(() => initialPhase(now));
  const [checking, setChecking] = useState(false);

  // 旧键迁移：repo-watch-star-dismissed="1" 尊重一次（记 dismissed-at=now，3 天后重现，之后走新时间戳逻辑）。
  useEffect(() => {
    if (
      readStorage(STAR_DONE_KEY) !== '1' &&
      readStorage(STAR_DISMISSED_KEY) === '1' &&
      readStorage(STAR_DISMISSED_AT_KEY) === null
    ) {
      writeStorage(STAR_DISMISSED_AT_KEY, String(now()));
    }
  }, [now]);

  // 回站检测：点链接后回到本站（focus / visibilitychange→visible）进入 confirm。
  useEffect(() => {
    function onReturn() {
      if (readStorage(STAR_CLICKED_KEY) === '1' && readStorage(STAR_DONE_KEY) !== '1') {
        setPhase('confirm');
      }
    }
    function onVisibilityChange() {
      if (document.visibilityState === 'visible') {
        onReturn();
      }
    }
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  if (phase === 'hidden') {
    return null;
  }

  function handleLinkClick() {
    writeStorage(STAR_CLICKED_KEY, '1');
  }

  function handleDismiss() {
    writeStorage(STAR_DISMISSED_AT_KEY, String(now()));
    removeStorage(STAR_CLICKED_KEY);
    setPhase('hidden');
  }

  async function handleYes() {
    setChecking(true);
    try {
      const result = await checkStarred(client, STAR_OWNER, STAR_REPO);
      if (result.starred === true || result.starred === null) {
        // true → 感谢；null → 无 PAT / 检测失败，信任用户 yes 直接永久关。
        writeStorage(STAR_DONE_KEY, '1');
        removeStorage(STAR_CLICKED_KEY);
        setPhase('thanks');
      } else {
        // false → 还没 star，再给链接。
        removeStorage(STAR_CLICKED_KEY);
        setPhase('not-starred');
      }
    } catch {
      // 检测失败 → 信任用户回答，永久关闭。
      writeStorage(STAR_DONE_KEY, '1');
      removeStorage(STAR_CLICKED_KEY);
      setPhase('thanks');
    } finally {
      setChecking(false);
    }
  }

  if (phase === 'confirm') {
    return (
      <aside className={styles.card} data-testid="star-prompt" aria-label={t('star.ariaAsk')}>
        <Star aria-hidden="true" size={16} className={styles.icon} />
        <p className={styles.text} data-testid="star-confirm-text">
          {t('star.didYouStar')}
        </p>
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.primaryButton}
            data-testid="star-yes"
            disabled={checking}
            onClick={() => void handleYes()}
          >
            {checking ? t('star.checking') : t('star.starred')}
          </button>
          <button
            type="button"
            className={styles.secondaryButton}
            data-testid="star-no"
            disabled={checking}
            onClick={handleDismiss}
          >
            {t('star.notYet')}
          </button>
        </div>
        <button
          type="button"
          className={styles.close}
          data-testid="star-close"
          aria-label={t('star.close')}
          onClick={handleDismiss}
        >
          <X aria-hidden="true" size={14} />
        </button>
      </aside>
    );
  }

  if (phase === 'thanks') {
    return (
      <aside className={styles.card} data-testid="star-prompt" aria-label={t('star.ariaThanks')}>
        <Star aria-hidden="true" size={16} className={styles.icon} />
        <p className={styles.text} data-testid="star-thanks">
          {t('star.thanks')}
        </p>
        <button
          type="button"
          className={styles.close}
          data-testid="star-close"
          aria-label={t('star.close')}
          onClick={() => setPhase('hidden')}
        >
          <X aria-hidden="true" size={14} />
        </button>
      </aside>
    );
  }

  if (phase === 'not-starred') {
    return (
      <aside className={styles.card} data-testid="star-prompt" aria-label={t('star.ariaNotStarred')}>
        <Star aria-hidden="true" size={16} className={styles.icon} />
        <p className={styles.text} data-testid="star-not-starred">
          {t('star.notStarred')}
        </p>
        <a
          className={styles.link}
          data-testid="star-link"
          href={STAR_REPO_URL}
          target="_blank"
          rel="noopener noreferrer"
          onClick={handleLinkClick}
        >
          {t('star.visitAgain')}
        </a>
        <button
          type="button"
          className={styles.close}
          data-testid="star-close"
          aria-label={t('star.close')}
          onClick={handleDismiss}
        >
          <X aria-hidden="true" size={14} />
        </button>
      </aside>
    );
  }

  return (
    <aside className={styles.card} data-testid="star-prompt" aria-label={t('star.ariaHint')}>
      <Star aria-hidden="true" size={16} className={styles.icon} />
      <p className={styles.text}>{t('star.hint')}</p>
      <a
        className={styles.link}
        data-testid="star-link"
        href={STAR_REPO_URL}
        target="_blank"
        rel="noopener noreferrer"
        onClick={handleLinkClick}
      >
        {t('star.repoLink')}
      </a>
      <button
        type="button"
        className={styles.close}
        data-testid="star-close"
        aria-label={t('star.close')}
        onClick={handleDismiss}
      >
        <X aria-hidden="true" size={14} />
      </button>
    </aside>
  );
}
