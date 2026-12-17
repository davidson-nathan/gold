<script setup>
import { computed, nextTick, ref, useId, watch } from 'vue';
import { useCommandPalette } from '../composables/useCommandPalette.js';
import EmptyState from './ui/EmptyState.vue';
import Icon from './ui/Icon.vue';
import Modal from './ui/Modal.vue';

/**
 * Global command palette.
 *
 * Opens on Ctrl+K (or Command+K) from any route, searches the API while the
 * user types and merges static actions with the grouped entity results.
 * Rows run with Enter, a click, or the arrow keys plus Enter.
 */

const {
  open,
  query,
  loading,
  groups,
  rows,
  activeRow,
  activeIndex,
  closePalette,
  setActive,
  runRow,
  onKeydown,
} = useCommandPalette();

const uid = useId();
const listId = `command-palette-${uid}`;
const input = ref(null);

/**
 * @param {number} index row index
 * @returns {string} element id of the row
 */
function optionId(index) {
  return `${listId}-option-${index}`;
}

/**
 * @param {string} id group id
 * @returns {string} element id of the group heading
 */
function groupTitleId(id) {
  return `${listId}-group-${id}`;
}

const emptyDescription = computed(() => {
  const term = query.value.trim();
  return term === ''
    ? 'Start typing to search actions and records.'
    : `Nothing matches '${term}'. Try another term.`;
});

watch(open, async (value) => {
  if (value) {
    await nextTick();
    input.value?.focus();
  }
});
</script>

<template>
  <Modal
    :open="open"
    size="md"
    label="Command palette"
    data-command-palette
    @close="closePalette"
  >
    <template #header>
      <div class="palette-search">
        <span class="palette-search-icon" aria-hidden="true">
          <Icon name="search" :size="16" />
        </span>
        <input
          ref="input"
          v-model="query"
          class="palette-input"
          type="text"
          role="combobox"
          aria-label="Search actions and records"
          aria-autocomplete="list"
          aria-haspopup="listbox"
          :aria-expanded="open ? 'true' : 'false'"
          :aria-controls="listId"
          :aria-activedescendant="
            activeRow ? optionId(activeRow.index) : undefined
          "
          placeholder="Search actions and records"
          autocomplete="off"
          spellcheck="false"
          @keydown="onKeydown"
        />
      </div>
    </template>

    <p class="palette-hint">
      <kbd>Ctrl K</kbd> opens the palette · <kbd>↑</kbd> <kbd>↓</kbd> navigate ·
      <kbd>Enter</kbd> run · <kbd>Esc</kbd> close
    </p>

    <div
      :id="listId"
      class="palette-results"
      role="listbox"
      aria-label="Search results"
      :aria-busy="loading ? 'true' : 'false'"
      :data-loading="loading ? 'true' : undefined"
      data-palette-results
    >
      <div
        v-for="group in groups"
        :key="group.id"
        class="palette-group"
        role="group"
        :aria-labelledby="groupTitleId(group.id)"
      >
        <p :id="groupTitleId(group.id)" class="palette-group-title">
          {{ group.label }}
        </p>
        <button
          v-for="row in group.rows"
          :id="optionId(row.index)"
          :key="row.key"
          type="button"
          class="palette-row"
          :class="{ 'is-active': row.index === activeIndex }"
          role="option"
          tabindex="-1"
          :aria-selected="row.index === activeIndex ? 'true' : 'false'"
          @click="runRow(row)"
          @mouseenter="setActive(row.index)"
        >
          <span class="palette-row-icon" aria-hidden="true">
            <Icon :name="row.icon" :size="16" />
          </span>
          <span class="palette-row-text">
            <span class="palette-row-label">{{ row.label }}</span>
            <span v-if="row.description" class="palette-row-description">
              {{ row.description }}
            </span>
          </span>
        </button>
      </div>

      <p
        v-if="loading && rows.length === 0"
        class="palette-status"
        role="status"
      >
        Searching...
      </p>
    </div>

    <EmptyState
      v-if="!loading && rows.length === 0"
      icon="search"
      title="No matches"
      :description="emptyDescription"
    />
  </Modal>
</template>

<style scoped>
.palette-search {
  display: flex;
  flex: 1;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
}

.palette-search-icon {
  display: flex;
  flex: none;
  color: var(--text-muted);
}

.palette-input {
  flex: 1;
  min-width: 0;
  padding: var(--space-2) var(--space-3);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-s);
}

.palette-input:focus-visible {
  border-color: var(--accent);
  outline: none;
  box-shadow: var(--focus-ring);
}

.palette-hint {
  margin-bottom: var(--space-3);
  color: var(--text-muted);
  font-size: 12px;
}

.palette-hint kbd {
  padding: 0 var(--space-1);
  color: var(--text);
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-s);
}

.palette-results {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  max-height: 50vh;
  overflow-y: auto;
}

.palette-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.palette-group-title {
  padding: 0 var(--space-2);
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.palette-row {
  display: flex;
  gap: var(--space-3);
  align-items: center;
  width: 100%;
  padding: var(--space-2) var(--space-2);
  color: var(--text);
  text-align: left;
  border-radius: var(--radius-s);
  transition: background-color var(--transition-fast);
}

.palette-row:hover {
  background: var(--surface-2);
}

.palette-row.is-active {
  background: var(--accent-soft);
}

.palette-row:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}

.palette-row-icon {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  color: var(--text-muted);
  background: var(--surface-2);
  border-radius: var(--radius-s);
}

.palette-row.is-active .palette-row-icon {
  color: var(--accent);
  background: var(--surface);
}

.palette-row-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.palette-row-label {
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.palette-row-description {
  overflow: hidden;
  color: var(--text-muted);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.palette-status {
  padding: var(--space-3) var(--space-2);
  color: var(--text-muted);
  font-size: 12px;
  text-align: center;
}
</style>
