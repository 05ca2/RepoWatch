import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createClient } from '../src/api/client';
import type { Transport } from '../src/api/client';
import { FilePreview } from '../src/components/FilePreview';
import type { FileEntry } from '../src/types';
import filePreviewCss from '../src/styles/filePreview.module.css?raw';

const moduleCssFiles = import.meta.glob('../src/styles/*.module.css', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const TS_SAMPLE = `// comment line
export function greet(name: string): string {
  const count = 42;
  const label = "hi <script>alert(1)</script>";
  return \`hello \${name}\`;
}
`;

const PY_SAMPLE = `# py comment
def add(a, b):
    text = "hi"
    return a + 1
`;

const JSON_SAMPLE = '{"name": "repo", "count": 3}';

function fileEntry(name: string): FileEntry {
  return {
    path: name,
    name,
    type: 'file',
    size: 128,
    modifiedAt: '2026-12-24T09:00:00.000Z',
    previewable: true,
  };
}

function textTransport(contentByPath: Record<string, string>): Transport {
  return async (input) => {
    const url = String(input);
    const path = new URL(url, 'http://fake.local').searchParams.get('path') ?? '';
    if (url.includes('/file/history')) {
      const content = contentByPath[path] ?? '';
      return new Response(`// history ${path}\n${content}`, {
        status: 200,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
    if (url.includes('/file?')) {
      return new Response(contentByPath[path] ?? '', {
        status: 200,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
    return new Response('{}', { status: 404 });
  };
}

const TOKEN_CLASSES = [
  'hljs-keyword',
  'hljs-string',
  'hljs-number',
  'hljs-comment',
  'hljs-title',
];

describe('FilePreview syntax highlighting', () => {
  it('highlights TypeScript with all 5 token classes, keeps testid and escapes HTML', async () => {
    const client = createClient(textTransport({ 'sample.ts': TS_SAMPLE }));
    render(<FilePreview repoId="repo-1" client={client} entry={fileEntry('sample.ts')} />);

    const pre = await screen.findByTestId('file-preview-text');
    for (const tokenClass of TOKEN_CLASSES) {
      expect(pre.querySelector(`.${tokenClass}`), `missing .${tokenClass}`).not.toBeNull();
    }
    // 不注入 HTML：<script> 仅作为文本展示
    expect(pre.querySelector('script')).toBeNull();
    expect(pre.textContent).toContain('<script>alert(1)</script>');
    expect(pre.textContent).toContain('greet');
    expect(pre.textContent).toContain('42');
  });

  it('highlights Python with all 5 token classes', async () => {
    const client = createClient(textTransport({ 'sample.py': PY_SAMPLE }));
    render(<FilePreview repoId="repo-1" client={client} entry={fileEntry('sample.py')} />);

    const pre = await screen.findByTestId('file-preview-text');
    for (const tokenClass of TOKEN_CLASSES) {
      expect(pre.querySelector(`.${tokenClass}`), `missing .${tokenClass}`).not.toBeNull();
    }
    expect(pre.textContent).toContain('def add');
    expect(pre.textContent).toContain('# py comment');
  });

  it('highlights JSON spans and preserves content', async () => {
    const client = createClient(textTransport({ 'sample.json': JSON_SAMPLE }));
    render(<FilePreview repoId="repo-1" client={client} entry={fileEntry('sample.json')} />);

    const pre = await screen.findByTestId('file-preview-text');
    expect(pre.querySelectorAll('span').length).toBeGreaterThan(0);
    expect(pre.querySelector('.hljs-string')).not.toBeNull();
    expect(pre.querySelector('.hljs-number')).not.toBeNull();
    expect(pre.textContent).toBe(JSON_SAMPLE);
  });

  it('falls back to plain text without highlight spans for unknown extensions', async () => {
    const plain = 'plain text <script>alert(2)</script>\n';
    const client = createClient(textTransport({ 'notes.txt': plain }));
    render(<FilePreview repoId="repo-1" client={client} entry={fileEntry('notes.txt')} />);

    const pre = await screen.findByTestId('file-preview-text');
    expect(pre.querySelectorAll('span')).toHaveLength(0);
    expect(pre.querySelector('script')).toBeNull();
    expect(pre.textContent).toBe(plain);
  });

  it('keeps history-text testid and highlights historical text', async () => {
    const user = userEvent.setup();
    const client = createClient(textTransport({ 'sample.ts': TS_SAMPLE }));
    render(
      <FilePreview repoId="repo-1" client={client} entry={fileEntry('sample.ts')} isGit />,
    );
    await screen.findByTestId('file-preview-text');

    await user.type(screen.getByLabelText('commit SHA'), 'a'.repeat(40));
    await user.click(screen.getByRole('button', { name: '查看历史' }));

    const historyPre = await screen.findByTestId('history-text');
    expect(historyPre.querySelector('.hljs-keyword')).not.toBeNull();
    expect(historyPre.querySelector('.hljs-title')).not.toBeNull();
  });
});

describe('filePreview code block styling tokens', () => {
  it('uses design tokens (no hardcoded hex) in .code and highlight classes', () => {
    const codeBlock = /\.code\s*\{([^}]*)\}/.exec(filePreviewCss)?.[1] ?? '';
    expect(codeBlock).toContain('var(--bg-elevated)');
    expect(codeBlock).toContain('var(--text)');
    expect(codeBlock).toContain('var(--border)');
    for (const token of ['--hl-keyword', '--hl-string', '--hl-number', '--hl-comment', '--hl-title']) {
      expect(filePreviewCss).toContain(`var(${token})`);
    }
  });

  it('contains no hardcoded hex colors across src/styles/*.module.css', () => {
    const files = Object.keys(moduleCssFiles);
    expect(files.length).toBeGreaterThan(0);
    for (const [file, css] of Object.entries(moduleCssFiles)) {
      expect(css, `${file} should not hardcode hex colors`).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    }
  });
});
