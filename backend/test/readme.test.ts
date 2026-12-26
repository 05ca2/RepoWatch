import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const readme = fs.readFileSync(path.resolve(__dirname, '../../README.md'), 'utf8');

describe('README (Phase 5 §3.2 nine required items)', () => {
  it('documents every CLI command including --no-open', () => {
    for (const command of ['start', 'stop', 'status', 'register', 'list', 'archive', 'rebuild', '--no-open']) {
      expect(readme).toContain(command);
    }
    expect(readme).toContain('6500');
    expect(readme).toContain('REPO_WATCH_HOME');
  });

  it('documents the five data files with 700/600 permissions', () => {
    for (const file of ['events.jsonl', 'events.db', 'fp-cache.db', 'config.json', 'repo-watch.pid']) {
      expect(readme).toContain(file);
    }
    expect(readme).toContain('700');
    expect(readme).toContain('600');
  });

  it('documents polling intervals, security and the locked test script', () => {
    expect(readme).toContain('30s');
    expect(readme).toContain('5min');
    expect(readme).toContain('127.0.0.1');
    expect(readme).toContain('bash scripts/test.sh');
    expect(readme).toContain('scripts/test.sh.sha256');
    expect(readme).toContain('不得修改');
    expect(readme).toContain('npm run ci');
    expect(readme).toContain('Node.js **≥ 20**');
  });
});
