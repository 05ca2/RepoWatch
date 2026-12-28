import { useState } from 'react';
import { Star, X } from 'lucide-react';
import styles from '../styles/starPrompt.module.css';

export const STAR_REPO_URL = 'https://github.com/05ca2/repository-control-app';
export const STAR_DISMISSED_KEY = 'repo-watch-star-dismissed';

function readDismissed(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(STAR_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

/** 右下角 GitHub Star 推荐卡片：可关闭，关闭状态记入 localStorage。 */
export function StarPrompt() {
  const [dismissed, setDismissed] = useState<boolean>(readDismissed);

  if (dismissed) {
    return null;
  }

  function handleClose() {
    try {
      window.localStorage.setItem(STAR_DISMISSED_KEY, '1');
    } catch {
      // localStorage 不可用时忽略，仅本次隐藏
    }
    setDismissed(true);
  }

  return (
    <aside className={styles.card} data-testid="star-prompt" aria-label="GitHub Star 提示">
      <Star aria-hidden="true" size={16} className={styles.icon} />
      <p className={styles.text}>喜欢 Repo Watch？去 GitHub 给个 ⭐ 吧</p>
      <a
        className={styles.link}
        data-testid="star-link"
        href={STAR_REPO_URL}
        target="_blank"
        rel="noopener noreferrer"
      >
        GitHub 仓库
      </a>
      <button
        type="button"
        className={styles.close}
        data-testid="star-close"
        aria-label="关闭 Star 提示"
        onClick={handleClose}
      >
        <X aria-hidden="true" size={14} />
      </button>
    </aside>
  );
}
