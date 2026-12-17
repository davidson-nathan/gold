/**
 * Theme state and the system, light, dark cycle.
 *
 * The chosen theme lives in the app store's settings; applying it goes
 * through `applyAppearance()`, which updates the document element and the
 * main process theme source.
 */
import { computed } from 'vue';
import { useAppStore } from '../stores/app.js';

/** Cycle order; `system` follows the operating system preference. */
export const THEMES = Object.freeze(['system', 'light', 'dark']);

export function useTheme() {
  const store = useAppStore();
  const theme = computed(() => store.theme);

  /**
   * Advances to the next theme in the cycle and applies it.
   *
   * @returns {string} the newly selected theme
   */
  function cycle() {
    const index = THEMES.indexOf(theme.value);
    const next = THEMES[(index + 1) % THEMES.length];
    if (store.settings) {
      store.settings.theme = next;
    }
    store.applyAppearance();
    return next;
  }

  return { theme, cycle };
}
