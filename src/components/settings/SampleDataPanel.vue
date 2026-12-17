<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import api from '../../api/index.js';
import { useAppStore } from '../../stores/app.js';
import { useReferenceStore } from '../../stores/reference.js';
import { useAsync } from '../../composables/useAsync.js';
import { useToast } from '../../composables/useToast.js';
import Badge from '../ui/Badge.vue';
import Button from '../ui/Button.vue';
import Card from '../ui/Card.vue';
import ConfirmDialog from '../ui/ConfirmDialog.vue';
import Icon from '../ui/Icon.vue';

/** Count chips shown on every dataset card, in display order. */
const CARD_COUNTS = Object.freeze([
  { key: 'accounts', label: 'Accounts' },
  { key: 'transactions', label: 'Transactions' },
  { key: 'recurring', label: 'Recurring rules' },
  { key: 'budgets', label: 'Budgets' },
  { key: 'goals', label: 'Goals' },
  { key: 'holdings', label: 'Holdings' },
]);

/** Human labels of the collections a batch can own. */
const COUNT_LABELS = Object.freeze({
  accounts: 'accounts',
  categories: 'categories',
  transactions: 'transactions',
  recurring: 'recurring rules',
  budgets: 'budgets',
  goals: 'goals',
  contributions: 'contributions',
  holdings: 'holdings',
  activities: 'activities',
  prices: 'prices',
});

const app = useAppStore();
const reference = useReferenceStore();
const { toast } = useToast();

const { data, error, loading, reload } = useAsync(() => api.samples.list());

/** Identifier of the running action, empty while the panel is idle. */
const action = ref('');

/**
 * Open confirmation request, or null. It holds the dialog text and the
 * resolver of the promise the action awaits.
 *
 * @type {import('vue').Ref<null|{
 *   title: string,
 *   message: string,
 *   confirmLabel: string,
 *   danger: boolean,
 *   resolve: (accepted: boolean) => void,
 * }>}
 */
const pending = ref(null);

const datasets = computed(() => data.value?.datasets ?? []);
const batches = computed(() => data.value?.batches ?? []);
const hasData = computed(() => Boolean(data.value?.hasData));
const currency = computed(() => data.value?.currency ?? app.baseCurrency);
const busy = computed(() => loading.value || action.value !== '');

/** Sample ids that already have a loaded batch. */
const loadedIds = computed(
  () => new Set(batches.value.map((batch) => batch.sampleId)),
);

/** Whether at least one dataset can still be added. */
const hasAvailable = computed(() =>
  datasets.value.some((dataset) => !loadedIds.value.has(dataset.id)),
);

/**
 * Whether a dataset already has a loaded batch.
 *
 * @param {object} dataset dataset descriptor
 * @returns {boolean} true once a batch exists for it
 */
function isLoaded(dataset) {
  return loadedIds.value.has(dataset.id);
}

/**
 * @param {string} sampleId dataset id
 * @returns {string} the dataset name, or the raw id when it is unknown
 */
function datasetName(sampleId) {
  const dataset = datasets.value.find((entry) => entry.id === sampleId);
  return dataset?.name ?? sampleId;
}

/**
 * @param {string} mode replace or append
 * @returns {string} the capitalized mode
 */
function modeLabel(mode) {
  return mode === 'replace' ? 'Replace' : 'Append';
}

/**
 * @param {string} value ISO instant of a batch
 * @returns {string} the instant in the user's locale, or the raw value
 */
function formatLoadedAt(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return String(value);
  }
  return new Intl.DateTimeFormat(app.locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

/**
 * @param {object} dataset dataset descriptor
 * @returns {Array<{ key: string, label: string, count: number }>} chip rows
 */
function cardCounts(dataset) {
  return CARD_COUNTS.map((entry) => ({
    key: entry.key,
    label: entry.label,
    count: dataset.counts?.[entry.key] ?? 0,
  }));
}

/**
 * Renders a counts object as "3 accounts, 20 transactions" and drops the
 * collections that stayed empty.
 *
 * @param {Record<string, number>} [counts] counts keyed by collection
 * @returns {string} readable summary
 */
function summarizeCounts(counts) {
  const parts = [];
  for (const [key, label] of Object.entries(COUNT_LABELS)) {
    const count = counts?.[key] ?? 0;
    if (count > 0) {
      parts.push(`${count} ${label}`);
    }
  }
  return parts.length > 0 ? parts.join(', ') : 'no records';
}

/**
 * Opens one confirmation dialog and resolves with the user's choice.
 *
 * @param {object} options dialog content
 * @param {string} options.title dialog heading
 * @param {string} options.message explanatory text
 * @param {string} options.confirmLabel confirm button text
 * @param {boolean} [options.danger] styles the confirm button as destructive
 * @returns {Promise<boolean>} true on confirm, false on cancel
 */
function ask(options) {
  return new Promise((resolve) => {
    pending.value = { ...options, danger: options.danger ?? false, resolve };
  });
}

/** Resolves the open confirmation as accepted. @returns {void} */
function acceptPending() {
  const request = pending.value;
  pending.value = null;
  request?.resolve(true);
}

/** Resolves the open confirmation as cancelled. @returns {void} */
function cancelPending() {
  const request = pending.value;
  pending.value = null;
  request?.resolve(false);
}

/**
 * Runs one sample action, then reloads the settings, the appearance, the
 * reference data and the panel itself. A failure surfaces as a toast.
 *
 * @param {string} kind identifier of the running action
 * @param {() => Promise<unknown>} task API call
 * @param {(result: unknown) => string} describe toast text for the result
 * @returns {Promise<void>}
 */
async function perform(kind, task, describe) {
  if (action.value !== '') {
    return;
  }
  action.value = kind;
  try {
    const result = await task();
    try {
      await app.reloadSettings();
      app.applyAppearance();
      await reference.refresh();
    } catch (cause) {
      toast.error(cause.message);
    }
    toast.success(describe(result));
  } catch (cause) {
    toast.error(cause.message);
  } finally {
    await reload();
    action.value = '';
  }
}

/**
 * Loads one dataset in replace mode, confirming first whenever the store
 * already holds data.
 *
 * @param {object} dataset dataset descriptor
 * @returns {Promise<void>}
 */
async function loadDataset(dataset) {
  if (hasData.value) {
    const accepted = await ask({
      title: `Load ${dataset.name}?`,
      message:
        'The current data is replaced by this sample dataset. A pre-import backup is written first.',
      confirmLabel: 'Load dataset',
    });
    if (!accepted) {
      return;
    }
  }

  await perform(
    `load:${dataset.id}`,
    () => api.samples.load(dataset.id, 'replace'),
    (result) => `Loaded ${dataset.name}: ${summarizeCounts(result?.counts)}.`,
  );
}

/**
 * Adds one dataset next to the current data.
 *
 * @param {object} dataset dataset descriptor
 * @returns {Promise<void>}
 */
async function appendDataset(dataset) {
  await perform(
    `append:${dataset.id}`,
    () => api.samples.load(dataset.id, 'append'),
    (result) => `Added ${dataset.name}: ${summarizeCounts(result?.counts)}.`,
  );
}

/**
 * Adds every dataset that has no batch yet.
 *
 * @returns {Promise<void>}
 */
async function addAll() {
  await perform(
    'add-all',
    () => api.samples.addAll('append'),
    (result) => {
      const added = result?.batches?.length ?? 0;
      const skipped = result?.skipped?.length ?? 0;
      const suffix = skipped > 0 ? `, ${skipped} already loaded` : '';
      return `Added ${added} dataset${added === 1 ? '' : 's'}${suffix}.`;
    },
  );
}

/**
 * Removes the records of one batch after confirmation.
 *
 * @param {object} batch loaded batch
 * @returns {Promise<void>}
 */
async function removeBatch(batch) {
  const name = datasetName(batch.sampleId);
  const accepted = await ask({
    title: `Remove ${name} sample data?`,
    message:
      'The records created by this sample batch are removed. Data added outside the batch is kept.',
    confirmLabel: 'Remove',
    danger: true,
  });
  if (!accepted) {
    return;
  }

  await perform(
    `remove:${batch.id}`,
    () => api.samples.removeBatch(batch.id),
    (result) => `Removed ${summarizeCounts(result?.removed)}.`,
  );
}

/**
 * Removes every sample batch after confirmation.
 *
 * @returns {Promise<void>}
 */
async function removeAll() {
  const accepted = await ask({
    title: 'Remove all sample data?',
    message:
      'Every record created by a sample batch is removed. Data added outside the batches is kept.',
    confirmLabel: 'Remove all',
    danger: true,
  });
  if (!accepted) {
    return;
  }

  await perform(
    'remove-all',
    () => api.samples.removeAll(),
    (result) => {
      const removed = result?.removed;
      const count = removed?.batches ?? 0;
      return `Removed ${count} sample batch${count === 1 ? '' : 'es'}.`;
    },
  );
}

watch(error, (cause) => {
  if (cause) {
    toast.error(cause.message);
  }
});

onMounted(() => {
  reload();
});
</script>

<template>
  <section
    class="sample-panel"
    data-sample-panel
    :data-loading="busy ? 'true' : undefined"
  >
    <header class="panel-header">
      <h3>Sample datasets</h3>
      <p class="muted">
        These deterministic datasets are generated relative to today. Each one
        loads as a tracked batch, so it can be removed later without touching
        other data.
      </p>
    </header>

    <div class="panel-toolbar">
      <Button
        variant="secondary"
        data-sample-action="add-all"
        :disabled="busy || !hasAvailable"
        @click="addAll"
      >
        <Icon name="package" :size="16" />
        Add all datasets
      </Button>
      <span class="muted toolbar-note">
        <Icon name="database" :size="16" />
        Base currency: {{ currency }}
      </span>
    </div>

    <div class="dataset-grid">
      <Card
        v-for="dataset in datasets"
        :key="dataset.id"
        :data-sample-card="dataset.id"
      >
        <div class="dataset">
          <header class="dataset-header">
            <h4>{{ dataset.name }}</h4>
            <Badge tone="neutral">{{ dataset.currency }}</Badge>
          </header>
          <p class="dataset-description">{{ dataset.description }}</p>

          <p class="dataset-meta muted">
            Base currency: <strong>{{ dataset.currency }}</strong>
          </p>

          <div class="chip-row">
            <Badge
              v-for="entry in cardCounts(dataset)"
              :key="entry.key"
              tone="neutral"
            >
              {{ entry.label }}
              <span class="numeric">{{ entry.count }}</span>
            </Badge>
          </div>

          <p class="dataset-currencies">
            <span class="muted">Currencies:</span>
            <Badge v-for="code in dataset.currencies" :key="code" tone="info">
              {{ code }}
            </Badge>
          </p>

          <div class="dataset-actions">
            <Button
              data-sample-action="load"
              :disabled="busy || isLoaded(dataset)"
              @click="loadDataset(dataset)"
            >
              <Icon name="download" :size="16" />
              Load
            </Button>
            <Button
              variant="secondary"
              data-sample-action="append"
              :disabled="busy || isLoaded(dataset)"
              @click="appendDataset(dataset)"
            >
              <Icon :name="isLoaded(dataset) ? 'check' : 'plus'" :size="16" />
              {{ isLoaded(dataset) ? 'Loaded' : 'Add to current data' }}
            </Button>
          </div>
        </div>
      </Card>
    </div>

    <section v-if="batches.length > 0" class="batch-section">
      <header class="batch-header">
        <h4>Loaded sample data</h4>
        <Button
          variant="danger"
          size="sm"
          data-sample-action="remove-all"
          :disabled="busy"
          @click="removeAll"
        >
          <Icon name="trash-2" :size="16" />
          Remove all sample data
        </Button>
      </header>

      <ul class="batch-list">
        <li
          v-for="batch in batches"
          :key="batch.id"
          class="batch-row"
          :data-sample-batch="batch.sampleId"
        >
          <div class="batch-main">
            <div class="batch-title">
              <strong>{{ datasetName(batch.sampleId) }}</strong>
              <Badge :tone="batch.mode === 'replace' ? 'warning' : 'neutral'">
                {{ modeLabel(batch.mode) }}
              </Badge>
              <span class="muted batch-time">
                <Icon name="clock" :size="16" />
                {{ formatLoadedAt(batch.loadedAt) }}
              </span>
            </div>
            <p class="batch-counts muted">
              {{ summarizeCounts(batch.records) }}
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            data-sample-action="remove"
            :disabled="busy"
            :aria-label="`Remove ${datasetName(batch.sampleId)} sample data`"
            @click="removeBatch(batch)"
          >
            <Icon name="trash-2" :size="16" />
            Remove
          </Button>
        </li>
      </ul>
    </section>

    <ConfirmDialog
      data-dialog="confirm"
      :open="pending !== null"
      :title="pending?.title ?? ''"
      :message="pending?.message ?? ''"
      :confirm-label="pending?.confirmLabel ?? 'Confirm'"
      :danger="pending?.danger ?? false"
      @confirm="acceptPending"
      @cancel="cancelPending"
    />
  </section>
</template>

<style scoped>
.sample-panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.panel-header {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.panel-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
  justify-content: space-between;
}

.toolbar-note {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  font-size: 12px;
}

.dataset-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-4);
}

.dataset-grid > * {
  min-width: 0;
}

.dataset {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.dataset-header {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;
}

.dataset-description {
  color: var(--text-muted);
}

.dataset-meta {
  font-size: 12px;
}

.dataset-currencies {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
  align-items: center;
  font-size: 12px;
}

.chip-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
}

.dataset-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin-top: auto;
}

.batch-section {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding-top: var(--space-2);
  border-top: 1px solid var(--border);
}

.batch-header {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;
}

.batch-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: 0;
  margin: 0;
  list-style: none;
}

.batch-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;
  padding: var(--space-3);
  background: var(--surface-2);
  border-radius: var(--radius-s);
}

.batch-main {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}

.batch-title {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.batch-time {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  font-size: 12px;
}

.batch-counts {
  font-size: 12px;
  overflow-wrap: anywhere;
}

@media (max-width: 620px) {
  .dataset-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
