import { useAppStore } from '../stores/app.js';
import { useReferenceStore } from '../stores/reference.js';

/**
 * Refreshes application state after an operation replaces the stored data.
 *
 * @returns {() => Promise<void>} the refresh operation
 */
export function useAppRefresh() {
  const app = useAppStore();
  const reference = useReferenceStore();

  return async function refreshApp() {
    await app.reloadSettings();
    app.applyAppearance();
    await reference.refresh();
  };
}
