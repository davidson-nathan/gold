<script setup>
import { computed, reactive, ref, useId, watch } from 'vue';
import { iconFiles, iconKey, resolveIcon } from '../../lib/icons.js';
import Button from '../ui/Button.vue';
import Icon from '../ui/Icon.vue';
import Modal from '../ui/Modal.vue';
import SelectInput from '../ui/SelectInput.vue';
import TextInput from '../ui/TextInput.vue';

/** Longest name and group the server accepts. */
const NAME_MAX_LENGTH = 60;
const GROUP_MAX_LENGTH = 40;

/** Kinds of a category; the id is the value stored with the record. */
const KIND_ENTRIES = Object.freeze([
  { id: 'expense', label: 'Expense' },
  { id: 'income', label: 'Income' },
]);

/**
 * Colors of the seeded default categories, in the order they first appear
 * in `server/store/default-categories.js`. The renderer cannot import that
 * server module, so the list is repeated here.
 */
const CATEGORY_COLORS = Object.freeze([
  '#1f9d6a',
  '#2f9e8f',
  '#3b82c4',
  '#667085',
  '#c9951b',
  '#b8860b',
  '#d98b06',
  '#8a6d3b',
  '#a0682a',
  '#d9534f',
  '#d64570',
  '#7c5cd6',
  '#2f6fed',
]);

const DEFAULT_COLOR = CATEGORY_COLORS[0];

/** Icon kept when none is chosen; the server requires one on every category. */
const DEFAULT_ICON = 'tag';

/** Form fields the server validates with one detail each. */
const FIELDS = Object.freeze(['name', 'kind', 'group', 'color', 'icon']);

/**
 * CategoryFormModal props.
 *
 * @typedef {Object} CategoryFormModalProps
 * @property {boolean} [open] renders the dialog only while true
 * @property {object|null} [category] category to edit, null to create one
 * @property {Array<object>} [categories] every category; the group names of
 *   the selected kind become the suggestions of the group field
 * @property {boolean} [submitting] a save request is in flight
 * @property {{ message: string, details: Array<{ field: string, message: string }> }|null} [error]
 *   failed request of the last submit, shown in the form
 */

/** @type {CategoryFormModalProps} */
const props = defineProps({
  open: { type: Boolean, default: false },
  category: { type: Object, default: null },
  categories: { type: Array, default: () => [] },
  submitting: { type: Boolean, default: false },
  error: { type: Object, default: null },
});

/**
 * Emits close when the dialog is dismissed and submit with the trimmed form
 * values once they pass the local validation. The request itself is left to
 * the parent, which reports a rejection through the `error` prop.
 *
 * @type {(event: 'close', payload: void) => void
 *   | (event: 'submit', payload: { name: string, kind: string, group: string, color: string, icon: string }) => void}
 */
const emit = defineEmits(['close', 'submit']);

/**
 * @param {string} name icon name such as `hand-coins`
 * @returns {string} the name as readable words, `Hand coins`
 */
function words(name) {
  const text = name.replace(/-/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Choices of the icon picker: every vendored icon. Lucide icons are stored
 * under their short name, the form the seeded categories use, and Font
 * Awesome icons under their full id.
 *
 * @returns {Array<{ id: string, label: string }>} entries in picker order
 */
function buildIconEntries() {
  const lucide = [];
  const solid = [];
  const regular = [];

  for (const path of Object.keys(iconFiles)) {
    const id = iconKey(path);
    if (!id) {
      continue;
    }
    const [collection, style, name] = id.split(':');
    if (collection === 'lucide') {
      // resolveIcon reads a short name as a Lucide icon unless an alias
      // claims it, so the short form is only used when it means this icon.
      lucide.push({
        id: resolveIcon(style)?.key === id ? style : id,
        label: words(style),
      });
    } else if (style === 'solid') {
      solid.push({ id, label: `${words(name)} (solid)` });
    } else if (style === 'regular') {
      regular.push({ id, label: `${words(name)} (regular)` });
    }
  }

  const byLabel = (left, right) => left.label.localeCompare(right.label);
  return [
    ...lucide.sort(byLabel),
    ...solid.sort(byLabel),
    ...regular.sort(byLabel),
  ];
}

const ICON_ENTRIES = Object.freeze(buildIconEntries());

const groupInputId = `category-group-${useId()}`;
const groupListId = `${groupInputId}-suggestions`;
const groupHintId = `${groupInputId}-hint`;

const form = reactive({
  name: '',
  kind: 'expense',
  group: '',
  color: DEFAULT_COLOR,
  icon: DEFAULT_ICON,
  essential: false,
});

const validationErrors = ref({});

/**
 * Messages of the failed request: one per form field the server named, and
 * the request message with every detail that belongs to no form field.
 */
const serverMessages = computed(() => {
  const error = props.error;
  const fields = {};
  const formLevel = [];
  if (error) {
    for (const detail of error.details ?? []) {
      const field = String(detail?.field ?? '');
      const message = String(detail?.message ?? '').trim();
      if (!message) {
        continue;
      }
      if (FIELDS.includes(field)) {
        fields[field] ??= message;
      } else {
        formLevel.push(message);
      }
    }
  }
  return {
    fields,
    form: [...new Set([error?.message, ...formLevel].filter(Boolean))],
  };
});

const fieldErrors = computed(() => ({
  ...serverMessages.value.fields,
  ...validationErrors.value,
}));

/** Group names already used by categories of the selected kind. */
const groupSuggestions = computed(() => {
  const names = new Set();
  for (const category of props.categories) {
    if (category.kind === form.kind && category.group) {
      names.add(category.group);
    }
  }
  return [...names].sort((left, right) => left.localeCompare(right));
});

/** The default colors, plus the current one when it is not among them. */
const colorOptions = computed(() =>
  CATEGORY_COLORS.includes(form.color)
    ? CATEGORY_COLORS
    : [...CATEGORY_COLORS, form.color],
);

/** Every vendored icon, plus the current one when it is not vendored. */
const iconEntries = computed(() =>
  ICON_ENTRIES.some((entry) => entry.id === form.icon)
    ? ICON_ENTRIES
    : [
        { id: form.icon, label: `${words(form.icon.split(':').at(-1))}` },
        ...ICON_ENTRIES,
      ],
);

const previewStyle = computed(() => ({
  color: form.color,
  background: `color-mix(in srgb, ${form.color} 16%, transparent)`,
}));

const previewName = computed(() => form.name.trim() || 'Category name');

const previewGroup = computed(
  () => form.group.trim() || form.name.trim() || 'Group',
);

/**
 * Fills the form from the edited category, or with the create defaults.
 *
 * @returns {void}
 */
function reset() {
  const category = props.category;
  form.name = category?.name ?? '';
  form.kind = category?.kind ?? 'expense';
  form.group = category?.group ?? '';
  form.color = category?.color || DEFAULT_COLOR;
  form.icon = category?.icon?.trim() || DEFAULT_ICON;
  form.essential = category?.essential ?? false;
  validationErrors.value = {};
}

watch(
  [() => props.open, () => props.category],
  ([open]) => {
    if (open) {
      reset();
    }
  },
  { immediate: true },
);

/**
 * Validates the form and emits its trimmed values. The server requires a
 * group and an icon on every category, so an empty group falls back to the
 * name and an empty icon to the default one.
 *
 * @returns {void}
 */
function submit() {
  if (props.submitting) {
    return;
  }

  const name = form.name.trim();
  const group = form.group.trim();
  const effectiveGroup = group || name;
  const next = {};
  if (!name) {
    next.name = 'Name is required.';
  } else if (name.length > NAME_MAX_LENGTH) {
    next.name = `Use at most ${NAME_MAX_LENGTH} characters.`;
  }
  if (effectiveGroup.length > GROUP_MAX_LENGTH) {
    next.group = `Use at most ${GROUP_MAX_LENGTH} characters.`;
  }
  validationErrors.value = next;
  if (Object.keys(next).length > 0) {
    return;
  }

  emit('submit', {
    name,
    kind: form.kind,
    group: group || name,
    color: form.color,
    icon: form.icon.trim() || DEFAULT_ICON,
    essential: form.essential,
  });
}
</script>

<template>
  <Modal
    :open="open"
    :title="category ? 'Edit category' : 'New category'"
    size="md"
    @close="emit('close')"
  >
    <form class="category-form" data-form="category" @submit.prevent="submit">
      <div class="category-preview" data-category-preview aria-hidden="true">
        <span class="preview-badge" :style="previewStyle">
          <Icon :name="form.icon" :size="20" />
        </span>
        <span class="preview-text">
          <strong class="preview-name">{{ previewName }}</strong>
          <span class="preview-group muted">{{ previewGroup }}</span>
        </span>
      </div>

      <div class="form-grid">
        <TextInput
          v-model="form.name"
          label="Name"
          placeholder="Groceries"
          :error="fieldErrors.name ?? ''"
          required
        />
        <div class="field-block">
          <SelectInput
            v-model="form.kind"
            :entries="KIND_ENTRIES"
            label="Kind"
          />
          <p v-if="fieldErrors.kind" class="field-error" role="alert">
            {{ fieldErrors.kind }}
          </p>
        </div>
      </div>

      <div class="field-block">
        <label class="field-label" :for="groupInputId">Group</label>
        <input
          :id="groupInputId"
          v-model="form.group"
          class="group-input"
          type="text"
          :maxlength="GROUP_MAX_LENGTH"
          :list="groupListId"
          placeholder="Housing"
          :aria-invalid="fieldErrors.group ? 'true' : undefined"
          :aria-describedby="groupHintId"
          data-field="group"
        />
        <datalist :id="groupListId">
          <option
            v-for="group in groupSuggestions"
            :key="group"
            :value="group"
          ></option>
        </datalist>
        <p :id="groupHintId" class="field-hint">
          Optional. Categories that share a group are budgeted together; left
          empty, the category forms a group of its own.
        </p>
        <p v-if="fieldErrors.group" class="field-error" role="alert">
          {{ fieldErrors.group }}
        </p>
      </div>

      <fieldset class="field-block">
        <legend class="field-label">Color</legend>
        <div class="color-row" role="group" aria-label="Category color">
          <button
            v-for="color in colorOptions"
            :key="color"
            type="button"
            class="color-swatch"
            :class="{ 'is-selected': form.color === color }"
            :aria-label="`Color ${color}`"
            :aria-pressed="form.color === color"
            :data-color-option="color"
            :style="{ background: color }"
            @click="form.color = color"
          ></button>
          <span class="color-value numeric">{{ form.color }}</span>
        </div>
        <p v-if="fieldErrors.color" class="field-error" role="alert">
          {{ fieldErrors.color }}
        </p>
      </fieldset>

      <div class="field-block">
        <SelectInput v-model="form.icon" :entries="iconEntries" label="Icon" />
        <p class="field-hint">
          Optional. Shown next to the category in lists and pickers.
        </p>
        <p v-if="fieldErrors.icon" class="field-error" role="alert">
          {{ fieldErrors.icon }}
        </p>
      </div>

      <label v-if="form.kind === 'expense'" class="essential-toggle">
        <input v-model="form.essential" type="checkbox" />
        Essential expense
      </label>

      <div
        v-if="serverMessages.form.length > 0"
        class="form-error"
        role="alert"
        data-form-error
      >
        <p v-for="message in serverMessages.form" :key="message">
          {{ message }}
        </p>
      </div>
    </form>

    <template #footer>
      <Button variant="secondary" @click="emit('close')">Cancel</Button>
      <Button variant="primary" :disabled="submitting" @click="submit">
        {{ submitting ? 'Saving...' : 'Save' }}
      </Button>
    </template>
  </Modal>
</template>

<style scoped>
.category-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.category-preview {
  display: flex;
  gap: var(--space-3);
  align-items: center;
  min-width: 0;
  padding: var(--space-3);
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-s);
}

.preview-badge {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
}

.preview-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.preview-name,
.preview-group {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.preview-group {
  font-size: 12px;
}

.form-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr));
  gap: var(--space-3);
}

.form-grid > * {
  min-width: 0;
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

.field-hint {
  color: var(--text-muted);
  font-size: 12px;
}

.field-error,
.form-error {
  color: var(--danger);
  font-size: 12px;
}

.group-input {
  width: 100%;
}

.color-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.color-swatch {
  width: 28px;
  height: 28px;
  border: 2px solid transparent;
  border-radius: 50%;
  box-shadow: inset 0 0 0 2px var(--surface);
  transition:
    transform var(--transition-fast),
    border-color var(--transition-fast);
}

.color-swatch:hover {
  transform: scale(1.05);
}

.color-swatch.is-selected {
  border-color: var(--text);
}

.color-swatch:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.color-value {
  color: var(--text-muted);
  font-size: 12px;
}
</style>
