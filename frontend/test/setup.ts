import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import { FakeEventSource } from './fakeEventSource';

// jsdom 不提供 EventSource；测试统一使用可控 stub
globalThis.EventSource = FakeEventSource as unknown as typeof EventSource;

// Node 26 的实验性 global localStorage 在未传 --localstorage-file 时为 undefined，
// 会覆盖 jsdom 的 window.localStorage；这里补一个内存实现供设置持久化测试使用。
if (typeof window.localStorage === 'undefined') {
  const store = new Map<string, string>();
  const memoryStorage: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) as string) : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    get: () => memoryStorage,
  });
}

afterEach(() => {
  cleanup();
  FakeEventSource.reset();
});
