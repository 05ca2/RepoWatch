import { describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createClient } from '../src/api/client';
import { Agents } from '../src/pages/Agents';
import { createFakeTransport } from './fakeTransport';

function renderAgents(transport = createFakeTransport()) {
  const client = createClient(transport);
  render(<Agents client={client} />);
  return { client, transport };
}

describe('Agents panel / Phase 10c', () => {
  it('renders 5 agent cards with status, binary and path, plus summary and check time', async () => {
    renderAgents();

    expect(screen.getByRole('heading', { level: 1, name: '智能体面板' })).toBeInTheDocument();
    expect(await screen.findByTestId('agents-summary')).toHaveTextContent('已检测到 4 / 5');
    expect(screen.getByTestId('agents-checked-at')).toHaveTextContent('检测时间：');

    for (const id of ['pi', 'codebuddy', 'codex', 'claude', 'opencode']) {
      expect(screen.getByTestId(`agent-card-${id}`)).toBeInTheDocument();
    }
    const pi = within(screen.getByTestId('agent-card-pi'));
    expect(pi.getByTestId('agent-status-pi')).toHaveTextContent('已安装');
    expect(pi.getByTestId('agent-binary-pi')).toHaveTextContent('pi');
    expect(pi.getByTestId('agent-path-pi')).toHaveTextContent('/usr/local/bin/pi');
    expect(screen.getByTestId('agent-card-pi')).toHaveAttribute('data-available', 'true');

    const claude = within(screen.getByTestId('agent-card-claude'));
    expect(claude.getByTestId('agent-status-claude')).toHaveTextContent('未检测到');
    expect(claude.getByTestId('agent-binary-claude')).toHaveTextContent('claude');
    expect(claude.getByTestId('agent-path-claude')).toHaveTextContent('未在 PATH 中找到可执行文件');
    expect(screen.getByTestId('agent-card-claude')).toHaveAttribute('data-available', 'false');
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

  it('shows zero detected agents when none are installed', async () => {
    const transport = createFakeTransport({
      taskAgents: [
        { id: 'pi', label: 'pi', binary: 'pi', path: null, available: false },
        { id: 'codebuddy', label: 'CodeBuddy', binary: 'codebuddy', path: null, available: false },
        { id: 'codex', label: 'Codex', binary: 'codex', path: null, available: false },
        { id: 'claude', label: 'Claude', binary: 'claude', path: null, available: false },
        { id: 'opencode', label: 'OpenCode', binary: 'opencode', path: null, available: false },
      ],
    });
    renderAgents(transport);

    expect(await screen.findByTestId('agents-summary')).toHaveTextContent('已检测到 0 / 5');
    expect(screen.getByTestId('agent-card-claude')).toHaveAttribute('data-available', 'false');
  });
});
