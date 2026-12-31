import { useEffect, useState } from 'react';
import type { ApiClient } from '../api/client';
import {
  fileDownloadUrl,
  filePreviewUrl,
  getHistory,
  historyDownloadUrl,
  historyPreviewUrl,
} from '../api/endpoints';
import type { ContentPreviewResult } from '../api/endpoints';
import { errorMessage } from '../api/errors';
import { COMMIT_SHA_REGEX } from '../constants';
import { useI18n } from '../i18n/LanguageContext';
import { useFilePreview } from '../hooks/useFiles';
import { highlightCode, languageForFileName } from '../lib/highlight';
import type { FileEntry } from '../types';
import { formatBytes } from '../utils/format';
import styles from '../styles/filePreview.module.css';

export interface FilePreviewProps {
  repoId: string;
  client: ApiClient;
  entry: FileEntry | null;
  isGit?: boolean;
}

function PreviewBody({
  preview,
  entry,
  previewUrl,
  testIdPrefix,
}: {
  preview: ContentPreviewResult;
  entry: FileEntry;
  previewUrl: string;
  testIdPrefix: string;
}) {
  switch (preview.kind) {
    case 'text': {
      const language = languageForFileName(entry.name);
      return (
        <pre className={styles.code} data-testid={`${testIdPrefix}-text`}>
          {language ? highlightCode(preview.content, language) : preview.content}
        </pre>
      );
    }
    case 'image':
      return (
        <img
          className={styles.media}
          data-testid={`${testIdPrefix}-image`}
          src={previewUrl}
          alt={entry.name}
        />
      );
    case 'pdf':
      return (
        <iframe
          className={styles.pdfFrame}
          data-testid={`${testIdPrefix}-pdf`}
          title={entry.name}
          src={previewUrl}
        />
      );
    case 'too_large':
    case 'not_previewable':
      return (
        <div className={styles.notice} role="status" data-testid="download-only-notice">
          {preview.message}
        </div>
      );
  }
}

export function FilePreview({ repoId, client, entry, isGit = false }: FilePreviewProps) {
  const { t } = useI18n();
  const { preview, loading, error } = useFilePreview(client, repoId, entry);

  const [refInput, setRefInput] = useState('');
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyResult, setHistoryResult] = useState<ContentPreviewResult | null>(null);
  const [historyRef, setHistoryRef] = useState('');
  const [historyError, setHistoryError] = useState<string | null>(null);

  useEffect(() => {
    setRefInput('');
    setHistoryLoading(false);
    setHistoryResult(null);
    setHistoryRef('');
    setHistoryError(null);
  }, [entry?.path]);

  async function handleHistorySubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!entry || entry.type !== 'file') {
      return;
    }
    const ref = refInput.trim();
    if (!COMMIT_SHA_REGEX.test(ref)) {
      setHistoryResult(null);
      setHistoryError(t('filePreview.shaInvalid'));
      return;
    }
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const result = await getHistory(client, repoId, entry.path, ref);
      setHistoryResult(result);
      setHistoryRef(ref);
    } catch (err: unknown) {
      setHistoryResult(null);
      setHistoryRef('');
      setHistoryError(errorMessage(err));
    } finally {
      setHistoryLoading(false);
    }
  }

  if (!entry) {
    return <div className={styles.placeholder}>{t('filePreview.select')}</div>;
  }
  if (entry.type === 'dir') {
    return <div className={styles.placeholder}>{t('filePreview.dir')}</div>;
  }

  const validRef = COMMIT_SHA_REGEX.test(refInput.trim());

  return (
    <div className={styles.panel} data-testid="file-preview">
      <header className={styles.header}>
        <span className={styles.name}>{entry.path}</span>
        <span className={styles.meta}>{formatBytes(entry.size)}</span>
        <a
          className={styles.download}
          data-testid="download-link"
          href={fileDownloadUrl(repoId, entry.path)}
          download={entry.name}
        >
          {t('filePreview.download')}
        </a>
      </header>

      {loading ? (
        <div className={styles.placeholder}>{t('filePreview.loading')}</div>
      ) : error ? (
        <div className={styles.notice} role="alert">
          {t('filePreview.failed', { error })}
        </div>
      ) : preview === null ? (
        <div className={styles.placeholder}>{t('filePreview.empty')}</div>
      ) : (
        <PreviewBody
          preview={preview}
          entry={entry}
          previewUrl={filePreviewUrl(repoId, entry.path)}
          testIdPrefix="file-preview"
        />
      )}

      {isGit ? (
        <section className={styles.history} aria-label={t('filePreview.historySection')}>
          <h3 className={styles.historyTitle}>{t('filePreview.historyTitle')}</h3>
          <form className={styles.historyForm} onSubmit={(event) => void handleHistorySubmit(event)}>
            <label htmlFor="history-ref">commit SHA</label>
            <input
              id="history-ref"
              type="text"
              placeholder={t('filePreview.shaPlaceholder')}
              value={refInput}
              onChange={(event) => setRefInput(event.target.value)}
            />
            <button type="submit" disabled={historyLoading}>
              {historyLoading ? t('filePreview.querying') : t('filePreview.viewHistory')}
            </button>
          </form>
          {historyError ? (
            <div className={styles.notice} role="alert" data-testid="history-error">
              {t('filePreview.historyFailed', { error: historyError })}
            </div>
          ) : null}
          {historyResult ? (
            <div className={styles.historyResult} data-testid="history-result">
              <PreviewBody
                preview={historyResult}
                entry={entry}
                previewUrl={historyPreviewUrl(repoId, entry.path, historyRef)}
                testIdPrefix="history"
              />
            </div>
          ) : null}
          {validRef ? (
            <a
              className={styles.historyDownload}
              data-testid="history-download"
              href={historyDownloadUrl(repoId, entry.path, refInput.trim())}
              download={`${entry.name}@${refInput.trim().slice(0, 7)}`}
            >
              {t('filePreview.downloadHistory')}
            </a>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
