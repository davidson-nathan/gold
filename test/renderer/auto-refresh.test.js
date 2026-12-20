import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, effectScope, h, nextTick } from 'vue';
import { mount } from '@vue/test-utils';
import { useAutoRefresh } from '../../src/composables/useAutoRefresh.js';

/**
 * Settles queued promise callbacks without relying on timer APIs, which are
 * faked in these tests.
 *
 * @returns {Promise<void>} resolves after the microtask queue drains
 */
async function settle() {
  for (let index = 0; index < 5; index += 1) {
    await Promise.resolve();
  }
}

/**
 * @returns {{
 *   promise: Promise<unknown>,
 *   resolve: (value?: unknown) => void,
 *   reject: (cause?: unknown) => void,
 * }} a promise with external settlement
 */
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/**
 * Overrides the document visibility and notifies listeners.
 *
 * @param {'visible'|'hidden'} state new visibility
 * @returns {void}
 */
function setVisibility(state) {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

let scopes = [];

/**
 * Runs a factory inside a tracked effect scope.
 *
 * @param {() => unknown} factory setup function
 * @returns {unknown} the factory result
 */
function runInScope(factory) {
  const scope = effectScope();
  scopes.push(scope);
  return scope.run(factory);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  for (const scope of scopes) {
    scope.stop();
  }
  scopes = [];
  delete document.visibilityState;
  vi.useRealTimers();
});

describe('useAutoRefresh', () => {
  it('refreshes on the interval', async () => {
    const callback = vi.fn();
    const state = runInScope(() =>
      useAutoRefresh(callback, { intervalMs: 1000 }),
    );
    state.start();

    await vi.advanceTimersByTimeAsync(999);
    expect(callback).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(callback).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(2000);
    expect(callback).toHaveBeenCalledTimes(3);
  });

  it('runs immediately when requested', async () => {
    const callback = vi.fn();
    const state = runInScope(() =>
      useAutoRefresh(callback, { intervalMs: 1000, immediate: true }),
    );
    state.start();
    await settle();

    expect(callback).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1000);
    expect(callback).toHaveBeenCalledTimes(2);
  });

  it('skips a tick while a refresh is still in flight', async () => {
    const work = deferred();
    const callback = vi.fn(() => work.promise);
    const state = runInScope(() =>
      useAutoRefresh(callback, { intervalMs: 1000 }),
    );
    state.start();

    await vi.advanceTimersByTimeAsync(1000);
    expect(callback).toHaveBeenCalledTimes(1);
    expect(state.isRefreshing.value).toBe(true);

    await vi.advanceTimersByTimeAsync(1000);
    expect(callback).toHaveBeenCalledTimes(1);

    work.resolve('done');
    await settle();
    expect(state.isRefreshing.value).toBe(false);

    await vi.advanceTimersByTimeAsync(1000);
    expect(callback).toHaveBeenCalledTimes(2);
  });

  it('pauses while hidden and refreshes once when visible again', async () => {
    const callback = vi.fn();
    const state = runInScope(() =>
      useAutoRefresh(callback, { intervalMs: 1000 }),
    );
    state.start();
    expect(vi.getTimerCount()).toBe(2);

    setVisibility('hidden');
    expect(vi.getTimerCount()).toBe(0);

    await vi.advanceTimersByTimeAsync(5000);
    expect(callback).not.toHaveBeenCalled();

    setVisibility('visible');
    await settle();
    expect(callback).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(2);

    await vi.advanceTimersByTimeAsync(1000);
    expect(callback).toHaveBeenCalledTimes(2);
  });

  it('refreshes at the local midnight boundary', async () => {
    vi.setSystemTime(new Date(2026, 11, 19, 23, 59, 30));
    const callback = vi.fn();
    const state = runInScope(() =>
      useAutoRefresh(callback, { intervalMs: 7 * 24 * 60 * 60 * 1000 }),
    );
    state.start();

    await vi.advanceTimersByTimeAsync(29_000);
    expect(callback).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1_000);
    expect(callback).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
    expect(callback).toHaveBeenCalledTimes(2);
  });

  it('stops on unmount and leaves no timers or listeners', async () => {
    const callback = vi.fn();
    const Harness = defineComponent({
      setup() {
        useAutoRefresh(callback, { intervalMs: 1000 });
        return () => h('div');
      },
    });

    const before = vi.getTimerCount();
    const wrapper = mount(Harness);
    await nextTick();
    expect(vi.getTimerCount() - before).toBe(2);

    wrapper.unmount();
    await nextTick();
    expect(vi.getTimerCount()).toBe(before);

    setVisibility('hidden');
    setVisibility('visible');
    await vi.advanceTimersByTimeAsync(5000);
    expect(callback).not.toHaveBeenCalled();
  });

  it('records a rejected callback instead of throwing', async () => {
    const failure = new Error('refresh failed');
    const callback = vi.fn().mockRejectedValue(failure);
    const state = runInScope(() =>
      useAutoRefresh(callback, { intervalMs: 1000 }),
    );
    state.start();

    await vi.advanceTimersByTimeAsync(1000);
    await settle();

    expect(state.error.value).toBe(failure);
    expect(state.isRefreshing.value).toBe(false);
    expect(state.lastRefreshedAt.value).toBeNull();

    await expect(state.refresh()).resolves.toBeUndefined();
    expect(state.error.value).toBe(failure);
  });

  it('returns the callback result and records the refresh time', async () => {
    const callback = vi.fn(() => 'payload');
    const state = runInScope(() =>
      useAutoRefresh(callback, { intervalMs: 1000 }),
    );

    await expect(state.refresh()).resolves.toBe('payload');
    expect(state.lastRefreshedAt.value).toBe(Date.now());
    expect(state.error.value).toBeNull();
  });

  it('cleans up on scope dispose', async () => {
    const callback = vi.fn();
    const scope = effectScope();
    const state = scope.run(() =>
      useAutoRefresh(callback, { intervalMs: 1000 }),
    );
    state.start();
    expect(vi.getTimerCount()).toBe(2);

    scope.stop();
    expect(vi.getTimerCount()).toBe(0);

    setVisibility('hidden');
    setVisibility('visible');
    await vi.advanceTimersByTimeAsync(5000);
    expect(callback).not.toHaveBeenCalled();
  });
});
