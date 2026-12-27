import type { ReactNode } from 'react';
import hljs from 'highlight.js/lib/core';
import typescript from 'highlight.js/lib/languages/typescript';
import javascript from 'highlight.js/lib/languages/javascript';
import python from 'highlight.js/lib/languages/python';
import json from 'highlight.js/lib/languages/json';
import bash from 'highlight.js/lib/languages/bash';
import css from 'highlight.js/lib/languages/css';
import markdown from 'highlight.js/lib/languages/markdown';

hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('python', python);
hljs.registerLanguage('json', json);
hljs.registerLanguage('bash', bash);
hljs.registerLanguage('css', css);
hljs.registerLanguage('markdown', markdown);

const EXTENSION_LANGUAGES: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  py: 'python',
  json: 'json',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  css: 'css',
  md: 'markdown',
  markdown: 'markdown',
};

export function languageForFileName(fileName: string): string | null {
  const dot = fileName.lastIndexOf('.');
  if (dot === -1) {
    return null;
  }
  const ext = fileName.slice(dot + 1).toLowerCase();
  return EXTENSION_LANGUAGES[ext] ?? null;
}

const ENTITY_MAP: Record<string, string> = {
  '&lt;': '<',
  '&gt;': '>',
  '&amp;': '&',
  '&quot;': '"',
  '&#x27;': "'",
  '&#39;': "'",
};

function decodeEntities(text: string): string {
  return text.replace(/&(?:lt|gt|amp|quot|#x27|#39);/g, (match) => ENTITY_MAP[match] ?? match);
}

/**
 * 用 highlight.js 对源码做轻量高亮，并把结果解析成 React 节点（仅 span + 纯文本）。
 * 不使用 dangerouslySetInnerHTML：hljs 输出中的实体解码后由 React 自动转义，杜绝 HTML 注入。
 */
export function highlightCode(code: string, language: string): ReactNode[] {
  const html = hljs.highlight(code, { language, ignoreIllegals: true }).value;
  const nodes: ReactNode[] = [];
  const classStack: string[] = [];
  const tokenPattern = /<span class="([^"]*)">|<\/span>|([^<]+)/g;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = tokenPattern.exec(html)) !== null) {
    if (match[1] !== undefined) {
      classStack.push(match[1]);
    } else if (match[0] === '</span>') {
      classStack.pop();
    } else {
      const text = decodeEntities(match[2]);
      if (classStack.length > 0) {
        nodes.push(
          <span key={key++} className={classStack.join(' ')}>
            {text}
          </span>,
        );
      } else {
        nodes.push(text);
      }
    }
  }
  return nodes;
}
