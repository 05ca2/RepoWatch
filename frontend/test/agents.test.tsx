import { describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createClient } from '../src/api/client';
import { Agents } from '../src/pages/Agents';
import type { TaskAgentInfo } from '../src/types';
import { createFakeTransport } from './fakeTransport';

function renderAgents(transport = createFakeTransport()) {
  const client = createClient(transport);
  render(<Agents client={client} />);
  return { client, transport };
}

describe('Agents panel / Phase 10c + 10d', () => {
  it('renders 11 agent cards with status, binary and path, plus dynamic summary and check time', async () => {
    renderAgents();

    expect(screen.getByRole('heading', { level: 1, name: '智能体面板' })).toBeInTheDocument();
    expect(await screen.findByTestId('agents-summary')).toHaveTextContent('已检测到 8 / 15');
    expect(screen.getByTestId('agents-checked-at')).toHaveTextContent('检测时间：');
    expect(screen.queryByTestId('agent-card-qwen')).not.toBeInTheDocument();

    const expected: Array<[string, string, string, boolean]> = [
      ['pi', 'pi', 'pi', true],
      ['codebuddy', 'CodeBuddy', 'codebuddy', true],
      ['codex', 'Codex', 'codex', true],
      ['claude', 'Claude', 'claude', false],
      ['opencode', 'OpenCode', 'opencode', true],
      ['gemini', 'Gemini', 'gemini', true],
      ['cursor-agent', 'Cursor Agent', 'cursor-agent', true],
      ['goose', 'Goose', 'goose', true],
      ['grok', 'Grok', 'grok', true],
      ['qoder', 'Qoder', 'qoder', false],
      ['aider', 'Aider', 'aider', false],
      ['trae', 'Trae', 'traecli', false],
      ['zcode', 'ZCode', 'zcode', false],
      ['copilot', 'GitHub Copilot', 'copilot', false],
      ['kimi', 'Kimi Code', 'kimi', false],
    ];
    for (const [id, label, binary, available] of expected) {
      const card = screen.getByTestId(`agent-card-${id}`);
      expect(card).toHaveAttribute('data-available', available ? 'true' : 'false');
      expect(within(card).getByRole('heading', { name: label })).toBeInTheDocument();
      expect(within(card).getByTestId(`agent-status-${id}`)).toHaveTextContent(
        available ? '已安装' : '未检测到',
      );
      expect(within(card).getByTestId(`agent-binary-${id}`)).toHaveTextContent(binary);
      expect(within(card).getByTestId(`agent-path-${id}`)).toHaveTextContent(
        available ? `/usr/local/bin/${binary}` : '未在 PATH 中找到可执行文件',
      );
    }
  });

  it('re-runs GET /api/tasks/agents on refresh', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport();
    renderAgents(transport);

    await screen.findByTestId('agents-summary');
    const initial = transport.calls.filter(
      (call) => call.method === 'GET' && call.path === '/api/tasks/agents',
    );
    expect(initial).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: '刷新检测' }));
    await waitFor(() =>
      expect(
        transport.calls.filter(
          (call) => call.method === 'GET' && call.path === '/api/tasks/agents',
        ),
      ).toHaveLength(2),
    );
  });

  it('shows an error alert when detection fails', async () => {
    const transport = createFakeTransport({
      agentsError: { status: 500, code: 'INTERNAL_ERROR', message: 'boom' },
    });
    renderAgents(transport);

    expect(await screen.findByTestId('agents-error')).toHaveTextContent('服务内部错误');
  });

  it('shows zero detected agents out of 15 when none are installed', async () => {
    const taskAgents: TaskAgentInfo[] = [
      { id: 'pi', label: 'pi', binary: 'pi', path: null, available: false },
      { id: 'codebuddy', label: 'CodeBuddy', binary: 'codebuddy', path: null, available: false },
      { id: 'codex', label: 'Codex', binary: 'codex', path: null, available: false },
      { id: 'claude', label: 'Claude', binary: 'claude', path: null, available: false },
      { id: 'opencode', label: 'OpenCode', binary: 'opencode', path: null, available: false },
      { id: 'gemini', label: 'Gemini', binary: 'gemini', path: null, available: false },
      { id: 'cursor-agent', label: 'Cursor Agent', binary: 'cursor-agent', path: null, available: false },
      { id: 'goose', label: 'Goose', binary: 'goose', path: null, available: false },
      { id: 'grok', label: 'Grok', binary: 'grok', path: null, available: false },
      { id: 'qoder', label: 'Qoder', binary: 'qoder', path: null, available: false },
      { id: 'aider', label: 'Aider', binary: 'aider', path: null, available: false },
      { id: 'trae', label: 'Trae', binary: 'traecli', path: null, available: false },
      { id: 'zcode', label: 'ZCode', binary: 'zcode', path: null, available: false },
      { id: 'copilot', label: 'GitHub Copilot', binary: 'copilot', path: null, available: false },
      { id: 'kimi', label: 'Kimi Code', binary: 'kimi', path: null, available: false },
    ];
    renderAgents(createFakeTransport({ taskAgents }));

    expect(await screen.findByTestId('agents-summary')).toHaveTextContent('已检测到 0 / 15');
    expect(screen.getByTestId('agent-card-claude')).toHaveAttribute('data-available', 'false');
    expect(screen.getByTestId('agent-card-cursor-agent')).toHaveAttribute('data-available', 'false');
    expect(screen.getByTestId('agent-card-trae')).toHaveAttribute('data-available', 'false');
  });
});
