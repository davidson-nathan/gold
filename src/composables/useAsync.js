/**
 * Tracks one asynchronous operation: its result, its error and whether it is
 * running. `reload()` re-runs the operation and never rejects; callers read
 * `error` instead.
 */
import { ref } from 'vue';

/**
 * @param {Function} fn operation to run on every reload
 * @returns {{
 *   data: import('vue').Ref<unknown>,
 *   error: import('vue').Ref<unknown>,
 *   loading: import('vue').Ref<boolean>,
 *   reload: () => Promise<unknown>,
 * }} the reactive state and the runner
 */
export function useAsync(fn) {
  const data = ref(null);
  const error = ref(null);
  const loading = ref(false);
  let latest = 0;

  /**
   * Runs the operation, keeping only the result of the latest call.
   *
   * @returns {Promise<unknown>} the result, or undefined on failure
   */
  async function reload() {
    latest += 1;
    const current = latest;
    loading.value = true;
    error.value = null;
    try {
      const result = await fn();
      if (current === latest) {
        data.value = result;
      }
      return result;
    } catch (cause) {
      if (current === latest) {
        error.value = cause;
      }
      return undefined;
    } finally {
      if (current === latest) {
        loading.value = false;
      }
    }
  }

  return { data, error, loading, reload };
}
