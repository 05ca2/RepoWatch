import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createClient } from '../src/api/client';
import { createFakeTransport } from './fakeTransport';
import { ReposManage } from '../src/pages/ReposManage';

function mockClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  });
  return writeText;
}

describe('ReposManage Webhook', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(navigator, 'clipboard');
  });

  it('shows both webhook URLs, copies them, and renders tunnel hint', async () => {
    const user = userEvent.setup();
    const writeText = mockClipboard();
    const transport = createFakeTransport();
    const client = createClient(transport);
    render(<ReposManage client={client} />);

    const githubUrl = await screen.findByTestId('webhook-github-url');
    expect(githubUrl).toHaveTextContent('http://127.0.0.1:6500/api/webhooks/github');
    expect(screen.getByTestId('webhook-gitlab-url')).toHaveTextContent(
      'http://127.0.0.1:6500/api/webhooks/gitlab',
    );
    expect(screen.getByTestId('webhook-tunnel-hint')).toHaveTextContent(
      '需公网可达，隧道只暴露 /api/webhooks/* 两个路径',
    );

    await user.click(screen.getByRole('button', { name: '复制 GitHub URL' }));
    expect(writeText).toHaveBeenCalledWith('http://127.0.0.1:6500/api/webhooks/github');
    await user.click(screen.getByRole('button', { name: '复制 GitLab URL' }));
    expect(writeText).toHaveBeenCalledWith('http://127.0.0.1:6500/api/webhooks/gitlab');
    expect(
      transport.calls.some((call) => call.method === 'GET' && call.path === '/api/webhook/config'),
    ).toBe(true);
  });

  it('generates a one-time secret, copies it, and never persists or logs it', async () => {
    const user = userEvent.setup();
    const writeText = mockClipboard();
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    const transport = createFakeTransport();
    const client = createClient(transport);
    render(<ReposManage client={client} />);

    const generateButton = await screen.findByRole('button', { name: '生成密钥' });
    expect(screen.queryByTestId('webhook-secret')).not.toBeInTheDocument();

    await user.click(generateButton);

    const secretBox = await screen.findByTestId('webhook-secret');
    const secret = 'whsec_mock_secret_1';
    expect(secretBox).toHaveTextContent(secret);
    expect(screen.getByTestId('webhook-secret-once-hint')).toHaveTextContent('仅显示这一次');
    expect(
      transport.calls.some(
        (call) => call.method === 'POST' && call.path === '/api/webhook/secret/rotate',
      ),
    ).toBe(true);

    await user.click(screen.getByRole('button', { name: '复制密钥' }));
    expect(writeText).toHaveBeenCalledWith(secret);

    // 已配置后切换为「轮换密钥」并提示旧密钥立即失效
    expect(await screen.findByRole('button', { name: '轮换密钥' })).toBeInTheDocument();
    expect(screen.getByTestId('webhook-rotate-hint')).toHaveTextContent(
      '轮换后旧密钥立即失效，需到 GitHub/GitLab 重填',
    );

    // 安全 UI：不落 localStorage、不打日志
    expect(setItemSpy).not.toHaveBeenCalled();
    expect(logSpy).not.toHaveBeenCalled();
    expect(infoSpy).not.toHaveBeenCalled();
    expect(JSON.stringify(window.localStorage)).not.toContain(secret);
  });

  it('shows rotate button and old-secret invalidation hint when already configured', async () => {
    const user = userEvent.setup();
    const writeText = mockClipboard();
    const transport = createFakeTransport({ webhookConfig: { secretConfigured: true } });
    const client = createClient(transport);
    render(<ReposManage client={client} />);

    const rotateButton = await screen.findByRole('button', { name: '轮换密钥' });
    expect(screen.queryByRole('button', { name: '生成密钥' })).not.toBeInTheDocument();
    expect(screen.getByTestId('webhook-rotate-hint')).toHaveTextContent(
      '轮换后旧密钥立即失效，需到 GitHub/GitLab 重填',
    );
    // 配置读取不回显密钥
    expect(screen.queryByTestId('webhook-secret')).not.toBeInTheDocument();

    await user.click(rotateButton);
    const secretBox = await screen.findByTestId('webhook-secret');
    expect(secretBox).toHaveTextContent('whsec_mock_secret_1');

    await user.click(screen.getByRole('button', { name: '复制密钥' }));
    expect(writeText).toHaveBeenCalledWith('whsec_mock_secret_1');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '复制密钥' })).toHaveTextContent('已复制'),
    );
  });
});
