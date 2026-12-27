<script setup>
import { computed } from 'vue';
import { useDate } from '../../composables/useDate.js';
import { useMoney } from '../../composables/useMoney.js';
import Badge from '../ui/Badge.vue';
import Button from '../ui/Button.vue';
import DropdownMenu from '../ui/DropdownMenu.vue';
import EmptyState from '../ui/EmptyState.vue';
import Icon from '../ui/Icon.vue';
import StatCard from '../ui/StatCard.vue';

/**
 * SubscriptionTable props.
 *
 * @typedef {Object} SubscriptionTableProps
 * @property {Array<object>} [items] subscription rules from the API
 * @property {Array<object>} [accounts] accounts for the account column
 * @property {Array<object>} [categories] categories for the category column
 * @property {string} [baseCurrency] base currency of the summary cards
 * @property {boolean} [loading] whether the rules are being fetched
 */

/** @type {SubscriptionTableProps} */
const props = defineProps({
  items: { type: Array, default: () => [] },
  accounts: { type: Array, default: () => [] },
  categories: { type: Array, default: () => [] },
  baseCurrency: { type: String, default: 'USD' },
  loading: { type: Boolean, default: false },
});

/**
 * Emits the row and empty-state actions.
 *
 * @type {(event: 'toggle'|'skip'|'edit'|'remove', payload: object) => void
 *   | (event: 'create', payload?: void) => void}
 */
const emit = defineEmits(['toggle', 'skip', 'edit', 'remove', 'create']);

/** Plain-language description of each supported frequency. */
const CYCLE_LABELS = Object.freeze({
  once: 'One time',
  weekly: 'Weekly',
  biweekly: 'Every 2 weeks',
  monthly: 'Monthly',
  semimonthly: 'Twice a month',
  quarterly: 'Every 3 months',
  yearly: 'Yearly',
});

const { money } = useMoney();
const { formatDate } = useDate();

const activeItems = computed(() =>
  props.items.filter((rule) => rule.active !== false),
);

/**
 * Monthly subscription cost in the base currency, summed from the API
 * field so the renderer never converts.
 */
const monthlyBase = computed(() =>
  activeItems.value.reduce(
    (sum, rule) => sum + (rule.monthlyEquivalentBase ?? 0),
    0,
  ),
);

/** Yearly cost in the base currency, twelve times the monthly one. */
const yearlyBase = computed(() => monthlyBase.value * 12);

/**
 * @param {object} rule subscription rule
 * @returns {string} plain-language cycle
 */
function cycleLabel(rule) {
  if (rule.frequency === 'semimonthly' && rule.secondDayOfMonth) {
    return `Twice a month (${rule.dayOfMonth} and ${rule.secondDayOfMonth})`;
  }
  return CYCLE_LABELS[rule.frequency] ?? rule.frequency;
}

/**
 * @param {string} id account id
 * @returns {string} account name, or a neutral fallback
 */
function accountName(id) {
  return props.accounts.find((account) => account.id === id)?.name ?? 'Account';
}

/**
 * @param {string} id category id
 * @returns {string} category name, or a neutral fallback
 */
function categoryName(id) {
  return (
    props.categories.find((category) => category.id === id)?.name ??
    'Uncategorized'
  );
}

/**
 * Difference between the current amount and the last recorded history
 * amount; the history keeps the previous amount whenever the price changed.
 *
 * @param {object} rule subscription rule
 * @returns {{ direction: 'up'|'down', delta: number }|null} the change, or
 *   null when there is no previous amount or it equals the current one
 */
function priceChange(rule) {
  const previous = (rule.amountHistory ?? []).at(-1);
  if (!previous || previous.amount === rule.amount) {
    return null;
  }
  return {
    direction: rule.amount > previous.amount ? 'up' : 'down',
    delta: Math.abs(rule.amount - previous.amount),
  };
}

/**
 * @param {object} rule subscription rule
 * @returns {Array<{ id: string, label: string, icon: string, danger?: boolean }>} menu entries
 */
function menuFor(rule) {
  return [
    {
      id: 'toggle',
      label: rule.active ? 'Pause' : 'Resume',
      icon: rule.active ? 'circle-check' : 'refresh-cw',
    },
    { id: 'skip', label: 'Skip next', icon: 'clock' },
    { id: 'edit', label: 'Edit', icon: 'pencil' },
    { id: 'remove', label: 'Delete', icon: 'trash-2', danger: true },
  ];
}

/** Table rows with the price change resolved once per rule. */
const rows = computed(() =>
  props.items.map((rule) => ({ rule, change: priceChange(rule) })),
);

/**
 * @param {object} rule subscription rule
 * @param {string} action chosen menu entry id
 * @returns {void}
 */
function onMenu(rule, action) {
  if (['toggle', 'skip', 'edit', 'remove'].includes(action)) {
    emit(action, rule);
  }
}
</script>

<template>
  <section
    class="subscriptions"
    data-recurring-table="subscriptions"
    :data-loading="loading ? 'true' : undefined"
  >
    <div class="summary-grid">
      <StatCard
        label="Monthly cost"
        :value="money(monthlyBase, baseCurrency)"
        hint="Active subscriptions, in the base currency"
        icon="repeat"
        data-summary="subscriptions-monthly"
      />
      <StatCard
        label="Yearly cost"
        :value="money(yearlyBase, baseCurrency)"
        hint="Twelve times the monthly cost"
        icon="calendar"
        data-summary="subscriptions-yearly"
      />
    </div>

    <EmptyState
      v-if="!loading && items.length === 0"
      icon="repeat"
      title="No subscriptions yet"
      description="Add the services you pay for on a schedule to see their monthly and yearly cost."
    >
      <template #action>
        <Button variant="primary" @click="emit('create')">
          <Icon name="plus" :size="16" />
          Add subscription
        </Button>
      </template>
    </EmptyState>

    <div v-else class="table-scroll compact-table-wide" data-hscroll>
      <table>
        <caption class="sr-only">
          Subscriptions with their cycle, next due date and monthly cost
        </caption>
        <thead>
          <tr>
            <th scope="col">Name</th>
            <th scope="col">Amount</th>
            <th scope="col">Cycle</th>
            <th scope="col">Next due</th>
            <th scope="col">Category</th>
            <th scope="col">Account</th>
            <th scope="col">Per month</th>
            <th scope="col">Price change</th>
            <th scope="col"><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in rows"
            :key="row.rule.id"
            :data-subscription-id="row.rule.id"
          >
            <td>
              <span class="name-cell">
                {{ row.rule.name }}
                <Badge v-if="!row.rule.active" tone="neutral">Paused</Badge>
              </span>
            </td>
            <td class="numeric" data-label="Amount">
              {{ money(row.rule.amount, row.rule.currency) }}
            </td>
            <td data-label="Cycle">{{ cycleLabel(row.rule) }}</td>
            <td data-label="Next due">
              {{ row.rule.nextDue ? formatDate(row.rule.nextDue) : '-' }}
            </td>
            <td data-label="Category">
              {{ categoryName(row.rule.categoryId) }}
            </td>
            <td data-label="Account">{{ accountName(row.rule.accountId) }}</td>
            <td class="numeric" data-label="Per month">
              {{
                money(
                  row.rule.monthlyEquivalent ?? row.rule.amount,
                  row.rule.currency,
                )
              }}
            </td>
            <td data-label="Price change">
              <Badge
                v-if="row.change"
                :tone="row.change.direction === 'up' ? 'warning' : 'success'"
              >
                {{ row.change.direction === 'up' ? 'Up' : 'Down' }}
                {{ money(row.change.delta, row.rule.currency) }}
              </Badge>
              <span v-else class="muted">-</span>
            </td>
            <td class="action-cell" data-label="Actions">
              <DropdownMenu
                floating
                :items="menuFor(row.rule)"
                :label="`Actions for ${row.rule.name}`"
                @select="onMenu(row.rule, $event)"
              >
                <template #trigger>
                  <Icon name="ellipsis-vertical" :size="16" />
                </template>
              </DropdownMenu>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.subscriptions {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.summary-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-3);
}

.summary-grid > * {
  min-width: 0;
}

.table-scroll {
  position: relative;
  width: 100%;
  min-width: 0;
  overflow-x: auto;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}

.table-scroll table {
  width: 100%;
}

.name-cell {
  display: inline-flex;
  gap: var(--space-2);
  align-items: center;
  font-weight: 600;
}

.action-cell {
  width: 1%;
  white-space: nowrap;
}

@media (max-width: 584px) {
  .summary-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
