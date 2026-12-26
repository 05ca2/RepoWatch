import { useCallback, useEffect, useRef, useState } from 'react';
import { connectEventStream } from '../api/sse';
import { SSE_URL } from '../constants';
import type { Event, EventAction, EventCategory } from '../types';

export interface EventStreamFilter {
  repoId?: string;
  category?: EventCategory | '';
  action?: EventAction | '';
  from?: string;
  to?: string;
  q?: string;
}

export function eventMatchesFilter(event: Event, filter: EventStreamFilter): boolean {
  if (filter.repoId && event.repoId !== filter.repoId) {
    return false;
  }
  if (filter.category && event.category !== filter.category) {
    return false;
  }
  if (filter.action && event.action !== filter.action) {
    return false;
  }
  if (filter.from) {
    const fromMs = Date.parse(filter.from);
    if (!Number.isNaN(fromMs) && Date.parse(event.timestamp) < fromMs) {
      return false;
    }
  }
  if (filter.to) {
    const toMs = Date.parse(filter.to);
    if (!Number.isNaN(toMs) && Date.parse(event.timestamp) > toMs) {
      return false;
    }
  }
  const needle = filter.q?.trim().toLowerCase();
  if (needle && !(event.filePath ?? '').toLowerCase().includes(needle)) {
    return false;
  }
  return true;
}

export type StreamState = 'connecting' | 'open' | 'error';

export interface UseEventStreamOptions {
  filter: EventStreamFilter;
  page?: number;
  onInsert: (event: Event) => void;
  url?: string;
}

export function useEventStream(options: UseEventStreamOptions) {
  const { filter, page = 1, onInsert, url = SSE_URL } = options;
  const [lastSeq, setLastSeq] = useState(0);
  const [newEventCount, setNewEventCount] = useState(0);
  const [streamState, setStreamState] = useState<StreamState>('connecting');

  const lastSeqRef = useRef(0);
  const filterRef = useRef(filter);
  filterRef.current = filter;
  const pageRef = useRef(page);
  pageRef.current = page;
  const onInsertRef = useRef(onInsert);
  onInsertRef.current = onInsert;

  useEffect(() => {
    const connection = connectEventStream(url, {
      onEvent: (event) => {
        if (event.seq <= lastSeqRef.current) {
          return;
        }
        lastSeqRef.current = event.seq;
        setLastSeq(event.seq);
        if (pageRef.current === 1 && eventMatchesFilter(event, filterRef.current)) {
          onInsertRef.current(event);
        } else {
          setNewEventCount((count) => count + 1);
        }
      },
      onOpen: () => setStreamState('open'),
      onError: () => setStreamState('error'),
    });
    return () => {
      connection.close();
    };
  }, [url]);

  const resetNewEventCount = useCallback(() => setNewEventCount(0), []);

  return { lastSeq, newEventCount, streamState, resetNewEventCount };
}
