<script setup>
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAppStore } from '../stores/app.js';
import AppearanceSettings from '../components/settings/AppearanceSettings.vue';
import CategoriesPanel from '../components/settings/CategoriesPanel.vue';
import CurrencyRatesSettings from '../components/settings/CurrencyRatesSettings.vue';
import DataManagementPanel from '../components/settings/DataManagementPanel.vue';
import DemoAccountPanel from '../components/settings/DemoAccountPanel.vue';
import GeneralSettings from '../components/settings/GeneralSettings.vue';
import IndexDataSettings from '../components/settings/IndexDataSettings.vue';
import Icon from '../components/ui/Icon.vue';
import ResourceNotice from '../components/ui/ResourceNotice.vue';
import SampleDataPanel from '../components/settings/SampleDataPanel.vue';
import AppLockSettings from '../components/settings/AppLockSettings.vue';
import RecoveryPanel from '../components/settings/RecoveryPanel.vue';

/**
 * One entry of the section menu.
 *
 * @typedef {Object} SettingsSection
 * @property {string} id query value that selects the section
 * @property {string} label menu text and accessible name
 * @property {string} icon icon name understood by the Icon component
 */

/** Sections in menu order; the id is also the `section` query value. */
const SECTIONS = Object.freeze([
  { id: 'general', label: 'General', icon: 'sliders-horizontal' },
  { id: 'appearance', label: 'Appearance', icon: 'sun' },
  { id: 'currency', label: 'Currency and rates', icon: 'circle-dollar-sign' },
  { id: 'index-data', label: 'Index data', icon: 'database' },
  { id: 'categories', label: 'Categories', icon: 'tag' },
  { id: 'data', label: 'Data', icon: 'database' },
]);

const DEFAULT_SECTION = 'general';

const route = useRoute();
const router = useRouter();
const app = useAppStore();

/**
 * Selected section: the route query when it names a known section, otherwise
 * General. Keeping it in the query means a link such as
 * `#/settings?section=data` opens that section directly.
 */
const section = computed(() => {
  const value = route.query.section;
  const text = Array.isArray(value) ? value[0] : value;
  return SECTIONS.some((entry) => entry.id === text) ? text : DEFAULT_SECTION;
});

/** Settings are loaded once by the app store; nothing renders before them. */
const loading = ref(false);
const settingsError = ref(null);
async function retrySettings() {
  if (loading.value) return;
  loading.value = true;
  settingsError.value = null;
  try {
    await app.reloadSettings();
  } catch (error) {
    settingsError.value = error;
  } finally {
    loading.value = false;
  }
}

/**
 * Writes one section into the route query.
 *
 * @param {string} id section id
 * @returns {void}
 */
function setSection(id) {
  if (id === section.value) {
    return;
  }
  router.replace({ path: route.path, query: { ...route.query, section: id } });
}
</script>

<template>
  <section
    class="settings-view"
    data-view="settings"
    :data-loading="loading || !app.settings ? 'true' : undefined"
  >
    <header class="view-header">
      <h2>Settings</h2>
      <p class="muted">
        Preferences for this device and for the data stored on it.
      </p>
    </header>

    <ResourceNotice
      v-if="!app.settings || settingsError"
      subject="settings"
      :loading="loading"
      :error="
        settingsError || (!app.settings && !loading ? 'unavailable' : null)
      "
      :has-data="!!app.settings"
      @retry="retrySettings"
    />
    <div v-if="app.settings" class="settings-layout">
      <nav class="settings-menu" aria-label="Settings sections">
        <button
          v-for="entry in SECTIONS"
          :id="`settings-nav-${entry.id}`"
          :key="entry.id"
          type="button"
          class="settings-link"
          :class="{ 'is-active': entry.id === section }"
          :aria-current="entry.id === section ? 'page' : undefined"
          :aria-controls="`settings-${entry.id}`"
          @click="setSection(entry.id)"
        >
          <Icon :name="entry.icon" :size="16" />
          <span>{{ entry.label }}</span>
        </button>
      </nav>

      <div class="settings-content">
        <div
          v-show="section === 'general'"
          id="settings-general"
          role="region"
          aria-labelledby="settings-nav-general"
          class="settings-pane"
        >
          <GeneralSettings />
          <AppLockSettings v-if="app.lockState" />
        </div>
        <div
          v-show="section === 'appearance'"
          id="settings-appearance"
          role="region"
          aria-labelledby="settings-nav-appearance"
          class="settings-pane"
        >
          <AppearanceSettings />
        </div>
        <div
          v-show="section === 'currency'"
          id="settings-currency"
          role="region"
          aria-labelledby="settings-nav-currency"
          class="settings-pane"
        >
          <CurrencyRatesSettings />
        </div>
        <div
          v-show="section === 'index-data'"
          id="settings-index-data"
          role="region"
          aria-labelledby="settings-nav-index-data"
          class="settings-pane"
        >
          <IndexDataSettings />
        </div>
        <div
          v-show="section === 'categories'"
          id="settings-categories"
          role="region"
          aria-labelledby="settings-nav-categories"
          class="settings-pane"
        >
          <CategoriesPanel />
        </div>
        <div
          v-show="section === 'data'"
          id="settings-data"
          role="region"
          aria-labelledby="settings-nav-data"
          class="settings-pane"
        >
          <DemoAccountPanel />
          <DataManagementPanel />
          <RecoveryPanel />
          <SampleDataPanel />
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.settings-view {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  width: 100%;
  max-width: var(--layout-content-max);
  padding: var(--layout-gutter);
  margin: 0 auto;
}

.view-header {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.settings-layout {
  display: grid;
  grid-template-columns: 220px minmax(0, 1fr);
  gap: var(--space-4);
  align-items: start;
}

.settings-menu {
  position: sticky;
  top: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: var(--space-2);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}

.settings-link {
  display: flex;
  gap: var(--space-3);
  align-items: center;
  padding: var(--space-2) var(--space-3);
  color: var(--text-muted);
  text-align: left;
  border-radius: var(--radius-s);
  transition:
    color var(--transition-fast),
    background-color var(--transition-fast);
}

.settings-link:hover {
  color: var(--text);
  background: var(--surface-2);
}

.settings-link.is-active {
  color: var(--text);
  font-weight: 600;
  background: var(--accent-soft);
}

.settings-link:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.settings-content {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  min-width: 0;
}

.settings-pane {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  min-width: 0;
}

@media (max-width: 964px) {
  .settings-layout {
    grid-template-columns: minmax(0, 1fr);
  }

  .settings-menu {
    position: static;
    flex-direction: row;
    flex-wrap: wrap;
  }
}
</style>
