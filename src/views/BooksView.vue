<script setup>
import { computed, onMounted, ref } from 'vue';
import { useAppStore } from '../stores/app.js';
import { useBooksStore } from '../stores/books.js';
import { useToast } from '../composables/useToast.js';
import { useDeletionUndo } from '../composables/useDeletionUndo.js';
import RecoveryPanel from '../components/settings/RecoveryPanel.vue';
import BookCard from '../components/books/BookCard.vue';
import NewBookDialog from '../components/books/NewBookDialog.vue';
import Badge from '../components/ui/Badge.vue';
import Button from '../components/ui/Button.vue';
import CurrencyIcon from '../components/ui/CurrencyIcon.vue';
import EmptyState from '../components/ui/EmptyState.vue';
import Icon from '../components/ui/Icon.vue';
import Modal from '../components/ui/Modal.vue';
import TextInput from '../components/ui/TextInput.vue';

/**
 * Sample currency filters. The id matches the `mix` descriptor of the
 * sample catalog; `all` keeps every sample.
 */
const FILTERS = Object.freeze([
  { id: 'all', label: 'All' },
  { id: 'usd', label: 'Dollar only' },
  { id: 'brl', label: 'Real only' },
  { id: 'mixed', label: 'Mixed' },
]);

const app = useAppStore();
const books = useBooksStore();
const { toast, confirm } = useToast();
const showDeletionUndo = useDeletionUndo();

const loading = ref(false);
const loadError = ref(null);
const filter = ref('all');
const dialogOpen = ref(false);
const dialogSampleId = ref('');
const renameTarget = ref(null);
const renameName = ref('');

const filteredSamples = computed(() =>
  filter.value === 'all'
    ? books.samples
    : books.samples.filter((sample) => sample.mix === filter.value),
);

/**
 * Loads the book list and the sample catalog. With no book open the store
 * also applies the device appearance, so this never needs book settings.
 *
 * @returns {Promise<void>}
 */
async function reload() {
  loading.value = true;
  loadError.value = null;
  try {
    await books.load();
  } catch (cause) {
    loadError.value = cause;
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  reload();
});

/**
 * Opens the new-book dialog, optionally starting from a sample.
 *
 * @param {string} [sampleId] sample catalog id
 * @returns {void}
 */
function openCreate(sampleId = '') {
  dialogSampleId.value = sampleId;
  dialogOpen.value = true;
}

/**
 * Closes and resets the new-book dialog.
 *
 * @returns {void}
 */
function closeCreate() {
  dialogOpen.value = false;
  dialogSampleId.value = '';
}

/**
 * Creates a book through the store and closes the dialog.
 *
 * @param {object} form create body emitted by the dialog
 * @returns {Promise<void>}
 */
async function createBook(form) {
  try {
    await books.create(form);
    closeCreate();
    toast.success('Book created.');
  } catch (cause) {
    toast.error(cause.message);
  }
}

/**
 * Opens one book and lets the store route to the dashboard.
 *
 * @param {object} book book entry
 * @returns {Promise<void>}
 */
async function enterBook(book) {
  try {
    await books.open(book.id);
  } catch (cause) {
    if (!books.openingError) toast.error(cause.message);
  }
}

/**
 * Opens the rename dialog for one book.
 *
 * @param {object} book book entry
 * @returns {void}
 */
function startRename(book) {
  renameTarget.value = book;
  renameName.value = book.name;
}

/**
 * Saves the renamed book.
 *
 * @returns {Promise<void>}
 */
async function submitRename() {
  const book = renameTarget.value;
  const name = renameName.value.trim();
  if (!book || !name) {
    return;
  }
  try {
    await books.updateEntry(book.id, { name });
    renameTarget.value = null;
    toast.success('Book renamed.');
  } catch (cause) {
    toast.error(cause.message);
  }
}

/**
 * Confirms and deletes one book.
 *
 * @param {object} book book entry
 * @returns {Promise<void>}
 */
async function removeBook(book) {
  const accepted = await confirm({
    title: 'Delete book?',
    message: `"${book.name}" will be moved to recovery for 30 days. An export file is written first.`,
    confirmLabel: 'Delete',
    danger: true,
  });
  if (!accepted) {
    return;
  }
  try {
    const recovery = await books.remove(book.id);
    showDeletionUndo(recovery, 'book', () => books.load());
  } catch (cause) {
    toast.error(cause.message);
  }
}
</script>

<template>
  <section
    class="books-view"
    data-view="books"
    :data-loading="loading ? 'true' : undefined"
  >
    <header class="view-header">
      <div class="view-heading">
        <h1>Books (ledgers)</h1>
        <p class="muted">
          Each book is a separate ledger with its own accounts, transactions and
          history.
        </p>
      </div>
      <Button variant="primary" data-action="new-book" @click="openCreate()">
        <Icon name="plus" :size="16" />
        New book
      </Button>
    </header>

    <div v-if="loadError" class="list-error" role="alert">
      <Icon name="circle-alert" :size="16" />
      <span>{{ loadError.message }}</span>
      <Button variant="ghost" size="sm" @click="reload">Retry</Button>
    </div>
    <div v-if="books.openingError" class="list-error" role="alert">
      <Icon name="circle-alert" :size="16" />
      <span>{{ books.openingError.message }}</span>
    </div>

    <section class="book-group" data-group="my-books">
      <header class="group-header">
        <div>
          <h2>My books</h2>
          <p class="muted">Books you created or entered.</p>
        </div>
        <span class="muted">{{ books.books.length }}</span>
      </header>

      <EmptyState
        v-if="books.books.length === 0"
        icon="wallet"
        title="No books yet"
        description="Create a book to start a separate ledger, or enter one of the sample books."
      >
        <template #action>
          <Button variant="primary" @click="openCreate()">
            <Icon name="plus" :size="16" />
            Create a book
          </Button>
        </template>
      </EmptyState>

      <div v-else class="book-grid">
        <BookCard
          v-for="book in books.books"
          :key="book.id"
          :book="book"
          @enter="enterBook"
          @rename="startRename"
          @delete="removeBook"
        />
      </div>
    </section>

    <RecoveryPanel books-only />
    <section class="book-group" data-group="sample-books">
      <header class="group-header">
        <div>
          <h2>Sample books</h2>
          <p class="muted">
            Complete ledgers with realistic data. Enter one and edit it like any
            other book.
          </p>
        </div>
        <div
          class="filter-row"
          role="group"
          aria-label="Sample currency filter"
        >
          <button
            v-for="entry in FILTERS"
            :key="entry.id"
            type="button"
            class="filter-chip"
            :data-filter="entry.id"
            :aria-pressed="filter === entry.id"
            @click="filter = entry.id"
          >
            {{ entry.label }}
          </button>
        </div>
      </header>

      <p v-if="filteredSamples.length === 0" class="muted">
        No sample books match this filter.
      </p>

      <div v-else class="book-grid">
        <article
          v-for="sample in filteredSamples"
          :key="sample.id"
          class="sample-card"
          :data-sample-card="sample.id"
        >
          <header class="sample-header">
            <h3>{{ sample.name }}</h3>
            <Badge tone="info">Sample</Badge>
          </header>
          <p class="sample-description muted">{{ sample.description }}</p>
          <div class="sample-meta">
            <div class="sample-currencies" aria-label="Sample currencies">
              <CurrencyIcon
                v-for="code in sample.currencies"
                :key="code"
                :currency="code"
              />
            </div>
            <Badge tone="neutral">{{ sample.currency }}</Badge>
          </div>
          <Button
            variant="secondary"
            size="sm"
            :data-action="`use-${sample.id}`"
            @click="openCreate(sample.id)"
          >
            <Icon name="plus" :size="16" />
            Create from sample
          </Button>
        </article>
      </div>
    </section>

    <NewBookDialog
      :open="dialogOpen"
      :samples="books.samples"
      :base-currency="app.baseCurrency"
      :initial-sample-id="dialogSampleId"
      @close="closeCreate"
      @submit="createBook"
    />

    <Modal
      :open="renameTarget !== null"
      title="Rename book"
      size="sm"
      @close="renameTarget = null"
    >
      <form data-form="rename-book" @submit.prevent="submitRename">
        <TextInput v-model="renameName" label="Name" data-field="rename-name" />
      </form>
      <template #footer>
        <Button variant="ghost" @click="renameTarget = null">Cancel</Button>
        <Button
          variant="primary"
          data-action="rename-submit"
          @click="submitRename"
        >
          Save name
        </Button>
      </template>
    </Modal>
  </section>
</template>

<style scoped>
.books-view {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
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

.view-heading {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.list-error {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  padding: var(--space-4);
  color: var(--danger);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}

.book-group {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.group-header {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: flex-end;
  justify-content: space-between;
}

.group-header > div {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.book-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr));
  gap: var(--space-3);
}

.filter-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}

.filter-chip {
  padding: 6px var(--space-3);
  color: var(--text-muted);
  font-weight: 600;
  white-space: nowrap;
  background: var(--surface-2);
  border-radius: var(--radius-s);
  transition:
    color var(--transition-fast),
    background-color var(--transition-fast);
}

.filter-chip:hover {
  color: var(--text);
}

.filter-chip[aria-pressed='true'] {
  color: var(--text);
  background: var(--surface);
  box-shadow: var(--shadow-sm);
}

.sample-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-4);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
  box-shadow: var(--shadow-sm);
}

.sample-header {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;
}

.sample-description {
  flex: 1;
  font-size: 13px;
}

.sample-meta {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;
}

.sample-currencies {
  display: flex;
  gap: var(--space-1);
  align-items: center;
  color: var(--text-muted);
}
</style>
