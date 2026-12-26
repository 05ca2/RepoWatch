import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { SyncStatus } from '../src/components/SyncStatus';

describe('SyncStatus', () => {
  it('shows lastSyncedAt and watcherState for a local repo', () => {
    render(
      <SyncStatus
        lastSyncedAt="2026-12-24T09:30:00.000Z"
        watcherState="running"
        repoType="local"
      />,
    );
    const root = screen.getByTestId('sync-status');
    expect(within(root).getByText('运行中')).toBeInTheDocument();
    expect(within(root).getByTestId('last-synced')).toHaveTextContent('2026-12-24 09:30:00');
    expect(within(root).queryByTestId('sync-cloud')).not.toBeInTheDocument();
  });

  it('shows cloud polling tag plus error and never-synced state', () => {
    render(<SyncStatus lastSyncedAt={null} watcherState="error" repoType="github" />);
    const root = screen.getByTestId('sync-status');
    expect(within(root).getByTestId('sync-cloud')).toHaveTextContent('云端轮询');
    expect(within(root).getByText('异常')).toBeInTheDocument();
    expect(within(root).getByTestId('last-synced')).toHaveTextContent('尚未同步');
  });

  it('shows gitlab cloud polling with running state', () => {
    render(
      <SyncStatus
        lastSyncedAt="2026-12-24T09:25:00.000Z"
        watcherState="running"
        repoType="gitlab"
      />,
    );
    expect(screen.getByTestId('sync-cloud')).toHaveTextContent('云端轮询');
    expect(screen.getByText('运行中')).toBeInTheDocument();
  });
});
