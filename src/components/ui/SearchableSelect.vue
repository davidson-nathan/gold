<script setup>
import { computed, nextTick, ref, useId } from 'vue';
import Icon from './Icon.vue';

/**
 * Searchable selection with keyboard navigation and a committed value.
 * @property {string} modelValue selected entry ID
 * @property {Array<{id: string, label: string}>} entries selectable entries
 * @property {string} label visible and accessible field name
 * @property {string} placeholder text shown when no entry is selected
 * @property {string} error validation message
 * @property {boolean} required whether a selection is required
 * @property {boolean} disabled whether interaction is disabled
 * @property {boolean} clearable whether Uncategorized is available
 */
const props = defineProps({
  modelValue: { type: String, default: '' },
  entries: { type: Array, default: () => [] },
  label: { type: String, default: 'Select' },
  placeholder: { type: String, default: 'Choose an option' },
  error: { type: String, default: '' },
  required: { type: Boolean, default: false },
  disabled: { type: Boolean, default: false },
  clearable: { type: Boolean, default: false },
});
/** @type {(event: 'update:modelValue', payload: string) => void} */
const emit = defineEmits(['update:modelValue']);
const id = `searchable-select-${useId()}`;
const input = ref(null);
const open = ref(false);
const query = ref('');
const active = ref(-1);
const selected = computed(() =>
  props.entries.find((entry) => entry.id === props.modelValue),
);
const filtered = computed(() => {
  const needle = query.value.trim().toLocaleLowerCase();
  const entries = props.clearable
    ? [{ id: '', label: 'Uncategorized' }, ...props.entries]
    : props.entries;
  return entries.filter((entry) =>
    String(entry.label).toLocaleLowerCase().includes(needle),
  );
});

function show() {
  if (props.disabled || open.value) return;
  query.value = '';
  active.value = -1;
  open.value = true;
}
function close() {
  open.value = false;
  query.value = '';
  active.value = -1;
}
function choose(entry) {
  if (!entry) return;
  emit('update:modelValue', entry.id);
  close();
  nextTick(() => input.value?.select());
}
function search(event) {
  show();
  query.value = event.target.value;
  active.value = -1;
}
async function move(direction) {
  show();
  if (!filtered.value.length) return;
  active.value =
    active.value < 0
      ? direction > 0
        ? 0
        : filtered.value.length - 1
      : (active.value + direction + filtered.value.length) %
        filtered.value.length;
  await nextTick();
  document
    .getElementById(`${id}-option-${active.value}`)
    ?.scrollIntoView?.({ block: 'nearest' });
}
function keydown(event) {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    move(event.key === 'ArrowDown' ? 1 : -1);
  } else if (event.key === 'Enter' && open.value) {
    event.preventDefault();
    event.stopPropagation();
    choose(
      filtered.value[active.value] ??
        (filtered.value.length === 1 ? filtered.value[0] : null),
    );
  } else if (event.key === 'Escape' && open.value) {
    event.preventDefault();
    event.stopPropagation();
    close();
  }
}
</script>

<template>
  <div class="field">
    <label class="field-label" :for="id">{{ label }}</label>
    <div class="control">
      <input
        :id="id"
        ref="input"
        class="field-input"
        role="combobox"
        autocomplete="off"
        aria-autocomplete="list"
        :aria-expanded="open"
        :aria-controls="open ? id + '-list' : undefined"
        :aria-activedescendant="
          open && active >= 0 ? id + '-option-' + active : undefined
        "
        :aria-invalid="error ? 'true' : undefined"
        :aria-describedby="error ? id + '-error' : undefined"
        :aria-required="required || undefined"
        :disabled="disabled"
        :value="open ? query : selected?.label || ''"
        :placeholder="open && selected ? selected.label : placeholder"
        @focus="show"
        @click="show"
        @input="search"
        @blur="close"
        @keydown="keydown"
      />
      <Icon class="chevron" name="chevron-down" :size="16" />
    </div>
    <ul
      v-if="open"
      :id="id + '-list'"
      class="options"
      role="listbox"
      :aria-label="label"
    >
      <li
        v-for="(entry, index) in filtered"
        :id="id + '-option-' + index"
        :key="entry.id"
        role="option"
        :aria-selected="entry.id === modelValue"
        :class="{ active: index === active }"
        @pointerdown.prevent
        @click="choose(entry)"
      >
        {{ entry.label }}
      </li>
      <li v-if="!filtered.length" class="no-results" role="presentation">
        No matching options
      </li>
    </ul>
    <p v-if="error" :id="id + '-error'" class="field-error" role="alert">
      {{ error }}
    </p>
  </div>
</template>

<style scoped>
.field {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}
.field-label {
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
}
.control {
  position: relative;
}
.field-input {
  width: 100%;
  padding-right: var(--space-7);
}
.chevron {
  position: absolute;
  right: var(--space-3);
  top: 50%;
  transform: translateY(-50%);
  color: var(--text-muted);
  pointer-events: none;
}
.options {
  position: absolute;
  z-index: 2;
  top: 100%;
  right: 0;
  left: 0;
  max-height: 200px;
  overflow-y: auto;
  padding: var(--space-1);
  margin: 0;
  list-style: none;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-s);
  box-shadow: var(--shadow-md);
}
.options li {
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-s);
  cursor: pointer;
}
.options li:hover,
.options li.active {
  background: var(--surface-2);
}
.options [aria-selected='true'] {
  color: var(--accent);
  font-weight: 600;
}
.options .no-results {
  color: var(--text-muted);
  cursor: default;
}
.field-error {
  color: var(--danger);
  font-size: 12px;
}
</style>
