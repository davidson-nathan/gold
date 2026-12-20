/**
 * Re-runs a local callback on a fixed interval and at every local midnight,
 * while the owning view is mounted and the document is visible.
 *
 * The composable performs no network access: it only re-invokes the supplied
 * callback so views can recompute time-dependent values such as accruals.
 */
import {
  getCurrentInstance,
  getCurrentScope,
  onMounted,
  onScopeDispose,
  onUnmounted,
  ref,
} from 'vue';

/**
 * Milliseconds from `now` to the next local midnight.
 *
 * @param {Date} [now] reference instant, the current time by default
 * @returns {number} non-negative delay
 */
function msUntilMidnight(now = new Date()) {
  const next = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    0,
    0,
  );
  return Math.max(0, next.getTime() - now.getTime());
}

/**
 * Runs `callback` periodically and when the calendar date changes.
 *
 * The timer only covers the interval; a second timer fires at the next local
 * midnight date boundary so time-dependent values recompute when the date
 * changes. A tick is skipped while a previous call is still in flight, so the
 * callback never runs concurrently with itself.
 *
 * @param {() => unknown} callback work to repeat
 * @param {{ intervalMs?: number, immediate?: boolean }} [options] schedule
 * @returns {{
 *   refresh: () => Promise<unknown>,
 *   start: () => void,
 *   stop: () => void,
 *   isRefreshing: import('vue').Ref<boolean>,
 *   lastRefreshedAt: import('vue').Ref<number|null>,
 *   error: import('vue').Ref<unknown>,
 * }} the reactive state and the controls
 */
export function useAutoRefresh(
  callback,
  { intervalMs = 60000, immediate = false } = {},
) {
  const isRefreshing = ref(false);
  const lastRefreshedAt = ref(null);
  const error = ref(null);

  let pending = null;
  let intervalTimer = null;
  let midnightTimer = null;
  let active = false;
  let disposed = false;

  /**
   * @returns {boolean} whether the document exists and is not hidden
   */
  function isDocumentVisible() {
    return (
      typeof document === 'undefined' || document.visibilityState !== 'hidden'
    );
  }

  /**
   * Cancels both timers.
   *
   * @returns {void}
   */
  function clearTimers() {
    if (intervalTimer !== null) {
      clearInterval(intervalTimer);
      intervalTimer = null;
    }
    if (midnightTimer !== null) {
      clearTimeout(midnightTimer);
      midnightTimer = null;
    }
  }

  /**
   * Arms the next midnight refresh when none is armed.
   *
   * @returns {void}
   */
  function scheduleMidnight() {
    if (midnightTimer !== null || disposed) {
      return;
    }
    midnightTimer = setTimeout(() => {
      midnightTimer = null;
      void refresh();
      if (active && isDocumentVisible()) {
        scheduleMidnight();
      }
    }, msUntilMidnight());
  }

  /**
   * Arms the interval and midnight timers when the view is active and
   * visible.
   *
   * @returns {void}
   */
  function schedule() {
    if (disposed || !active || !isDocumentVisible()) {
      return;
    }
    if (intervalMs > 0 && intervalTimer === null) {
      intervalTimer = setInterval(() => {
        void refresh();
      }, intervalMs);
    }
    scheduleMidnight();
  }

  /**
   * Pauses the schedule while hidden and resumes with one refresh when the
   * document becomes visible again.
   *
   * @returns {void}
   */
  function handleVisibilityChange() {
    if (disposed || !active) {
      return;
    }
    if (isDocumentVisible()) {
      schedule();
      void refresh();
    } else {
      clearTimers();
    }
  }

  /**
   * Starts the schedule. Safe to call more than once.
   *
   * @returns {void}
   */
  function start() {
    if (disposed || active) {
      return;
    }
    active = true;
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    if (!isDocumentVisible()) {
      return;
    }
    schedule();
    if (immediate) {
      void refresh();
    }
  }

  /**
   * Stops the schedule and removes the visibility listener. Safe to call more
   * than once.
   *
   * @returns {void}
   */
  function stop() {
    active = false;
    clearTimers();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
  }

  /**
   * Runs the callback once, sharing the in-flight call instead of starting an
   * overlapping one. The returned promise resolves with the callback result
   * or with undefined when it fails; failures are recorded in `error`.
   *
   * @returns {Promise<unknown>} the callback result or undefined
   */
  function refresh() {
    if (pending) {
      return pending;
    }
    isRefreshing.value = true;
    error.value = null;
    pending = Promise.resolve()
      .then(() => callback())
      .then(
        (result) => {
          lastRefreshedAt.value = Date.now();
          return result;
        },
        (cause) => {
          error.value = cause;
          return undefined;
        },
      )
      .finally(() => {
        isRefreshing.value = false;
        pending = null;
      });
    return pending;
  }

  if (getCurrentInstance()) {
    onMounted(start);
    onUnmounted(stop);
  }
  if (getCurrentScope()) {
    onScopeDispose(() => {
      disposed = true;
      stop();
    });
  }

  return { refresh, start, stop, isRefreshing, lastRefreshedAt, error };
}
