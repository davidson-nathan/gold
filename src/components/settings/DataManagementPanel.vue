<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import api from '../../api/index.js';
import { today } from '../../lib/date.js';
import { useAppStore } from '../../stores/app.js';
import { useReferenceStore } from '../../stores/reference.js';
import { useAsync } from '../../composables/useAsync.js';
import { useToast } from '../../composables/useToast.js';
import Button from '../ui/Button.vue';
import Card from '../ui/Card.vue';
import ConfirmDialog from '../ui/ConfirmDialog.vue';
import Icon from '../ui/Icon.vue';

/** Human labels of the collections counted in an import summary. */
const COLLECTION_LABELS = Object.freeze({
  accounts: 'Accounts',
  categories: 'Categories',
  transactions: 'Transactions',
  recurring: 'Recurring rules',
  budgets: 'Budgets',
  goals: 'Goals',
  contributions: 'Contributions',
  holdings: 'Holdings',
  activities: 'Activities',
  sampleBatches: 'Sample batches',
});

const app = useAppStore();
const reference = useReferenceStore();
const { toast, confirm } = useToast();

const {
  data: infoData,
  error: infoError,
  loading: infoLoading,
  reload: reloadInfo,
} = useAsync(() => api.data.info());

const action = ref('');
const importPayload = ref(null);
const importRows = ref([]);
const importOpen = ref(false);

const dataDir = computed(() => infoData.value?.dataDir ?? '');
const backupCount = computed(() => infoData.value?.backups?.length ?? 0);
const busy = computed(() => infoLoading.value || action.value !== '');

const importTotal = computed(() =>
  importRows.value.reduce((sum, row) => sum + row.count, 0),
);

watch(infoError, (cause) => {
  if (cause) {
    toast.error(cause.message);
  }
});

onMounted(() => {
  reloadInfo();
});

/**
 * @returns {object|null} the preload bridge when it is available
 */
function bridge() {
  return globalThis.window?.gold ?? null;
}

/**
 * Reloads the settings, the appearance and the reference data after an
 * operation that replaced the store, then refreshes the data information.
 *
 * @returns {Promise<void>}
 */
async function reloadAppState() {
  try {
    await app.reloadSettings();
    app.applyAppearance();
    await reference.refresh();
  } catch (cause) {
    toast.error(cause.message);
  }
  await reloadInfo();
}

/**
 * @returns {void}
 */
function showInFolder() {
  const target = bridge();
  if (!target || typeof target.showInFolder !== 'function' || !dataDir.value) {
    toast.error('The data folder cannot be opened.');
    return;
  }
  Promise.resolve(target.showInFolder(dataDir.value)).catch((cause) => {
    toast.error(cause.message);
  });
}

/**
 * Exports the store as JSON and hands it to the save dialog.
 *
 * @returns {Promise<void>}
 */
async function exportToFile() {
  const target = bridge();
  if (!target || typeof target.saveFile !== 'function') {
    toast.error('Saving files is not available.');
    return;
  }

  action.value = 'export';
  try {
    const payload = await api.data.export();
    const result = await target.saveFile({
      defaultName: `gold-export-${today()}.json`,
      content: JSON.stringify(payload, null, 2),
    });
    if (result && !result.canceled) {
      toast.success('Data exported.');
    }
  } catch (cause) {
    toast.error(cause.message);
  } finally {
    action.value = '';
  }
}

/**
 * @param {object} payload parsed export file
 * @returns {Array<{ key: string, label: string, count: number }>} record counts
 */
function summarize(payload) {
  const data = payload?.data ?? {};
  const rows = [];
  for (const [key, label] of Object.entries(COLLECTION_LABELS)) {
    if (Array.isArray(data[key])) {
      rows.push({ key, label, count: data[key].length });
    }
  }
  if (data.prices && typeof data.prices === 'object') {
    rows.push({
      key: 'prices',
      label: 'Price entries',
      count: Object.keys(data.prices).length,
    });
  }
  return rows;
}

/**
 * Opens a Gold export file and shows its validation summary before the
 * import is confirmed.
 *
 * @returns {Promise<void>}
 */
async function chooseImport() {
  const target = bridge();
  if (!target || typeof target.openFile !== 'function') {
    toast.error('Opening files is not available.');
    return;
  }

  try {
    const result = await target.openFile({
      filters: [{ name: 'Gold export', extensions: ['json'] }],
    });
    if (!result || result.canceled) {
      return;
    }

    let payload;
    try {
      payload = JSON.parse(result.content);
    } catch {
      toast.error('The selected file is not valid JSON.');
      return;
    }
    if (
      !payload ||
      typeof payload !== 'object' ||
      !payload.data ||
      typeof payload.data !== 'object'
    ) {
      toast.error('The selected file is not a Gold export.');
      return;
    }

    importPayload.value = payload;
    importRows.value = summarize(payload);
    importOpen.value = true;
  } catch (cause) {
    toast.error(cause.message);
  }
}

/**
 * Sends the chosen export to the API and reloads the app state.
 *
 * @returns {Promise<void>}
 */
async function confirmImport() {
  if (!importPayload.value) {
    return;
  }

  action.value = 'import';
  try {
    const result = await api.data.import(importPayload.value);
    importOpen.value = false;
    importPayload.value = null;
    toast.success(
      `Data imported: ${result?.counts?.transactions ?? 0} transactions.`,
    );
    await reloadAppState();
  } catch (cause) {
    toast.error(cause.message);
  } finally {
    action.value = '';
  }
}

/**
 * Replaces the store with the demo dataset after confirmation.
 *
 * @returns {Promise<void>}
 */
async function loadDemo() {
  const accepted = await confirm({
    title: 'Load demo data?',
    message:
      'The current data is replaced by the demo dataset. A backup is written first and the settings are kept.',
    confirmLabel: 'Load demo',
  });
  if (!accepted) {
    return;
  }

  action.value = 'demo';
  try {
    await api.data.demo();
    toast.success('Demo data loaded.');
    await reloadAppState();
  } catch (cause) {
    toast.error(cause.message);
  } finally {
    action.value = '';
  }
}

/**
 * Clears every record after confirmation; the settings are kept.
 *
 * @returns {Promise<void>}
 */
async function resetAll() {
  const accepted = await confirm({
    title: 'Reset all data?',
    message:
      'Every account, transaction and plan is removed. A backup is written first and the settings are kept.',
    confirmLabel: 'Reset',
    danger: true,
  });
  if (!accepted) {
    return;
  }

  action.value = 'reset';
  try {
    await api.data.reset();
    toast.success('Data reset.');
    await reloadAppState();
  } catch (cause) {
    toast.error(cause.message);
  } finally {
    action.value = '';
  }
}
</script>

<template>
  <section
    class="settings-section"
    data-settings-section="data"
    :data-loading="busy ? 'true' : undefined"
  >
    <Card
      title="Data"
      subtitle="Local storage, backups and file based transfer"
    >
      <div class="section-form">
        <div class="offline-note" data-offline-note>
          <Icon name="shield-check" :size="16" />
          <p>
            Gold is strictly local. It never accesses the internet, so prices
            and exchange rates are entered manually.
          </p>
        </div>

        <div class="data-location">
          <div class="field-block">
            <span class="field-label">Data directory</span>
            <code class="data-path" data-hscroll>{{
              dataDir || 'Unavailable'
            }}</code>
          </div>
          <div class="location-actions">
            <Button
              variant="secondary"
              data-action="show-folder"
              :disabled="!dataDir"
              @click="showInFolder"
            >
              <Icon name="folder" :size="16" />
              Show in folder
            </Button>
            <span class="backup-count">
              <Icon name="database" :size="16" />
              {{ backupCount }} backup{{ backupCount === 1 ? '' : 's' }}
            </span>
          </div>
        </div>

        <div class="data-actions">
          <Button
            variant="secondary"
            data-action="export"
            :disabled="busy"
            @click="exportToFile"
          >
            <Icon name="download" :size="16" />
            Export to file
          </Button>
          <Button
            variant="secondary"
            data-action="import"
            :disabled="busy"
            @click="chooseImport"
          >
            <Icon name="upload" :size="16" />
            Import
          </Button>
          <Button
            variant="secondary"
            data-action="demo"
            :disabled="busy"
            @click="loadDemo"
          >
            <Icon name="sparkles" :size="16" />
            Load demo data
          </Button>
          <Button
            variant="danger"
            data-action="reset"
            :disabled="busy"
            @click="resetAll"
          >
            <Icon name="trash-2" :size="16" />
            Reset
          </Button>
        </div>

        <!-- Insertion point: additional data panels mount here. -->
      </div>
    </Card>

    <ConfirmDialog
      :open="importOpen"
      title="Import data?"
      message="Importing replaces all current data. A backup is written first."
      confirm-label="Import"
      @confirm="confirmImport"
      @cancel="importOpen = false"
    >
      <ul class="import-summary">
        <li v-for="row in importRows" :key="row.key">
          <span>{{ row.label }}</span>
          <span class="numeric">{{ row.count }}</span>
        </li>
      </ul>
      <p class="import-total">
        {{ importTotal }} records in the selected file.
      </p>
    </ConfirmDialog>
  </section>
</template>

<style scoped>
.section-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.offline-note {
  display: flex;
  gap: var(--space-2);
  align-items: flex-start;
  padding: var(--space-3);
  color: var(--text-muted);
  background: var(--surface-2);
  border-radius: var(--radius-s);
}

.offline-note p {
  margin: 0;
}

.data-location {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.field-block {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.field-label {
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
}

.data-path {
  display: block;
  padding: var(--space-2) var(--space-3);
  overflow-x: auto;
  color: var(--text-muted);
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-s);
  white-space: nowrap;
}

.location-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
}

.backup-count {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  color: var(--text-muted);
  font-size: 12px;
}

.data-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.import-summary {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: var(--space-3);
  margin: var(--space-3) 0 0;
  list-style: none;
  background: var(--surface-2);
  border-radius: var(--radius-s);
}

.import-summary li {
  display: flex;
  justify-content: space-between;
  gap: var(--space-3);
}

.import-total {
  margin-top: var(--space-2);
  color: var(--text-muted);
  font-size: 12px;
}
</style>
