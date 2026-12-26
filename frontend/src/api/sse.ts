import type { Event as RepoEvent } from '../types';

export interface EventStreamHandlers {
  onEvent(event: RepoEvent): void;
  onOpen?(): void;
  onError?(event: Event): void;
}

export interface EventStreamConnection {
  close(): void;
}

/**
 * 原生 EventSource 连接（浏览器自动重连并携带 Last-Event-ID）。
 * 出错时不 close / 不重建连接，交由浏览器内置重连机制处理。
 */
export function connectEventStream(
  url: string,
  handlers: EventStreamHandlers,
): EventStreamConnection {
  const source = new EventSource(url);
  const listener = (raw: Event) => {
    const message = raw as MessageEvent<string>;
    let parsed: RepoEvent;
    try {
      parsed = JSON.parse(message.data) as RepoEvent;
    } catch {
      return;
    }
    handlers.onEvent(parsed);
  };
  source.addEventListener('repo-event', listener);
  source.onopen = () => {
    handlers.onOpen?.();
  };
  source.onerror = (event) => {
    // 不调用 close()/不重建 EventSource：浏览器自动重连带 Last-Event-ID
    handlers.onError?.(event);
  };
  return {
    close() {
      source.removeEventListener('repo-event', listener);
      source.close();
    },
  };
}
