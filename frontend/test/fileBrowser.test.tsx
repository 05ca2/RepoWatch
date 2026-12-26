import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createClient } from '../src/api/client';
import { FilePreview } from '../src/components/FilePreview';
import { FileTree } from '../src/components/FileTree';
import { createFakeTransport } from './fakeTransport';
import { FIXTURE_FILE_ENTRIES, REPO_ID_1 } from './fixtures';
import type { FileEntry } from '../src/types';

function entryFor(path: string): FileEntry {
  const found = FIXTURE_FILE_ENTRIES.find((item) => item.path === path);
  if (!found) {
    throw new Error(`missing fixture file ${path}`);
  }
  return found;
}

const VALID_SHA = 'a'.repeat(40);

describe('FileTree', () => {
  it('loads root entries excluding .git and expands directories via API', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport();
    const client = createClient(transport);
    const onSelect = vi.fn();
    render(<FileTree repoId={REPO_ID_1} client={client} onSelect={onSelect} />);

    expect(await screen.findByText('README.md')).toBeInTheDocument();
    expect(screen.getByTestId('dir-src')).toBeInTheDocument();
    expect(screen.queryByText('.git')).not.toBeInTheDocument();
    expect(transport.calls.some((call) => call.path.includes('/files?path='))).toBe(true);

    await user.click(screen.getByTestId('dir-src'));
    const mainFile = await screen.findByTestId('file-src/main.ts');
    await user.click(mainFile);
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'src/main.ts', type: 'file' }),
    );
  });
});

describe('FilePreview', () => {
  it('renders text preview and download link', async () => {
    const client = createClient(createFakeTransport());
    render(<FilePreview repoId={REPO_ID_1} client={client} entry={entryFor('src/main.ts')} />);
    const pre = await screen.findByTestId('file-preview-text');
    expect(pre).toHaveTextContent('preview content');
    const link = screen.getByTestId('download-link');
    expect(link).toHaveAttribute('href', `/api/repos/${REPO_ID_1}/file/download?path=src%2Fmain.ts`);
    expect(link).toHaveAttribute('download', 'main.ts');
  });

  it('renders image and pdf preview elements', async () => {
    const client = createClient(createFakeTransport());
    const { rerender } = render(
      <FilePreview repoId={REPO_ID_1} client={client} entry={entryFor('assets/logo.png')} />,
    );
    expect(await screen.findByTestId('file-preview-image')).toHaveAttribute(
      'src',
      `/api/repos/${REPO_ID_1}/file?path=assets%2Flogo.png`,
    );

    rerender(<FilePreview repoId={REPO_ID_1} client={client} entry={entryFor('assets/spec.pdf')} />);
    expect(await screen.findByTestId('file-preview-pdf')).toHaveAttribute(
      'src',
      `/api/repos/${REPO_ID_1}/file?path=assets%2Fspec.pdf`,
    );
  });

  it('shows download-only notice for NOT_PREVIEWABLE (415)', async () => {
    const client = createClient(createFakeTransport());
    render(<FilePreview repoId={REPO_ID_1} client={client} entry={entryFor('assets/icon.svg')} />);
    expect(await screen.findByTestId('download-only-notice')).toHaveTextContent(
      '该类型不可预览，仅可下载',
    );
  });

  it('shows download-only notice for FILE_TOO_LARGE (413) using details.limitBytes', async () => {
    const client = createClient(createFakeTransport());
    const { rerender } = render(
      <FilePreview repoId={REPO_ID_1} client={client} entry={entryFor('data/big-dump.bin')} />,
    );
    expect(await screen.findByTestId('download-only-notice')).toHaveTextContent('超过 50MB 仅可下载');

    // 验证读取后端返回的 details.limitBytes（而非写死 50MB）
    const customTransport = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.includes('/file?')) {
        return new Response(
          JSON.stringify({
            error: {
              code: 'FILE_TOO_LARGE',
              message: 'FILE_TOO_LARGE',
              details: { limitBytes: 10 * 1024 * 1024 },
            },
          }),
          { status: 413, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });
    const customClient = createClient(customTransport);
    rerender(<FilePreview repoId={REPO_ID_1} client={customClient} entry={entryFor('src/main.ts')} />);
    expect(await screen.findByTestId('download-only-notice')).toHaveTextContent('超过 10MB 仅可下载');
  });

  it('renders git history entry, validates 40-char SHA, shows history content and download link', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport();
    const client = createClient(transport);
    render(
      <FilePreview repoId={REPO_ID_1} client={client} entry={entryFor('src/main.ts')} isGit />,
    );
    await screen.findByTestId('file-preview-text');
    const historySection = screen.getByRole('region', { name: 'git 历史版本' });
    expect(historySection).toBeInTheDocument();

    const refInput = screen.getByLabelText('commit SHA');
    await user.type(refInput, 'abc123');
    await user.click(screen.getByRole('button', { name: '查看历史' }));
    expect(await screen.findByTestId('history-error')).toHaveTextContent('40 位小写十六进制');
    expect(transport.calls.some((call) => call.path.includes('/file/history'))).toBe(false);

    await user.clear(refInput);
    await user.type(refInput, VALID_SHA);
    expect(screen.getByTestId('history-download')).toHaveAttribute(
      'href',
      `/api/repos/${REPO_ID_1}/file/history?path=src%2Fmain.ts&ref=${VALID_SHA}&download=1`,
    );
    await user.click(screen.getByRole('button', { name: '查看历史' }));
    const historyContent = await screen.findByTestId('history-text');
    expect(historyContent).toHaveTextContent(`// history src/main.ts @ ${VALID_SHA}`);
    expect(historyContent).toHaveTextContent('preview content');
  });

  it('uses history endpoint (not working-tree file) for history image and pdf preview', async () => {
    const user = userEvent.setup();
    const client = createClient(createFakeTransport());
    const { rerender } = render(
      <FilePreview repoId={REPO_ID_1} client={client} entry={entryFor('assets/logo.png')} isGit />,
    );
    expect(await screen.findByTestId('file-preview-image')).toHaveAttribute(
      'src',
      `/api/repos/${REPO_ID_1}/file?path=assets%2Flogo.png`,
    );
    await user.type(screen.getByLabelText('commit SHA'), VALID_SHA);
    await user.click(screen.getByRole('button', { name: '查看历史' }));
    const historyImage = await screen.findByTestId('history-image');
    expect(historyImage).toHaveAttribute(
      'src',
      `/api/repos/${REPO_ID_1}/file/history?path=assets%2Flogo.png&ref=${VALID_SHA}`,
    );
    expect(historyImage.getAttribute('src')).not.toContain('/file?path=');

    rerender(
      <FilePreview repoId={REPO_ID_1} client={client} entry={entryFor('assets/spec.pdf')} isGit />,
    );
    expect(await screen.findByTestId('file-preview-pdf')).toHaveAttribute(
      'src',
      `/api/repos/${REPO_ID_1}/file?path=assets%2Fspec.pdf`,
    );
    await user.type(screen.getByLabelText('commit SHA'), VALID_SHA);
    await user.click(screen.getByRole('button', { name: '查看历史' }));
    const historyPdf = await screen.findByTestId('history-pdf');
    expect(historyPdf).toHaveAttribute(
      'src',
      `/api/repos/${REPO_ID_1}/file/history?path=assets%2Fspec.pdf&ref=${VALID_SHA}`,
    );
    expect(historyPdf.getAttribute('src')).not.toContain('/file?path=');
  });

  it('shows mapped error when backend rejects history ref', async () => {
    const user = userEvent.setup();
    const transport = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.includes('/file/history')) {
        return new Response(
          JSON.stringify({ error: { code: 'VALIDATION_FAILED', message: 'Request validation failed' } }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (path.includes('/file?')) {
        return new Response('text content', {
          status: 200,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
      return new Response('{}', { status: 404 });
    });
    const client = createClient(transport);
    render(
      <FilePreview repoId={REPO_ID_1} client={client} entry={entryFor('src/main.ts')} isGit />,
    );
    await screen.findByTestId('file-preview-text');
    await user.type(screen.getByLabelText('commit SHA'), VALID_SHA);
    await user.click(screen.getByRole('button', { name: '查看历史' }));
    expect(await screen.findByTestId('history-error')).toHaveTextContent('输入格式有误');
  });

  it('hides git history entry for non-git repositories', async () => {
    const client = createClient(createFakeTransport());
    render(<FilePreview repoId={REPO_ID_1} client={client} entry={entryFor('src/main.ts')} />);
    await screen.findByTestId('file-preview-text');
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'git 历史版本' })).not.toBeInTheDocument(),
    );
  });
});
