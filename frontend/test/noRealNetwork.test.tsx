import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createClient } from '../src/api/client';
import { FakeEventSource } from './fakeEventSource';
import { createFakeTransport } from './fakeTransport';
import { REPO_ID_1 } from './fixtures';
import { Dashboard } from '../src/pages/Dashboard';
import { RepoDetail } from '../src/pages/RepoDetail';
import { ReposManage } from '../src/pages/ReposManage';

describe('data transport isolation', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('pages use only injected transport and one native EventSource (no global fetch)', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const transport = createFakeTransport();
    const client = createClient(transport);

    const dashboard = render(
      <MemoryRouter>
        <Dashboard client={client} />
      </MemoryRouter>,
    );
    expect(await screen.findByText('repo-watch')).toBeInTheDocument();
    dashboard.unmount();

    const detail = render(
      <MemoryRouter initialEntries={[`/repos/${REPO_ID_1}`]}>
        <Routes>
          <Route path="/repos/:id" element={<RepoDetail client={client} />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByRole('heading', { name: 'repo-watch' })).toBeInTheDocument();
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(FakeEventSource.instances[0].url).toBe('/api/events/stream');
    const source = FakeEventSource.instances[0];
    detail.unmount();
    expect(source.closeCalls).toBe(1);

    const manage = render(<ReposManage client={client} />);
    expect(await screen.findByText('legacy-tool')).toBeInTheDocument();
    manage.unmount();

    expect(transport.calls.length).toBeGreaterThan(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('api client uses injected transport only', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const transport = vi.fn(createFakeTransport());
    const client = createClient(transport);

    const repos = await client.request<unknown[]>('/api/repos');
    expect(repos.length).toBeGreaterThan(0);
    expect(transport).toHaveBeenCalledWith('/api/repos', undefined);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
