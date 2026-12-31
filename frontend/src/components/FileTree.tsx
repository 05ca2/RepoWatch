import type { ApiClient } from '../api/client';
import { useI18n } from '../i18n/LanguageContext';
import { useFiles } from '../hooks/useFiles';
import type { FileEntry } from '../types';
import styles from '../styles/fileTree.module.css';

export interface FileTreeProps {
  repoId: string;
  client: ApiClient;
  onSelect: (entry: FileEntry) => void;
  selectedPath?: string;
}

export function FileTree({ repoId, client, onSelect, selectedPath }: FileTreeProps) {
  const { t } = useI18n();
  const { entriesByDir, expanded, loading, error, toggleDir } = useFiles(client, repoId);

  function renderDir(dirPath: string) {
    const items = entriesByDir[dirPath] ?? [];
    return (
      <ul className={styles.tree}>
        {items.map((entry) =>
          entry.type === 'dir' ? (
            <li key={entry.path} className={styles.node}>
              <button
                type="button"
                className={styles.dirButton}
                aria-expanded={expanded.has(entry.path)}
                data-testid={`dir-${entry.path}`}
                onClick={() => void toggleDir(entry)}
              >
                {expanded.has(entry.path) ? '▾' : '▸'} {entry.name}
              </button>
              {expanded.has(entry.path) ? renderDir(entry.path) : null}
            </li>
          ) : (
            <li key={entry.path} className={styles.node}>
              <button
                type="button"
                className={`${styles.fileButton} ${selectedPath === entry.path ? styles.selected : ''}`}
                data-testid={`file-${entry.path}`}
                onClick={() => onSelect(entry)}
              >
                {entry.name}
              </button>
            </li>
          ),
        )}
      </ul>
    );
  }

  if (error) {
    return (
      <div className={styles.state} role="alert">
        {t('fileTree.loadFailed', { error })}
      </div>
    );
  }
  if (loading) {
    return <div className={styles.state}>{t('fileTree.loading')}</div>;
  }
  return (
    <div className={styles.root} data-testid="file-tree">
      {renderDir('')}
    </div>
  );
}
