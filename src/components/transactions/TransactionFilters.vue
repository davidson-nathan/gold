<script setup>
import { computed, ref, watch } from 'vue';
import AmountInput from '../ui/AmountInput.vue';
import Button from '../ui/Button.vue';
import DateInput from '../ui/DateInput.vue';
import Icon from '../ui/Icon.vue';
import SearchInput from '../ui/SearchInput.vue';
import SelectInput from '../ui/SelectInput.vue';
import TextInput from '../ui/TextInput.vue';

/**
 * TransactionFilters props.
 *
 * @typedef {Object} TransactionFiltersProps
 * @property {object} [filters] current filter values
 * @property {Array<object>} [accounts] accounts available for the account filter
 * @property {Array<object>} [categories] categories available for the category filter
 * @property {string} [baseCurrency] currency used by the amount range fields
 */

/** @type {TransactionFiltersProps} */
const props = defineProps({
  filters: { type: Object, default: () => ({}) },
  accounts: { type: Array, default: () => [] },
  categories: { type: Array, default: () => [] },
  baseCurrency: { type: String, default: 'USD' },
});

/**
 * Emits one partial filter change, or a reset with no payload.
 *
 * @type {(event: 'change', payload: object) => void}
 */
const emit = defineEmits(['change', 'reset']);

const PRESETS = Object.freeze([
  { id: 'all', label: 'All dates' },
  { id: 'this-month', label: 'This month' },
  { id: 'last-month', label: 'Last month' },
  { id: 'last-3-months', label: 'Last 3 months' },
  { id: 'this-year', label: 'This year' },
  { id: 'custom', label: 'Custom range' },
]);

const KIND_OPTIONS = Object.freeze([
  { id: 'income', label: 'Income' },
  { id: 'expense', label: 'Expense' },
  { id: 'transfer', label: 'Transfer' },
]);

const STATUS_OPTIONS = Object.freeze([
  { id: 'cleared', label: 'Cleared' },
  { id: 'pending', label: 'Pending' },
]);

const PAYMENT_METHOD_OPTIONS = Object.freeze([
  { id: 'debit', label: 'Debit card' },
  { id: 'direct_debit', label: 'Direct debit' },
  { id: 'cash', label: 'Cash' },
  { id: 'credit', label: 'Credit' },
  { id: 'other', label: 'Other' },
]);

const accountEntries = computed(() =>
  props.accounts.map((account) => ({
    id: account.id,
    label: `${account.name} (${account.currency})`,
  })),
);

/**
 * Archived categories are left out, except the one the filter currently
 * selects so the select keeps showing it.
 */
const categoryEntries = computed(() => {
  const selected = props.filters.categoryId;
  const entries = props.categories
    .filter((category) => !category.archived || category.id === selected)
    .map((category) => ({
      id: category.id,
      label: `${category.name} (${category.kind})`,
    }));
  return selected === 'uncategorized'
    ? [{ id: 'uncategorized', label: 'Uncategorized' }, ...entries]
    : entries;
});

const advancedCount = computed(
  () =>
    ['paymentMethod', 'tag', 'min', 'max'].filter(
      (key) => props.filters[key] !== undefined && props.filters[key] !== '',
    ).length,
);
const advancedOpen = ref(advancedCount.value > 0);
watch(advancedCount, (count) => {
  if (count > 0) advancedOpen.value = true;
});

const preset = computed(() => props.filters.preset || 'all');

/**
 * @param {unknown} value raw filter amount
 * @returns {number|null} the minor-unit amount, or null
 */
function amountValue(value) {
  if (value === '' || value === undefined || value === null) {
    return null;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * @param {string} key filter name
 * @param {unknown} value new value
 * @returns {void}
 */
function change(key, value) {
  emit('change', { [key]: value === null ? '' : value });
}

/**
 * Applies a date preset; a custom range only switches the preset and keeps
 * the visible range fields.
 *
 * @param {string} value preset id
 * @returns {void}
 */
function changePreset(value) {
  emit('change', { preset: value });
}

/**
 * @param {number|null} minor parsed minor-unit amount
 * @returns {void}
 */
function changeMin(minor) {
  change('min', minor === null ? '' : String(minor));
}

/**
 * @param {number|null} minor parsed minor-unit amount
 * @returns {void}
 */
function changeMax(minor) {
  change('max', minor === null ? '' : String(minor));
}
</script>

<template>
  <section class="filters" aria-label="Transaction filters">
    <div class="filters-row">
      <div class="filter filter-search">
        <SearchInput
          :model-value="filters.q || ''"
          label="Search transactions"
          placeholder="Search payee or note"
          @update:model-value="change('q', $event)"
        />
      </div>

      <div class="filter">
        <SelectInput
          :model-value="filters.accountId || ''"
          :entries="accountEntries"
          label="Account"
          placeholder="All accounts"
          @update:model-value="change('accountId', $event)"
        />
      </div>

      <div class="filter">
        <SelectInput
          :model-value="filters.categoryId || ''"
          :entries="categoryEntries"
          label="Category"
          placeholder="All categories"
          @update:model-value="change('categoryId', $event)"
        />
      </div>

      <div v-if="filters.group" class="filter">
        <SelectInput
          :model-value="filters.group"
          :entries="[{ id: filters.group, label: filters.group }]"
          label="Group"
          placeholder="All groups"
          @update:model-value="change('group', $event)"
        />
      </div>
      <div class="filter">
        <SelectInput
          :model-value="filters.kind || ''"
          :entries="KIND_OPTIONS"
          label="Kind"
          placeholder="All kinds"
          @update:model-value="change('kind', $event)"
        />
      </div>

      <div class="filter">
        <SelectInput
          :model-value="filters.status || ''"
          :entries="STATUS_OPTIONS"
          label="Status"
          placeholder="Any status"
          @update:model-value="change('status', $event)"
        />
      </div>
    </div>

    <div class="filters-row">
      <div class="filter filter-preset">
        <SelectInput
          :model-value="preset"
          :entries="PRESETS"
          label="Date range"
          @update:model-value="changePreset"
        />
      </div>

      <div v-if="preset === 'custom'" class="filter">
        <DateInput
          :model-value="filters.from || ''"
          label="From"
          @update:model-value="change('from', $event)"
        />
      </div>

      <div v-if="preset === 'custom'" class="filter">
        <DateInput
          :model-value="filters.to || ''"
          label="To"
          @update:model-value="change('to', $event)"
        />
      </div>

      <Button class="filters-reset" variant="ghost" @click="emit('reset')">
        <Icon name="x" :size="16" />
        Clear filters
      </Button>
    </div>
    <details
      class="advanced-filters"
      :open="advancedOpen"
      @toggle="advancedOpen = $event.target.open"
    >
      <summary>
        More filters{{ advancedCount ? ` (${advancedCount} active)` : '' }}
      </summary>
      <div class="filters-row">
        <div class="filter">
          <SelectInput
            :model-value="filters.paymentMethod || ''"
            :entries="PAYMENT_METHOD_OPTIONS"
            label="Payment method"
            placeholder="Any method"
            @update:model-value="change('paymentMethod', $event)"
          />
        </div>

        <div class="filter filter-tag">
          <TextInput
            :model-value="filters.tag || ''"
            label="Tag"
            placeholder="Any tag"
            @update:model-value="change('tag', $event)"
          />
        </div>
        <div class="filter filter-amount">
          <AmountInput
            :model-value="amountValue(filters.min)"
            :currency="baseCurrency"
            label="Min amount"
            @update:model-value="changeMin"
          />
        </div>

        <div class="filter filter-amount">
          <AmountInput
            :model-value="amountValue(filters.max)"
            :currency="baseCurrency"
            label="Max amount"
            @update:model-value="changeMax"
          />
        </div>
      </div>
    </details>
  </section>
</template>

<style scoped>
.filters {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-4);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}

.advanced-filters summary {
  width: fit-content;
  color: var(--text-muted);
  cursor: pointer;
  font-weight: 600;
}

.advanced-filters[open] summary {
  margin-bottom: var(--space-3);
}

.filters-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: flex-end;
}

.filter {
  min-width: min(150px, 100%);
  max-width: 100%;
  flex: 1 1 150px;
}

.filter-search {
  flex: 2 1 240px;
}

.filter-amount {
  max-width: 180px;
}

.filter-tag {
  max-width: 180px;
}

.filters-reset {
  max-width: 100%;
  flex: 0 1 auto;
  margin-left: auto;
}
</style>
