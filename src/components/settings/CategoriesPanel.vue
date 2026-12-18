<script setup>
import { computed, onMounted, ref, useId } from 'vue';
import api from '../../api/index.js';
import { useToast } from '../../composables/useToast.js';
import { useReferenceStore } from '../../stores/reference.js';
import CategoryFormModal from './CategoryFormModal.vue';
import CategoryRow from './CategoryRow.vue';
import Button from '../ui/Button.vue';
import Card from '../ui/Card.vue';
import EmptyState from '../ui/EmptyState.vue';
import Icon from '../ui/Icon.vue';

/** Kinds of the list, in display order. */
const KINDS = Object.freeze([
  { id: 'expense', label: 'Expense' },
  { id: 'income', label: 'Income' },
]);

/**
 * @param {unknown} cause rejection of an API request
 * @returns {{ message: string, details: Array<{ field: string, message: string }> }}
 *   the request message and the detail messages the server sent with it
 */
function describeFailure(cause) {
  const details = Array.isArray(cause?.details) ? cause.details : [];
  return {
    message:
      typeof cause?.message === 'string' && cause.message
        ? cause.message
        : 'The request failed.',
    details: details
      .map((detail) => ({
        field: String(detail?.field ?? ''),
        message: String(detail?.message ?? '').trim(),
      }))
      .filter((detail) => detail.message !== ''),
  };
}

const reference = useReferenceStore();
const { toast, confirm } = useToast();

const uid = useId();
const loading = ref(false);
const loadError = ref(null);
const busy = ref(false);
const listError = ref(null);
const formOpen = ref(false);
const editing = ref(null);
const formError = ref(null);

const activeCategories = computed(() =>
  reference.categories.filter((category) => !category.archived),
);

const archivedCategories = computed(() =>
  reference.categories.filter((category) => category.archived),
);

const groups = computed(() =>
  KINDS.map((kind) => ({
    ...kind,
    categories: activeCategories.value.filter(
      (category) => category.kind === kind.id,
    ),
  })).filter((group) => group.categories.length > 0),
);

/**
 * Reloads the reference data. The panel keeps no list of its own: it reads
 * the store every picker reads, and archived categories stay in it.
 *
 * @returns {Promise<void>}
 */
async function load() {
  loadError.value = null;
  loading.value = true;
  try {
    await reference.refresh();
  } catch (cause) {
    loadError.value = describeFailure(cause);
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  if (!reference.loaded) {
    load();
  }
});

/**
 * Reloads the reference data after a committed change; a failure of the
 * reload is reported and never undo the change.
 *
 * @returns {Promise<void>}
 */
async function reloadReference() {
  try {
    await reference.refresh();
  } catch (cause) {
    toast.error(describeFailure(cause).message);
  }
}

/**
 * Sends one category request. After a success the follow-up runs and the
 * reference data is reloaded, so every picker shares the refreshed list. The
 * store itself is never edited here.
 *
 * @param {() => Promise<unknown>} request API call
 * @param {() => void} succeeded reports the committed change
 * @param {(cause: unknown) => void} failed receives the rejection
 * @returns {Promise<void>}
 */
async function mutate(request, succeeded, failed) {
  if (busy.value) {
    return;
  }
  busy.value = true;
  try {
    await request();
  } catch (cause) {
    failed(cause);
    busy.value = false;
    return;
  }
  try {
    succeeded();
    await reloadReference();
  } finally {
    busy.value = false;
  }
}

/**
 * @returns {void}
 */
function openCreate() {
  editing.value = null;
  formError.value = null;
  formOpen.value = true;
}

/**
 * @param {object} category category to edit
 * @returns {void}
 */
function openEdit(category) {
  editing.value = category;
  formError.value = null;
  formOpen.value = true;
}

/**
 * @returns {void}
 */
function closeForm() {
  formOpen.value = false;
  editing.value = null;
  formError.value = null;
}

/**
 * The form shows the messages while it is open; a request that fails after
 * the dialog was dismissed is reported as a toast instead.
 *
 * @param {unknown} cause rejection of the save request
 * @returns {void}
 */
function showFormError(cause) {
  const failure = describeFailure(cause);
  if (formOpen.value) {
    formError.value = failure;
  } else {
    toast.error(failure.message);
  }
}

/**
 * Creates or updates the edited category from the form values.
 *
 * @param {{ name: string, kind: string, group: string, color: string, icon: string }} payload
 *   trimmed form values
 * @returns {Promise<void>}
 */
function save(payload) {
  const category = editing.value;
  formError.value = null;
  return mutate(
    () =>
      category
        ? api.categories.update(category.id, payload)
        : api.categories.create(payload),
    () => {
      toast.success(category ? 'Category updated.' : 'Category created.');
      closeForm();
    },
    showFormError,
  );
}

/**
 * @param {object} category category to remove
 * @returns {Promise<void>}
 */
async function remove(category) {
  const accepted = await confirm({
    title: 'Delete category?',
    message: `"${category.name}" will be removed permanently. A category that is in use cannot be deleted.`,
    confirmLabel: 'Delete',
    danger: true,
  });
  if (!accepted) {
    return;
  }

  listError.value = null;
  await mutate(
    () => api.categories.remove(category.id),
    () => toast.success('Category deleted.'),
    (cause) => {
      listError.value = describeFailure(cause);
    },
  );
}

/**
 * Archives or restores one category.
 *
 * @param {object} category category of the row
 * @returns {Promise<void>}
 */
function setArchived(category) {
  const archived = !category.archived;
  listError.value = null;
  return mutate(
    () => api.categories.archive(category.id, archived),
    () => toast.success(archived ? 'Category archived.' : 'Category restored.'),
    (cause) => {
      listError.value = describeFailure(cause);
    },
  );
}

/**
 * @param {object} category category of the row
 * @param {string} action chosen row action
 * @returns {Promise<void>|void}
 */
function onAction(category, action) {
  if (action === 'edit') {
    openEdit(category);
    return;
  }
  if (action === 'archive') {
    return setArchived(category);
  }
  return remove(category);
}
</script>

<template>
  <section
    class="settings-section categories-panel"
    data-settings-section="categories"
    :data-loading="loading ? 'true' : undefined"
  >
    <Card
      title="Categories"
      subtitle="Expense and income categories offered by the pickers"
    >
      <div class="section-form">
        <div class="panel-toolbar">
          <Button
            variant="primary"
            data-category-action="new"
            :disabled="busy || loading"
            @click="openCreate"
          >
            <Icon name="plus" :size="16" />
            New category
          </Button>
        </div>

        <div v-if="loadError" class="list-error" role="alert">
          <Icon name="circle-alert" :size="16" />
          <span class="list-error-message">{{ loadError.message }}</span>
          <Button variant="ghost" size="sm" @click="load">Retry</Button>
        </div>

        <div
          v-else-if="listError"
          class="list-error"
          role="alert"
          data-category-error
        >
          <Icon name="circle-alert" :size="16" />
          <div class="list-error-body">
            <span>{{ listError.message }}</span>
            <ul v-if="listError.details.length > 0" class="list-error-details">
              <li v-for="(detail, index) in listError.details" :key="index">
                {{ detail.message }}
              </li>
            </ul>
          </div>
          <Button variant="ghost" size="sm" @click="listError = null">
            Dismiss
          </Button>
        </div>

        <EmptyState
          v-else-if="!loading && activeCategories.length === 0"
          icon="tag"
          title="No active categories"
          description="Restore an archived category or add a new one."
        />

        <section
          v-for="group in groups"
          :key="group.id"
          class="category-group"
          :aria-labelledby="`categories-${group.id}-${uid}`"
          :data-category-kind="group.id"
        >
          <div class="group-title">
            <h4 :id="`categories-${group.id}-${uid}`">{{ group.label }}</h4>
            <span class="group-count muted numeric">
              {{ group.categories.length }}
            </span>
          </div>
          <ul class="category-grid">
            <CategoryRow
              v-for="category in group.categories"
              :key="category.id"
              :category="category"
              :disabled="busy"
              @select="onAction(category, $event)"
            />
          </ul>
        </section>

        <details
          v-if="archivedCategories.length > 0"
          class="archived-section"
          data-category-archived
        >
          <summary>
            Archived
            <span class="numeric">({{ archivedCategories.length }})</span>
          </summary>
          <ul class="category-grid">
            <CategoryRow
              v-for="category in archivedCategories"
              :key="category.id"
              :category="category"
              :disabled="busy"
              @select="onAction(category, $event)"
            />
          </ul>
        </details>
      </div>
    </Card>

    <CategoryFormModal
      :open="formOpen"
      :category="editing"
      :categories="reference.categories"
      :submitting="busy"
      :error="formError"
      @close="closeForm"
      @submit="save"
    />
  </section>
</template>

<style scoped>
.categories-panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  min-width: 0;
}

/* Row action menus open below their trigger; the card must not clip them. */
.categories-panel > .card {
  overflow: visible;
}

.section-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  min-width: 0;
}

.panel-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
}

.list-error {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  padding: var(--space-3);
  color: var(--danger);
  font-size: 13px;
  background: color-mix(in srgb, var(--danger) 10%, transparent);
  border-radius: var(--radius-s);
}

.list-error-body {
  display: flex;
  flex: 1 1 200px;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
  overflow-wrap: anywhere;
}

.list-error-message {
  flex: 1 1 200px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.list-error-details {
  padding-left: var(--space-4);
  margin: 0;
}

.category-group {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
}

.group-title {
  display: flex;
  gap: var(--space-2);
  align-items: baseline;
}

.group-count {
  font-size: 12px;
  font-weight: 400;
}

.category-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 280px), 1fr));
  gap: var(--space-1) var(--space-2);
  padding: 0;
  margin: 0;
  list-style: none;
}

.category-grid > * {
  min-width: 0;
}

.archived-section {
  padding: var(--space-3) var(--space-4);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}

.archived-section summary {
  color: var(--text-muted);
  font-weight: 600;
  cursor: pointer;
}

.archived-section .category-grid {
  margin-top: var(--space-2);
}
</style>
