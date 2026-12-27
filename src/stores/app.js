/**
 * Application store: server information, user settings and appearance.
 *
 * Settings arrive from the API once at startup; `applyAppearance()` mirrors
 * the theme and accent onto the document element and tells the main process
 * through the preload bridge, so the window never needs settings at creation
 * time.
 */
import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { loadServerInfo } from '../api/client.js';
import api from '../api/index.js';

const DEFAULT_LOCALE = 'en-US';
const DEFAULT_THEME = 'system';
const DEFAULT_ACCENT = 'gold';
const DEFAULT_FX_RATES = Object.freeze({ USD: 1, BRL: 5.4, JPY: 150 });

export const useAppStore = defineStore('app', () => {
  const ready = ref(false);
  const serverInfo = ref(null);
  const settings = ref(null);
  const error = ref(null);
  const lockState = ref(null);

  const locale = computed(() => settings.value?.locale ?? DEFAULT_LOCALE);
  const theme = computed(() => settings.value?.theme ?? DEFAULT_THEME);
  const accent = computed(() => settings.value?.accent ?? DEFAULT_ACCENT);
  const baseCurrency = computed(() => settings.value?.currency ?? 'USD');
  const fxRates = computed(() => settings.value?.fxRates ?? DEFAULT_FX_RATES);
  const onboarded = computed(() => Boolean(settings.value?.onboarded));

  /**
   * Mirrors the current theme and accent onto `<html>` and forwards the theme
   * source to the main process when the bridge is available.
   *
   * @returns {void}
   */
  function applyAppearance() {
    const root = globalThis.document?.documentElement;
    if (root) {
      root.dataset.theme = theme.value;
      root.dataset.accent = accent.value;
    }

    const bridge = globalThis.window?.gold;
    if (bridge && typeof bridge.setThemeSource === 'function') {
      bridge.setThemeSource(theme.value);
    }
  }

  /**
   * Loads the settings from the API and stores them.
   *
   * @returns {Promise<object>} the fresh settings
   */
  async function reloadSettings() {
    const fresh = await api.settings.get();
    settings.value = fresh;
    return fresh;
  }

  /**
   * Resolves the server information, loads the settings and applies the
   * appearance. A failure leaves `ready` false and exposes the error instead
   * of rejecting, so the shell can render a retry state.
   *
   * @returns {Promise<boolean>} whether the store became ready
   */
  async function init() {
    ready.value = false;
    error.value = null;
    try {
      serverInfo.value = await loadServerInfo();
      await reloadSettings();
      applyAppearance();
      ready.value = true;
    } catch (cause) {
      error.value = cause;
    }
    return ready.value;
  }

  /**
   * Sends a partial settings body and replaces the local settings with the
   * server response.
   *
   * @param {object} partial changed settings fields
   * @returns {Promise<object>} the updated settings
   */
  async function updateSettings(partial) {
    const updated = await api.settings.update(partial);
    settings.value = updated;
    applyAppearance();
    return updated;
  }

  /**
   * Finishes onboarding for the chosen base currency.
   *
   * @param {string} currency USD or BRL
   * @returns {Promise<object>} the updated settings
   */
  function completeOnboarding(currency) {
    return updateSettings({ currency, onboarded: true });
  }

  return {
    ready,
    serverInfo,
    settings,
    error,
    lockState,
    locale,
    theme,
    accent,
    baseCurrency,
    fxRates,
    onboarded,
    init,
    reloadSettings,
    updateSettings,
    completeOnboarding,
    applyAppearance,
  };
});
