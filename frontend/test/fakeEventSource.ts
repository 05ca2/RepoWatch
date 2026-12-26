type Listener = ((event: Event) => void) | { handleEvent(event: Event): void };

/**
 * 测试用 EventSource stub：记录实例、可手动触发 open/error/repo-event，
 * 用于验证原生 EventSource 重连语义（出错不 close/不重建）。
 */
export class FakeEventSource {
  static instances: FakeEventSource[] = [];

  static reset() {
    FakeEventSource.instances = [];
  }

  readonly url: string;
  readonly withCredentials = false;
  readyState = 0;
  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  closeCalls = 0;
  closed = false;
  private listeners = new Map<string, Set<Listener>>();

  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: Listener | null): void {
    if (!listener) return;
    if (!this.listeners.has(type)) {
      this.listeners.set(type, new Set());
    }
    this.listeners.get(type)!.add(listener);
  }

  removeEventListener(type: string, listener: Listener | null): void {
    if (!listener) return;
    this.listeners.get(type)?.delete(listener);
  }

  close(): void {
    this.closeCalls += 1;
    this.closed = true;
  }

  emitOpen(): void {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }

  emitError(): void {
    this.onerror?.(new Event('error'));
  }

  emitRepoEvent(data: unknown): void {
    const message = {
      data: typeof data === 'string' ? data : JSON.stringify(data),
    } as MessageEvent;
    const listeners = this.listeners.get('repo-event');
    if (!listeners) return;
    for (const listener of listeners) {
      if (typeof listener === 'function') {
        listener(message as unknown as Event);
      } else {
        listener.handleEvent(message as unknown as Event);
      }
    }
  }
}
