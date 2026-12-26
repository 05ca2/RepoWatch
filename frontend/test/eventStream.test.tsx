import { describe, expect, it, vi } from 'vitest';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FakeEventSource } from './fakeEventSource';
import { createFakeTransport } from './fakeTransport';
import { FIXTURE_EVENTS, REPO_ID_1 } from './fixtures';
import { createClient } from '../src/api/client';
import { useEvents } from '../src/hooks/useEvents';
import {
  eventMatchesFilter,
  useEventStream,
  type EventStreamFilter,
} from '../src/hooks/useEventStream';
import type { Event } from '../src/types';

function makeEvent(overrides: Partial<Event> & { seq: number }): Event {
  return {
    id: `cccccccc-cccc-4ccc-8ccc-${String(overrides.seq).padStart(12, '0')}`,
    repoId: REPO_ID_1,
    timestamp: '2026-12-24T09:40:00.000Z',
    category: 'file',
    action: 'modify',
    filePath: 'src/main.ts',
    source: 'local-fs',
    detail: { action: 'modify', sizeBytes: 100, isBinary: false },
    ...overrides,
  };
}

function Harness({
  filter,
  page = 1,
  onInsert,
}: {
  filter: EventStreamFilter;
  page?: number;
  onInsert: (event: Event) => void;
}) {
  const { lastSeq, newEventCount, streamState, resetNewEventCount } = useEventStream({
    filter,
    page,
    onInsert,
  });
  return (
    <div>
      <span data-testid="last-seq">{lastSeq}</span>
      <span data-testid="new-count">{newEventCount}</span>
      <span data-testid="stream-state">{streamState}</span>
      <button type="button" onClick={resetNewEventCount}>
        reset
      </button>
    </div>
  );
}

describe('useEventStream', () => {
  it('connects via native EventSource, records lastSeq and dedupes seq <= lastSeq', () => {
    const onInsert = vi.fn();
    render(<Harness filter={{ repoId: REPO_ID_1 }} onInsert={onInsert} />);
    expect(FakeEventSource.instances).toHaveLength(1);
    const source = FakeEventSource.instances[0];
    expect(source.url).toBe('/api/events/stream');

    act(() => source.emitOpen());
    expect(screen.getByTestId('stream-state')).toHaveTextContent('open');

    const first = makeEvent({ seq: 20 });
    act(() => source.emitRepoEvent(first));
    expect(onInsert).toHaveBeenCalledTimes(1);
    expect(onInsert).toHaveBeenCalledWith(first);
    expect(screen.getByTestId('last-seq')).toHaveTextContent('20');

    // 重复 seq 与更小 seq 均丢弃
    act(() => {
      source.emitRepoEvent(first);
      source.emitRepoEvent(makeEvent({ seq: 19 }));
    });
    expect(onInsert).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('last-seq')).toHaveTextContent('20');

    // 非法 JSON 不影响连接
    act(() => source.emitRepoEvent('not-json'));
    expect(screen.getByTestId('last-seq')).toHaveTextContent('20');
  });

  it('inserts only events matching current filter and counts the rest', () => {
    const onInsert = vi.fn();
    render(<Harness filter={{ repoId: REPO_ID_1, category: 'git' }} onInsert={onInsert} />);
    const source = FakeEventSource.instances[0];

    act(() => {
      source.emitRepoEvent(
        makeEvent({
          seq: 20,
          category: 'git',
          action: 'commit',
          filePath: undefined,
          source: 'local-git',
          detail: {
            action: 'commit',
            commitHash: 'd'.repeat(40),
            message: 'commit',
            author: 'bot',
            branch: 'main',
            filesChanged: 1,
            insertions: 1,
            deletions: 0,
          },
        }),
      );
    });
    expect(onInsert).toHaveBeenCalledTimes(1);

    act(() => source.emitRepoEvent(makeEvent({ seq: 21, category: 'file' })));
    expect(onInsert).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('new-count')).toHaveTextContent('1');
    expect(screen.getByTestId('last-seq')).toHaveTextContent('21');

    act(() => {
      source.emitRepoEvent(
        makeEvent({
          seq: 22,
          category: 'git',
          action: 'fetch',
          filePath: undefined,
          source: 'local-git',
          detail: {
            action: 'fetch',
            branch: 'main',
            fromHash: 'a'.repeat(40),
            toHash: 'b'.repeat(40),
          },
        }),
      );
    });
    expect(onInsert).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('new-count')).toHaveTextContent('1');
  });

  it('does not insert on page > 1 and only increments new event count', () => {
    const onInsert = vi.fn();
    render(<Harness filter={{ repoId: REPO_ID_1 }} page={2} onInsert={onInsert} />);
    const source = FakeEventSource.instances[0];
    act(() => source.emitRepoEvent(makeEvent({ seq: 20 })));
    expect(onInsert).not.toHaveBeenCalled();
    expect(screen.getByTestId('new-count')).toHaveTextContent('1');
    expect(screen.getByTestId('last-seq')).toHaveTextContent('20');
  });

  it('matches time range and filePath search filters', () => {
    const filter: EventStreamFilter = {
      repoId: REPO_ID_1,
      q: 'readme',
      from: '2026-12-24T08:05:00.000Z',
      to: '2026-12-24T08:06:00.000Z',
    };
    expect(
      eventMatchesFilter(
        makeEvent({ seq: 1, filePath: 'README.md', timestamp: '2026-12-24T08:05:30.000Z' }),
        filter,
      ),
    ).toBe(true);
    expect(
      eventMatchesFilter(
        makeEvent({ seq: 2, filePath: 'README.md', timestamp: '2026-12-24T08:10:00.000Z' }),
        filter,
      ),
    ).toBe(false);
    expect(
      eventMatchesFilter(
        makeEvent({ seq: 3, filePath: 'docs/guide.md', timestamp: '2026-12-24T08:05:30.000Z' }),
        filter,
      ),
    ).toBe(false);
    expect(
      eventMatchesFilter(
        makeEvent({ seq: 4, filePath: 'README.md', timestamp: '2026-12-24T08:04:59.000Z' }),
        filter,
      ),
    ).toBe(false);
  });

  it('does not close/recreate EventSource on error and closes on unmount', async () => {
    const user = userEvent.setup();
    const onInsert = vi.fn();
    const { unmount } = render(<Harness filter={{ repoId: REPO_ID_1 }} onInsert={onInsert} />);
    const source = FakeEventSource.instances[0];

    act(() => source.emitError());
    expect(screen.getByTestId('stream-state')).toHaveTextContent('error');
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(source.closeCalls).toBe(0);
    expect(source.closed).toBe(false);

    // 浏览器自动重连后仍可继续接收事件
    act(() => source.emitRepoEvent(makeEvent({ seq: 30 })));
    expect(onInsert).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('last-seq')).toHaveTextContent('30');

    await user.click(screen.getByRole('button', { name: 'reset' }));
    expect(screen.getByTestId('new-count')).toHaveTextContent('0');

    unmount();
    expect(source.closeCalls).toBe(1);
    expect(source.closed).toBe(true);
  });
});

describe('useEvents prependEvent', () => {
  it('does not increment total when prepending a duplicate event id', async () => {
    const client = createClient(createFakeTransport());
    const { result } = renderHook(() => useEvents(client, REPO_ID_1, { page: 1, pageSize: 20 }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    const initialTotal = result.current.total;
    const initialCount = result.current.events.length;
    expect(initialTotal).toBeGreaterThan(0);

    const existing = result.current.events[0];
    act(() => result.current.prependEvent(existing));
    expect(result.current.total).toBe(initialTotal);
    expect(result.current.events).toHaveLength(initialCount);

    const fresh: Event = {
      ...FIXTURE_EVENTS[0],
      id: 'dddddddd-dddd-4ddd-8ddd-000000000001',
      seq: 999,
    };
    act(() => result.current.prependEvent(fresh));
    expect(result.current.total).toBe(initialTotal + 1);
    expect(result.current.events).toHaveLength(initialCount + 1);
    expect(result.current.events[0].id).toBe(fresh.id);
  });
});
