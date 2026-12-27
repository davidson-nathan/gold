<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  onBeforeRouteLeave,
  onBeforeRouteUpdate,
  useRoute,
  useRouter,
} from 'vue-router';
import api from '../api/index.js';
import { registerEntryDraftGuard, requestBook } from '../api/book-scope.js';
import { useAppStore } from '../stores/app.js';
import { useReferenceStore } from '../stores/reference.js';
import { useToast } from '../composables/useToast.js';
import { useDeletionUndo } from '../composables/useDeletionUndo.js';
import { addMonths, monthOf, monthRange, today } from '../lib/date.js';
import Button from '../components/ui/Button.vue';
import Card from '../components/ui/Card.vue';
import EmptyState from '../components/ui/EmptyState.vue';
import ResourceNotice from '../components/ui/ResourceNotice.vue';
import Icon from '../components/ui/Icon.vue';
import SelectInput from '../components/ui/SelectInput.vue';
import EntryWorkspace from '../components/transactions/EntryWorkspace.vue';
import { useBooksStore } from '../stores/books.js';
import TransactionDrawer from '../components/transactions/TransactionDrawer.vue';
import TransactionFilters from '../components/transactions/TransactionFilters.vue';
import TransactionTable from '../components/transactions/TransactionTable.vue';

const WINDOWED_PAGE_SIZE = 200;
const PAGINATED_PAGE_SIZE = 50;
const PREFILL_KEYS = Object.freeze([
  'entry',
  'entryAccount',
  'account',
  'accountId',
  'toAccountId',
  'toAmount',
  'category',
  'amount',
  'prefillPayee',
  'prefillNote',
  'prefillStatus',
  'prefillTags',
  'prefillAllocations',
  'prefillDate',
  'installmentAgreement',
  'installmentItem',
  'installmentRevision',
  'installmentRefund',
]);
const LIST_FILTER_KEYS = Object.freeze([
  'ids',
  'accountId',
  'categoryId',
  'group',
  'kind',
  'status',
  'paymentMethod',
  'tag',
  'q',
  'min',
  'max',
  'from',
  'to',
]);

const SORT_ENTRIES = Object.freeze([
  { id: 'date,desc', label: 'Newest first' },
  { id: 'date,asc', label: 'Oldest first' },
  { id: 'amount,desc', label: 'Amount: high to low' },
  { id: 'amount,asc', label: 'Amount: low to high' },
]);

const route = useRoute();
const router = useRouter();
const app = useAppStore();
const reference = useReferenceStore();
const { toast, confirm } = useToast();
const showDeletionUndo = useDeletionUndo();

const books = useBooksStore();
const entryMode = ref('');
const entryDraft = ref(null);
const entryWorkspace = ref(null);
const selectionMode = ref(false);
const selected = ref([]);
const receipt = ref(null);
const items = ref([]);
const total = ref(0);
const loading = ref(true);
const listError = ref(null);
const loadedQuery = ref('');
const editing = ref(null);
const drawerLoading = ref(false);
let requestController;
let requestVersion = 0;
const paginated = computed(() => route.query.list === 'pages');
const pageSize = computed(() =>
  paginated.value ? PAGINATED_PAGE_SIZE : WINDOWED_PAGE_SIZE,
);

const busy = computed(
  () => loading.value || !reference.loaded || drawerLoading.value,
);

const drawerOpen = computed(
  () => route.name === 'transaction-new' || route.name === 'transaction-edit',
);

const editingId = computed(() =>
  route.name === 'transaction-edit' ? String(route.params.id ?? '') : '',
);

const sort = computed(() => {
  const value = queryText(route.query.sort);
  return SORT_ENTRIES.some((entry) => entry.id === value) ? value : 'date,desc';
});

const page = computed(() => {
  const value = Number(route.query.page);
  return Number.isSafeInteger(value) && value > 0 ? value : 1;
});

const pageCount = computed(() =>
  Math.max(1, Math.ceil(total.value / pageSize.value)),
);

const filters = computed(() => ({
  ids: queryText(route.query.ids),
  q: queryText(route.query.q),
  accountId: queryText(route.query.accountId),
  categoryId: queryText(route.query.categoryId),
  group: queryText(route.query.group),
  kind: queryText(route.query.kind),
  date: queryText(route.query.prefillDate),
  installmentAgreement: queryText(route.query.installmentAgreement),
  installmentItem: queryText(route.query.installmentItem),
  installmentRevision: queryText(route.query.installmentRevision),
  installmentRefund: queryText(route.query.installmentRefund),
  status: queryText(route.query.status),
  paymentMethod: queryText(route.query.paymentMethod),
  tag: queryText(route.query.tag),
  min: queryText(route.query.min),
  max: queryText(route.query.max),
  from: queryText(route.query.from),
  to: queryText(route.query.to),
  preset: queryText(route.query.preset) || 'all',
}));

const hasFilters = computed(
  () =>
    LIST_FILTER_KEYS.some((key) => filters.value[key] !== '') ||
    filters.value.preset !== 'all',
);

const prefill = computed(() => ({
  kind: queryText(route.query.kind),
  accountId: queryText(route.query.accountId) || queryText(route.query.account),
  toAccountId: queryText(route.query.toAccountId),
  categoryId: queryText(route.query.category),
  amount: queryText(route.query.amount),
  toAmount: queryText(route.query.toAmount),
  payee: queryText(route.query.prefillPayee),
  note: queryText(route.query.prefillNote),
  status: queryText(route.query.prefillStatus),
  tags: queryText(route.query.prefillTags),
  categoryAllocations: queryText(route.query.prefillAllocations),
}));

const rangeStart = computed(() =>
  total.value === 0 ? 0 : (page.value - 1) * pageSize.value + 1,
);
const rangeEnd = computed(() =>
  Math.min(page.value * pageSize.value, total.value),
);

/**
 * @param {unknown} value raw query value
 * @returns {string} the text, or an empty string
 */
function queryText(value) {
  if (Array.isArray(value)) {
    return queryText(value[0]);
  }
  return typeof value === 'string' ? value : '';
}

/**
 * Query keys of the current filters, without the drawer prefill values.
 *
 * @returns {Record<string, string>} filter query
 */
function filterQuery() {
  const query = {};
  for (const [key, value] of Object.entries(route.query)) {
    if (!PREFILL_KEYS.includes(key) && typeof value === 'string') {
      query[key] = value;
    }
  }
  return query;
}

/**
 * @param {string} preset date preset id
 * @returns {{ from: string, to: string }|null} inclusive range, null for all
 */
function presetRange(preset) {
  const current = today();
  const month = monthOf(current);
  if (preset === 'this-month') {
    const range = monthRange(month);
    return { from: range.start, to: range.end };
  }
  if (preset === 'last-month') {
    const range = monthRange(monthOf(addMonths(`${month}-01`, -1)));
    return { from: range.start, to: range.end };
  }
  if (preset === 'last-3-months') {
    return {
      from: monthRange(monthOf(addMonths(`${month}-01`, -2))).start,
      to: monthRange(month).end,
    };
  }
  if (preset === 'this-year') {
    const year = current.slice(0, 4);
    return { from: `${year}-01-01`, to: `${year}-12-31` };
  }
  return null;
}

/**
 * Query sent to the transactions endpoint: filters, sort and pagination.
 *
 * @returns {Record<string, string|number>} API query
 */
function listQuery() {
  const query = { page: page.value, limit: pageSize.value, sort: sort.value };
  for (const key of LIST_FILTER_KEYS) {
    const value = filters.value[key];
    if (value !== '') {
      query[key] = value;
    }
  }
  return query;
}

/**
 * Loads the current page of transactions.
 *
 * @returns {Promise<void>}
 */
async function load() {
  requestController?.abort();
  requestController = new AbortController();
  const version = ++requestVersion;
  const queryKey = JSON.stringify([requestBook(), listQuery()]);
  if (loadedQuery.value !== queryKey) {
    items.value = [];
    total.value = 0;
    loadedQuery.value = '';
  }
  loading.value = true;
  listError.value = null;
  try {
    const response = await api.transactions.list(listQuery(), {
      signal: requestController.signal,
    });
    if (version !== requestVersion) return;
    items.value = Array.isArray(response?.items) ? response.items : [];
    total.value = Number(response?.total ?? 0);
    loadedQuery.value = queryKey;
  } catch (error) {
    if (version !== requestVersion || requestController.signal.aborted) return;
    listError.value = error;
    if (loadedQuery.value !== queryKey) {
      items.value = [];
      total.value = 0;
    }
  } finally {
    if (version === requestVersion) loading.value = false;
  }
}

/**
 * Saves all transactions matching the active filters.
 *
 * @returns {Promise<void>}
 */
async function exportCsv() {
  const bridge = globalThis.window?.gold;
  if (!bridge || typeof bridge.saveFile !== 'function') {
    toast.error('Saving files is not available.');
    return;
  }

  const query = {};
  for (const key of LIST_FILTER_KEYS) {
    if (filters.value[key] !== '') {
      query[key] = filters.value[key];
    }
  }

  try {
    const payload = await api.export.transactionsCsv(query);
    const result = await bridge.saveFile({
      defaultName: payload.fileName,
      content: payload.content,
    });
    if (result && !result.canceled) {
      toast.success('Transactions exported.');
    }
  } catch (error) {
    toast.error(error.message);
  }
}

/**
 * Merges a partial filter change into the URL query, deriving the date range
 * of a preset and returning to the first page.
 *
 * @param {object} partial changed filter values
 * @returns {void}
 */
function applyFilters(partial) {
  const query = { ...route.query, ...partial };
  for (const [key, value] of Object.entries(query)) {
    if (value === '' || value === null || value === undefined) {
      delete query[key];
    }
  }

  if (Object.hasOwn(partial, 'preset')) {
    if (partial.preset !== 'custom') {
      const range = presetRange(partial.preset);
      if (range) {
        query.from = range.from;
        query.to = range.to;
      } else {
        delete query.from;
        delete query.to;
      }
    }
  } else if (Object.hasOwn(partial, 'from') || Object.hasOwn(partial, 'to')) {
    query.preset = 'custom';
  }

  delete query.page;
  router.replace({ path: route.path, query });
}

/**
 * Clears every filter while keeping the current drawer route.
 *
 * @returns {void}
 */
function resetFilters() {
  const query = {};
  if (drawerOpen.value) {
    for (const [key, value] of Object.entries(route.query)) {
      if (PREFILL_KEYS.includes(key) || key === 'kind') {
        query[key] = value;
      }
    }
  }
  router.replace({ path: route.path, query });
}

/**
 * @param {string} value sort id such as `amount,asc`
 * @returns {void}
 */
function applySort(value) {
  const query = { ...route.query, sort: value };
  delete query.page;
  router.replace({ path: route.path, query });
}

function toggleListMode() {
  const query = { ...route.query };
  delete query.page;
  if (paginated.value) delete query.list;
  else query.list = 'pages';
  router.replace({ path: route.path, query });
}

/**
 * @param {number} next target page
 * @returns {void}
 */
function goToPage(next) {
  if (next < 1 || next > pageCount.value) {
    return;
  }
  const query = { ...route.query };
  if (next === 1) {
    delete query.page;
  } else {
    query.page = String(next);
  }
  router.replace({ path: '/transactions', query });
}

/**
 * Opens the drawer for a new transaction, carrying the filters and the given
 * prefill values in the URL.
 *
 * @param {object} [values] prefill values
 * @returns {void}
 */
function openNew(values = {}) {
  const query = filterQuery();
  for (const [key, value] of Object.entries(values)) {
    if (value !== '' && value !== null && value !== undefined) {
      query[key] = String(value);
    }
  }
  router.push({ path: '/transactions/new', query });
}

/**
 * @param {object} item transaction list item
 * @returns {void}
 */
function openEdit(item) {
  router.push({
    path: `/transactions/${item.id}/edit`,
    query: filterQuery(),
  });
}

/**
 * Returns to the list, dropping the drawer prefill values.
 *
 * @returns {void}
 */
function closeDrawer() {
  router.push({ path: '/transactions', query: filterQuery() });
}

/**
 * Copies a transaction into a new one through the prefill query.
 *
 * @param {object} item transaction list item
 * @returns {void}
 */
function duplicate(item) {
  openNew({
    kind: item.kind,
    account: item.accountId,
    toAccountId: item.toAccountId ?? '',
    toAmount: item.toAmount ?? '',
    category: item.categoryId ?? '',
    amount: item.amount,
    prefillPayee: item.payee ?? '',
    prefillNote: item.note ?? '',
    prefillStatus: item.status,
    prefillTags: Array.isArray(item.tags) ? item.tags.join(', ') : '',
    prefillAllocations: item.categoryAllocations?.length
      ? JSON.stringify(item.categoryAllocations)
      : '',
  });
}

/**
 * Flips the status of one transaction.
 *
 * @param {object} item transaction list item
 * @returns {Promise<void>}
 */
async function toggleStatus(item) {
  const status = item.status === 'cleared' ? 'pending' : 'cleared';
  try {
    await api.transactions.update(item.id, { status });
    toast.success(`Marked ${status}.`);
    await load();
  } catch (error) {
    toast.error(error.message);
  }
}

/**
 * Confirms and deletes one transaction.
 *
 * @param {object} item transaction list item
 * @returns {Promise<void>}
 */
async function remove(item) {
  const accepted = await confirm({
    title: 'Delete transaction?',
    message: `"${item.payee || 'This transaction'}" will be moved to recovery for 30 days.`,
    confirmLabel: 'Delete',
    danger: true,
  });
  if (!accepted) {
    return;
  }
  try {
    const recovery = await api.transactions.remove(item.id);
    showDeletionUndo(recovery, 'transaction', async () => {
      await load();
      await reference.refresh();
    });
    await load();
    await reference.refresh();
  } catch (error) {
    toast.error(error.message);
  }
}

/**
 * Reports a save, reloads the list and the reference data (balances changed)
 * and closes the drawer.
 *
 * @param {{ created: boolean }} result saved transaction summary
 * @returns {Promise<void>}
 */
async function onSaved(result) {
  toast.success(
    result.created ? 'Transaction created.' : 'Transaction updated.',
  );
  if (route.query.installmentAgreement) {
    await router.push({
      path: '/cards',
      query: { installment: route.query.installmentAgreement },
    });
    return;
  }
  closeDrawer();
  await load();
  try {
    await reference.refresh();
  } catch {
    // The list is already current; the reference cache refreshes next visit.
  }
}

function openEntry(mode, draft = null) {
  entryDraft.value = draft;
  entryMode.value = mode;
}
function toggleSelection(item) {
  if (selected.value.some((r) => r.id === item.id))
    selected.value = selected.value.filter((r) => r.id !== item.id);
  else if (selected.value.length < 200) selected.value.push(item);
  else toast.error('Select at most 200 transactions.');
}
function closeEntry() {
  entryMode.value = '';
  entryDraft.value = null;
  if (route.query.entry) {
    const query = { ...route.query };
    delete query.entry;
    delete query.entryAccount;
    router.replace({ query });
  }
}
async function entrySaved(result) {
  receipt.value = result;
  selected.value = [];
  selectionMode.value = false;
  await load();
  try {
    await reference.refresh();
  } catch {
    /* List is already current. */
  }
}
async function undoEntry() {
  if (
    !(await confirm({
      title: 'Undo batch?',
      message: 'Undo only if the saved records are unchanged.',
      confirmLabel: 'Undo',
    }))
  )
    return;
  try {
    await api.transactions.undoBatch(receipt.value.receiptId);
    receipt.value = null;
    await load();
    await reference.refresh();
    toast.success('Batch undone.');
  } catch (error) {
    toast.error(error.message);
  }
}
function showSaved() {
  router.push({
    path: '/transactions',
    query: { ids: receipt.value.ids.join(',') },
  });
}
async function discardEntry() {
  if (!entryMode.value) return true;
  if (!(await entryWorkspace.value?.canDiscard())) return false;
  entryMode.value = '';
  entryDraft.value = null;
  return true;
}
const unregisterDraftGuard = registerEntryDraftGuard(discardEntry);
onBeforeUnmount(unregisterDraftGuard);
onBeforeRouteLeave(discardEntry);
onBeforeRouteUpdate(async (to, from) => {
  if (entryMode.value && to.fullPath !== from.fullPath) return discardEntry();
  return true;
});
watch(
  () => route.query.entry,
  (mode) => {
    if (['quick', 'batch'].includes(mode)) openEntry(mode);
  },
  { immediate: true },
);
watch(
  [() => route.query, () => books.activeId],
  () => {
    selected.value = [];
    selectionMode.value = false;
  },
  { deep: true },
);
watch(
  () => books.activeId,
  () => {
    receipt.value = null;
  },
);

watch(
  () => route.query,
  () => {
    load();
  },
  { immediate: true, deep: true },
);

watch(
  editingId,
  async (id) => {
    if (!id) {
      editing.value = null;
      return;
    }
    drawerLoading.value = true;
    try {
      editing.value = await api.transactions.get(id);
    } catch (error) {
      editing.value = null;
      toast.error(error.message);
      closeDrawer();
    } finally {
      drawerLoading.value = false;
    }
  },
  { immediate: true },
);

onMounted(async () => {
  if (reference.loaded) {
    return;
  }
  try {
    await reference.refresh();
  } catch (error) {
    listError.value = listError.value ?? error;
  }
});

onBeforeUnmount(() => {
  requestVersion += 1;
  requestController?.abort();
});
</script>

<template>
  <section
    class="transactions-view"
    data-view="transactions"
    :data-loading="busy ? 'true' : undefined"
  >
    <header class="view-header">
      <div>
        <h2>Transactions</h2>
        <p class="muted" aria-live="polite">
          {{ total }} {{ total === 1 ? 'transaction' : 'transactions' }}
        </p>
      </div>
      <div class="view-actions">
        <Button variant="secondary" @click="exportCsv">
          <Icon name="download" :size="16" />
          Export CSV
        </Button>
        <div class="sort-control">
          <SelectInput
            :model-value="sort"
            :entries="SORT_ENTRIES"
            label="Sort by"
            @update:model-value="applySort"
          />
        </div>
        <Button variant="secondary" @click="openEntry('quick')">
          Quick entry
        </Button>
        <Button variant="secondary" @click="openEntry('batch')">
          Batch entry
        </Button>
        <Button variant="primary" @click="openNew()">
          <Icon name="plus" :size="16" />
          New transaction
        </Button>
      </div>
    </header>

    <div v-if="receipt" class="view-actions">
      <Button variant="secondary" @click="showSaved">
        View saved transactions
      </Button>
      <Button variant="secondary" @click="undoEntry">
        Undo batch (up to 30 days)
      </Button>
    </div>
    <div class="view-actions">
      <Button
        variant="secondary"
        :aria-pressed="selectionMode"
        @click="
          selectionMode = !selectionMode;
          selected = [];
        "
      >
        Select for bulk edit
      </Button>
      <Button
        v-if="selectionMode"
        variant="primary"
        :disabled="!selected.length"
        @click="openEntry('bulk')"
      >
        Bulk edit ({{ selected.length }})
      </Button>
      <Button
        v-if="filters.ids"
        variant="secondary"
        @click="router.push('/transactions')"
      >
        Clear saved selection
      </Button>
    </div>
    <TransactionFilters
      :filters="filters"
      :accounts="reference.accounts"
      :categories="reference.categories"
      :base-currency="app.baseCurrency"
      @change="applyFilters"
      @reset="resetFilters"
    />

    <Card class="list-card" :aria-busy="loading ? 'true' : 'false'">
      <Button
        variant="ghost"
        size="sm"
        :aria-pressed="paginated"
        @click="toggleListMode"
      >
        Use paginated list
      </Button>
      <ResourceNotice
        subject="transactions"
        :loading="loading"
        :error="listError"
        :has-data="!!loadedQuery"
        @retry="load"
      />

      <EmptyState
        v-if="loadedQuery && items.length === 0"
        icon="receipt-text"
        :title="hasFilters ? 'No matching transactions' : 'No transactions yet'"
        :description="
          hasFilters
            ? 'Adjust or clear the filters to see more.'
            : 'Record your first transaction to start tracking your money.'
        "
      >
        <template #action>
          <Button v-if="hasFilters" variant="secondary" @click="resetFilters">
            Clear filters
          </Button>
          <Button variant="primary" @click="openNew()">
            <Icon name="plus" :size="16" />
            Add transaction
          </Button>
        </template>
      </EmptyState>

      <TransactionTable
        v-else-if="loadedQuery"
        :key="paginated ? 'paginated' : 'windowed'"
        :items="items"
        :selection-mode="selectionMode"
        :selected-ids="selected.map((r) => r.id)"
        :base-currency="app.baseCurrency"
        :windowed="!paginated"
        :scroll-key="JSON.stringify([requestBook(), listQuery()])"
        :row-offset="(page - 1) * pageSize"
        :total="total"
        @select="toggleSelection"
        @repeat="openEntry('quick', $event)"
        @edit="openEdit"
        @duplicate="duplicate"
        @toggle-status="toggleStatus"
        @delete="remove"
      />
    </Card>

    <nav v-if="total > 0" class="pagination" aria-label="Pagination">
      <span class="muted pagination-range">
        {{ rangeStart }}-{{ rangeEnd }} of {{ total }}
      </span>
      <div class="pagination-actions">
        <Button
          variant="ghost"
          size="sm"
          aria-label="Previous page"
          :disabled="page <= 1"
          @click="goToPage(page - 1)"
        >
          <Icon name="chevron-left" :size="16" />
          Previous
        </Button>
        <span class="pagination-page muted">
          Page {{ page }} of {{ pageCount }}
        </span>
        <Button
          variant="ghost"
          size="sm"
          aria-label="Next page"
          :disabled="page >= pageCount"
          @click="goToPage(page + 1)"
        >
          Next
          <Icon name="chevron-right" :size="16" />
        </Button>
      </div>
    </nav>

    <TransactionDrawer
      v-if="reference.loaded"
      :open="drawerOpen"
      :transaction="editing"
      :prefill="prefill"
      :accounts-by-type="reference.accountsByType"
      :categories="reference.categories"
      @close="closeDrawer"
      @saved="onSaved"
    />
    <EntryWorkspace
      ref="entryWorkspace"
      :mode="entryMode"
      :draft="entryDraft"
      :account-id="queryText(route.query.entryAccount)"
      :accounts="reference.accounts"
      :categories="reference.categories"
      :locale="app.locale"
      :selected="selected"
      @close="closeEntry"
      @saved="entrySaved"
    />
  </section>
</template>

<style scoped>
.transactions-view {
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
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: flex-end;
  justify-content: space-between;
}

.view-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: flex-end;
}

.sort-control {
  flex: 1 1 170px;
  min-width: min(170px, 100%);
}

.list-error {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  padding: var(--space-4);
  color: var(--danger);
}

.pagination {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
  justify-content: space-between;
}

.pagination-actions {
  display: flex;
  gap: var(--space-2);
  align-items: center;
}

.pagination-page {
  font-size: 12px;
}

.pagination-range {
  font-size: 12px;
}

@media (max-width: 1160px) {
  .view-header > div:first-child {
    flex: 1 1 200px;
    min-width: min(200px, 100%);
  }

  .view-actions {
    flex: 1 1 350px;
    min-width: min(350px, 100%);
    justify-content: flex-end;
  }

  .view-actions > * {
    flex: 1 1 170px;
    min-width: min(170px, 100%);
  }
}
</style>
