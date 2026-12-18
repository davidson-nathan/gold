<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import api from '../../api/index.js';
import { useAppStore } from '../../stores/app.js';
import { useReferenceStore } from '../../stores/reference.js';
import { useAsync } from '../../composables/useAsync.js';
import { useToast } from '../../composables/useToast.js';
import Badge from '../ui/Badge.vue';
import Button from '../ui/Button.vue';
import ConfirmDialog from '../ui/ConfirmDialog.vue';
import Icon from '../ui/Icon.vue';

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
const busy = computed(() => loading.value || action.value !== '');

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
 * Removes every sample batch in the active book after confirmation.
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
    v-if="batches.length > 0"
    class="sample-panel"
    data-sample-panel
    :data-loading="busy ? 'true' : undefined"
  >
    <header class="batch-header">
      <div class="batch-heading">
        <h3>Loaded sample data</h3>
        <p class="muted">
          Sample batches inside this book. Removing one deletes only the records
          it created.
        </p>
      </div>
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

.batch-heading {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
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
</style>
