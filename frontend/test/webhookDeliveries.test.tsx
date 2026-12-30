import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createClient, type Transport } from '../src/api/client';
import { ReposManage } from '../src/pages/ReposManage';
import { ToastProvider } from '../src/toast/ToastContext';
import type { WebhookDelivery } from '../src/types';
import { createFakeTransport, type FakeTransport } from './fakeTransport';

const DELIVERY_GITHUB_ACCEPTED = 'd0000000-0000-4000-8000-000000000001';
const DELIVERY_GITLAB_UNMATCHED = 'd0000000-0000-4000-8000-000000000002';
const DELIVERY_INVALID_SIGNATURE = 'd0000000-0000-4000-8000-000000000003';

function makeDelivery(overrides: Partial<WebhookDelivery> = {}): WebhookDelivery {
  return {
    id: DELIVERY_GITHUB_ACCEPTED,
    platform: 'github',
    deliveryId: 'gh-delivery-1',
    eventType: 'push',
    outcome: 'accepted',
    statusCode: 200,
    repoId: '30000000-0000-4000-8000-000000000001',
    eventId: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000030',
    summary: 'cloud_push',
    receivedAt: '2026-12-29T10:00:00.000Z',
    ...overrides,
  };
}

const DELIVERIES: WebhookDelivery[] = [
  makeDelivery(),
  makeDelivery({
    id: DELIVERY_GITLAB_UNMATCHED,
    platform: 'gitlab',
    deliveryId: null,
    eventType: 'Push Hook',
    outcome: 'unmatched',
    statusCode: 200,
    repoId: null,
    eventId: null,
    summary: '未匹配已注册仓库',
    receivedAt: '2026-12-29T09:30:00.000Z',
  }),
  makeDelivery({
    id: DELIVERY_INVALID_SIGNATURE,
    platform: 'github',
    deliveryId: 'gh-delivery-2',
    eventType: null,
    outcome: 'invalid_signature',
    statusCode: 401,
    repoId: null,
    eventId: null,
    summary: '签名或令牌校验失败',
    receivedAt: '2026-12-29T09:00:00.000Z',
  }),
];

/** 包装 fake transport：GET deliveries 一律失败。 */
function createDeliveriesErrorTransport(): FakeTransport {
  const inner = createFakeTransport({ webhookDeliveries: DELIVERIES });
  const wrapped = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (raw.includes('/api/webhook/deliveries')) {
      return new Response(
        JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'boom' } }),
        { status: 500, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return inner(input, init);
  }) as FakeTransport;
  wrapped.calls = inner.calls;
  return wrapped;
}

/** 包装 fake transport：DELETE deliveries 一律失败（GET 正常）。 */
function createClearFailingTransport(): FakeTransport {
  const inner = createFakeTransport({ webhookDeliveries: DELIVERIES });
  const wrapped = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    if (raw.includes('/api/webhook/deliveries') && method === 'DELETE') {
      return new Response(
        JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'clear failed' } }),
        { status: 500, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return inner(input, init);
  }) as FakeTransport;
  wrapped.calls = inner.calls;
  return wrapped;
}

function renderManage(transport: FakeTransport | Transport, { withToast = false } = {}) {
  const client = createClient(transport);
  const element = (
    <MemoryRouter initialEntries={['/manage']}>
      <Routes>
        <Route path="/manage" element={<ReposManage client={client} />} />
      </Routes>
    </MemoryRouter>
  );
  render(withToast ? <ToastProvider>{element}</ToastProvider> : element);
  return { client, transport };
}

describe('Webhook deliveries / Phase 13 投递历史', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('loads deliveries with time/platform/Chinese outcome/eventType/summary/repo link', async () => {
    const transport = createFakeTransport({ webhookDeliveries: DELIVERIES });
    renderManage(transport);

    const section = await screen.findByTestId('webhook-deliveries-section');
    expect(within(section).getByRole('heading', { level: 3 })).toHaveTextContent('投递历史');

    const list = within(section).getByTestId('webhook-deliveries');
    const first = within(list).getByTestId(`webhook-delivery-${DELIVERY_GITHUB_ACCEPTED}`);
    expect(first).toHaveAttribute('data-outcome', 'accepted');
    expect(first).toHaveTextContent('2026-12-29 10:00:00');
    expect(first).toHaveTextContent('GitHub');
    expect(first).toHaveTextContent('已接收');
    expect(
      within(first).getByTestId(`webhook-delivery-event-${DELIVERY_GITHUB_ACCEPTED}`),
    ).toHaveTextContent('push');
    expect(
      within(first).getByTestId(`webhook-delivery-summary-${DELIVERY_GITHUB_ACCEPTED}`),
    ).toHaveTextContent('cloud_push');
    const repoLink = within(first).getByTestId(
      `webhook-delivery-repo-${DELIVERY_GITHUB_ACCEPTED}`,
    );
    expect(repoLink).toHaveAttribute('href', '/repos/30000000-0000-4000-8000-000000000001');

    const second = within(list).getByTestId(`webhook-delivery-${DELIVERY_GITLAB_UNMATCHED}`);
    expect(second).toHaveTextContent('GitLab');
    expect(second).toHaveTextContent('未匹配仓库');
    expect(second).toHaveTextContent('Push Hook');
    expect(within(second).queryByRole('link')).not.toBeInTheDocument();

    const third = within(list).getByTestId(`webhook-delivery-${DELIVERY_INVALID_SIGNATURE}`);
    expect(third).toHaveTextContent('签名无效');
    expect(
      within(third).queryByTestId(`webhook-delivery-event-${DELIVERY_INVALID_SIGNATURE}`),
    ).not.toBeInTheDocument();

    // 挂载请求带 limit=20
    const getCalls = transport.calls.filter(
      (call) => call.method === 'GET' && call.path.startsWith('/api/webhook/deliveries'),
    );
    expect(getCalls.length).toBeGreaterThanOrEqual(1);
    expect(getCalls[0].path).toBe('/api/webhook/deliveries?limit=20');
  });

  it('shows empty state when no deliveries', async () => {
    renderManage(createFakeTransport());
    const section = await screen.findByTestId('webhook-deliveries-section');
    expect(
      await within(section).findByTestId('webhook-deliveries-empty'),
    ).toHaveTextContent('暂无投递记录');
    expect(screen.getByTestId('webhook-deliveries-clear')).toBeDisabled();
  });

  it('shows role=alert error when loading fails', async () => {
    renderManage(createDeliveriesErrorTransport());
    const error = await screen.findByTestId('webhook-deliveries-error');
    expect(error).toHaveAttribute('role', 'alert');
    expect(error).toHaveTextContent('服务内部错误');
  });

  it('refresh re-fetches deliveries', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport({ webhookDeliveries: DELIVERIES });
    renderManage(transport);
    await screen.findByTestId(`webhook-delivery-${DELIVERY_GITHUB_ACCEPTED}`);

    await user.click(screen.getByTestId('webhook-deliveries-refresh'));
    await waitFor(() => {
      const getCalls = transport.calls.filter(
        (call) => call.method === 'GET' && call.path.startsWith('/api/webhook/deliveries'),
      );
      expect(getCalls.length).toBeGreaterThanOrEqual(2);
    });
    expect(screen.getByTestId(`webhook-delivery-${DELIVERY_GITHUB_ACCEPTED}`)).toBeInTheDocument();
  });

  it('clears deliveries via DELETE, shows empty state and toast', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport({ webhookDeliveries: DELIVERIES });
    renderManage(transport, { withToast: true });
    await screen.findByTestId(`webhook-delivery-${DELIVERY_GITHUB_ACCEPTED}`);

    await user.click(screen.getByTestId('webhook-deliveries-clear'));
    await waitFor(() => {
      expect(
        transport.calls.some(
          (call) => call.method === 'DELETE' && call.path === '/api/webhook/deliveries',
        ),
      ).toBe(true);
    });
    expect(await screen.findByTestId('webhook-deliveries-empty')).toBeInTheDocument();
    expect(screen.getByText('已清空投递历史')).toBeInTheDocument();
    expect(screen.getByTestId('webhook-deliveries-clear')).toBeDisabled();
  });

  it('shows error when clear fails and keeps the list', async () => {
    const user = userEvent.setup();
    const transport = createClearFailingTransport();
    renderManage(transport);
    await screen.findByTestId(`webhook-delivery-${DELIVERY_GITHUB_ACCEPTED}`);

    await user.click(screen.getByTestId('webhook-deliveries-clear'));
    const error = await screen.findByTestId('webhook-deliveries-error');
    expect(error).toHaveAttribute('role', 'alert');
    expect(error).toHaveTextContent('服务内部错误');
    expect(
      screen.getByTestId(`webhook-delivery-${DELIVERY_GITHUB_ACCEPTED}`),
    ).toBeInTheDocument();
  });

  it('keeps existing webhook URL/secret area intact', async () => {
    renderManage(createFakeTransport({ webhookDeliveries: DELIVERIES }));
    await screen.findByTestId(`webhook-delivery-${DELIVERY_GITHUB_ACCEPTED}`);
    expect(screen.getByTestId('webhook-github-url')).toBeInTheDocument();
    expect(screen.getByTestId('webhook-gitlab-url')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Webhook' })).toBeInTheDocument();
  });
});
