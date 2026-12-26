import React from 'react';
import '@testing-library/jest-dom';
import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';

// Node 25+/26 exposes an experimental `globalThis.localStorage` getter that returns
// `undefined` unless `--localstorage-file` is passed, which shadows jsdom's storage.
// Install an in-memory Storage only when the active environment lacks a working one.
function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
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
}

function ensureStorage(name: 'localStorage' | 'sessionStorage') {
  const isWorking = (storage: unknown): storage is Storage =>
    typeof storage === 'object' &&
    storage !== null &&
    typeof (storage as Storage).getItem === 'function' &&
    typeof (storage as Storage).setItem === 'function' &&
    typeof (storage as Storage).removeItem === 'function' &&
    typeof (storage as Storage).clear === 'function';

  const existingWindowStorage =
    typeof window !== 'undefined' ? window[name] : undefined;
  const existingGlobalStorage = (globalThis as Record<string, unknown>)[name];

  if (isWorking(existingGlobalStorage) && isWorking(existingWindowStorage)) {
    return;
  }

  const storage = isWorking(existingWindowStorage)
    ? existingWindowStorage
    : isWorking(existingGlobalStorage)
      ? existingGlobalStorage
      : createMemoryStorage();

  if (!isWorking(existingGlobalStorage)) {
    Object.defineProperty(globalThis, name, {
      value: storage,
      configurable: true,
      writable: true,
    });
  }

  if (typeof window !== 'undefined' && !isWorking(existingWindowStorage)) {
    Object.defineProperty(window, name, {
      value: storage,
      configurable: true,
      writable: true,
    });
  }
}

ensureStorage('localStorage');
ensureStorage('sessionStorage');

// Global mock for react-apexcharts so jsdom environments render seamlessly without SVG DOM methods
vi.mock('react-apexcharts', () => ({
  default: (props: any) =>
    React.createElement('div', {
      'data-testid': 'mock-apexchart',
      'data-chart-type': props?.type || 'chart',
    }),
}));
