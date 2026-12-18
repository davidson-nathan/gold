<script setup>
import { computed } from 'vue';
import DropdownMenu from '../ui/DropdownMenu.vue';
import Icon from '../ui/Icon.vue';

/**
 * CategoryRow props.
 *
 * @typedef {Object} CategoryRowProps
 * @property {object} category listed category
 * @property {boolean} [disabled] greys out every action while a request runs
 */

/** @type {CategoryRowProps} */
const props = defineProps({
  category: { type: Object, required: true },
  disabled: { type: Boolean, default: false },
});

/**
 * Emits the action chosen in the row menu: `edit`, `archive` or `delete`.
 * `archive` toggles the archived flag, so it restores an archived category.
 *
 * @type {(event: 'select', payload: string) => void}
 */
const emit = defineEmits(['select']);

const archived = computed(() => Boolean(props.category.archived));

/**
 * Entries of the row menu. A default category is never offered a delete
 * entry: the server keeps the seeded set and only lets it be archived.
 */
const menuItems = computed(() => [
  { id: 'edit', label: 'Edit', icon: 'pencil', disabled: props.disabled },
  {
    id: 'archive',
    label: archived.value ? 'Restore' : 'Archive',
    icon: archived.value ? 'refresh-cw' : 'package',
    disabled: props.disabled,
  },
  ...(props.category.isDefault
    ? []
    : [
        {
          id: 'delete',
          label: 'Delete',
          icon: 'trash-2',
          danger: true,
          disabled: props.disabled,
        },
      ]),
]);

const badgeStyle = computed(() => ({
  color: props.category.color,
  background: `color-mix(in srgb, ${props.category.color} 14%, transparent)`,
}));
</script>

<template>
  <li
    class="category-row"
    :class="{ 'is-archived': archived }"
    :data-category-row="category.id"
    :data-category-name="category.name"
  >
    <span class="category-badge" :style="badgeStyle" aria-hidden="true">
      <Icon :name="category.icon || 'tag'" :size="16" />
    </span>
    <div class="category-info">
      <span class="category-name">{{ category.name }}</span>
      <span class="category-meta muted">
        <span
          class="category-swatch"
          :style="{ background: category.color }"
          aria-hidden="true"
        ></span>
        <span class="category-group">{{ category.group }}</span>
      </span>
    </div>
    <DropdownMenu
      :items="menuItems"
      :label="`Actions for ${category.name}`"
      @select="emit('select', $event)"
    >
      <template #trigger>
        <Icon name="ellipsis" :size="16" />
      </template>
    </DropdownMenu>
  </li>
</template>

<style scoped>
.category-row {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
  padding: var(--space-1) var(--space-2);
  border-radius: var(--radius-s);
  transition: background-color var(--transition-fast);
}

.category-row:hover {
  background: var(--surface-2);
}

.category-badge {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
}

.category-info {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-width: 0;
}

.category-name {
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.is-archived .category-name {
  color: var(--text-muted);
}

.category-meta {
  display: flex;
  gap: var(--space-1);
  align-items: center;
  min-width: 0;
  overflow: hidden;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.category-swatch {
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 50%;
}

.category-group {
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
