<script setup>
import { computed } from 'vue';
import { useDate } from '../../composables/useDate.js';
import { useMoney } from '../../composables/useMoney.js';
import Badge from '../ui/Badge.vue';
import Button from '../ui/Button.vue';
import DropdownMenu from '../ui/DropdownMenu.vue';
import EmptyState from '../ui/EmptyState.vue';
import Icon from '../ui/Icon.vue';

/**
 * BillTable props.
 *
 * @typedef {Object} BillTableProps
 * @property {Array<object>} [rules] bill rules from the API
 * @property {Array<object>} [transactions] posted transactions of the month
 * @property {Array<object>} [accounts] accounts for the account column
 * @property {string} [month] month in the YYYY-MM form
 * @property {boolean} [loading] whether the data is being fetched
 */

/** @type {BillTableProps} */
const props = defineProps({
  rules: { type: Array, default: () => [] },
  transactions: { type: Array, default: () => [] },
  accounts: { type: Array, default: () => [] },
  month: { type: String, default: '' },
  loading: { type: Boolean, default: false },
});

/**
 * Emits the row and empty-state actions.
 *
 * @type {(event: 'toggle'|'skip'|'edit'|'remove', payload: object) => void
 *   | (event: 'create', payload?: void) => void}
 */
const emit = defineEmits(['toggle', 'skip', 'edit', 'remove', 'create']);

const { money } = useMoney();
const {
  addDays,
  addMonths,
  daysInMonth,
  diffDays,
  formatDate,
  monthLabel,
  monthOf,
  monthRange,
} = useDate();

/**
 * @param {number} value day of month
 * @returns {string} two digit day
 */
function pad(value) {
  return String(value).padStart(2, '0');
}

/**
 * @param {string} month month in the YYYY-MM form
 * @param {number} day requested day of month
 * @returns {string} the day clamped to the month length
 */
function clampedDate(month, day) {
  return `${month}-${pad(Math.min(day, daysInMonth(month)))}`;
}

/**
 * First occurrence strictly after a date, mirroring the schedule rules of
 * the recurring engine: fixed day steps for weekly rules, the month days for
 * semimonthly ones and the anchored day of month (clamped) for the rest.
 *
 * @param {{ frequency: string, startDate: string, dayOfMonth?: number,
 *   secondDayOfMonth?: number|null }} rule schedule fields
 * @param {string} after calendar date
 * @returns {string|null} the next occurrence, or null when none follows
 */
function nextOccurrence(rule, after) {
  const { frequency, startDate } = rule;

  if (frequency === 'once') {
    return startDate > after ? startDate : null;
  }

  if (frequency === 'weekly' || frequency === 'biweekly') {
    const step = frequency === 'weekly' ? 7 : 14;
    if (after < startDate) {
      return startDate;
    }
    const steps = Math.floor(diffDays(after, startDate) / step) + 1;
    return addDays(startDate, steps * step);
  }

  if (frequency === 'semimonthly') {
    const days = [
      ...new Set(
        [rule.dayOfMonth, rule.secondDayOfMonth].filter(
          (day) => Number.isInteger(day) && day > 0,
        ),
      ),
    ].sort((left, right) => left - right);
    let month = monthOf(after);
    for (let index = 0; index < 24; index += 1) {
      const candidate = days
        .map((day) => clampedDate(month, day))
        .filter((date) => date >= startDate && date > after)
        .sort()[0];
      if (candidate) {
        return candidate;
      }
      month = monthOf(addMonths(`${month}-01`, 1));
    }
    return null;
  }

  const stepMonths =
    frequency === 'quarterly' ? 3 : frequency === 'yearly' ? 12 : 1;
  let month = monthOf(after);
  for (let index = 0; index < 60; index += 1) {
    const monthsApart =
      (Number(month.slice(0, 4)) - Number(startDate.slice(0, 4))) * 12 +
      (Number(month.slice(5, 7)) - Number(startDate.slice(5, 7)));
    const candidate = clampedDate(month, rule.dayOfMonth ?? 1);
    if (
      monthsApart >= 0 &&
      monthsApart % stepMonths === 0 &&
      candidate >= startDate &&
      candidate > after
    ) {
      return candidate;
    }
    month = monthOf(addMonths(`${month}-01`, 1));
  }
  return null;
}

/**
 * Occurrence dates of a rule inside one month, bounded by its end date.
 *
 * @param {object} rule recurring rule
 * @param {string} month month in the YYYY-MM form
 * @returns {string[]} date strings in ascending order
 */
function occurrencesInMonth(rule, month) {
  if (!month) {
    return [];
  }
  const { start, end } = monthRange(month);
  const limit = rule.endDate && rule.endDate < end ? rule.endDate : end;
  const dates = [];
  let cursor = nextOccurrence(rule, addDays(start, -1));
  let guard = 0;
  while (cursor && cursor <= limit && guard < 40) {
    dates.push(cursor);
    cursor = nextOccurrence(rule, cursor);
    guard += 1;
  }
  return dates;
}

/**
 * @param {string} id account id
 * @returns {string} account name, or a neutral fallback
 */
function accountName(id) {
  return props.accounts.find((account) => account.id === id)?.name ?? 'Account';
}

/**
 * Per-rule comparison of the amount due in the month and the amount already
 * posted by transactions carrying the rule id.
 */
const rows = computed(() =>
  props.rules.map((rule) => {
    const dueDates =
      rule.active === false ? [] : occurrencesInMonth(rule, props.month);
    const estimated = dueDates.length * rule.amount;
    const posted = props.transactions
      .filter((transaction) => transaction.recurringId === rule.id)
      .reduce((sum, transaction) => sum + transaction.amount, 0);
    return { rule, dueCount: dueDates.length, estimated, posted };
  }),
);

/**
 * Estimated and posted sums per currency, because native amounts of two
 * currencies are never added together in the renderer.
 */
const totals = computed(() => {
  const byCurrency = new Map();
  for (const row of rows.value) {
    const currency = row.rule.currency;
    const entry = byCurrency.get(currency) ?? {
      currency,
      estimated: 0,
      posted: 0,
    };
    entry.estimated += row.estimated;
    entry.posted += row.posted;
    byCurrency.set(currency, entry);
  }
  return [...byCurrency.values()];
});

/**
 * @param {object} rule recurring rule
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

/**
 * @param {object} rule recurring rule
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
    class="bills"
    data-recurring-table="bills"
    :data-loading="loading ? 'true' : undefined"
  >
    <EmptyState
      v-if="!loading && rules.length === 0"
      icon="receipt-text"
      title="No bills yet"
      description="Add a recurring bill to compare what is due this month with what was already paid."
    >
      <template #action>
        <Button variant="primary" @click="emit('create')">
          <Icon name="plus" :size="16" />
          Add bill
        </Button>
      </template>
    </EmptyState>

    <div v-else class="table-scroll compact-table-wide" data-hscroll>
      <header class="bills-header">
        <h3>Estimated versus posted</h3>
        <span class="muted">{{ month ? monthLabel(month) : '' }}</span>
      </header>
      <table>
        <caption class="sr-only">
          Bills of the month with the estimated and posted amounts
        </caption>
        <thead>
          <tr>
            <th scope="col">Bill</th>
            <th scope="col">Account</th>
            <th scope="col">Next due</th>
            <th scope="col">Due this month</th>
            <th scope="col">Estimated</th>
            <th scope="col">Posted</th>
            <th scope="col"><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in rows"
            :key="row.rule.id"
            :data-bill-id="row.rule.id"
          >
            <td>
              <span class="name-cell">
                {{ row.rule.name }}
                <Badge v-if="row.rule.variable" tone="info">Variable</Badge>
                <Badge v-if="!row.rule.active" tone="neutral">Paused</Badge>
              </span>
            </td>
            <td data-label="Account">{{ accountName(row.rule.accountId) }}</td>
            <td data-label="Next due">
              {{ row.rule.nextDue ? formatDate(row.rule.nextDue) : '-' }}
            </td>
            <td class="numeric" data-label="Due this month">
              {{ row.dueCount }}
            </td>
            <td class="numeric" data-label="Estimated">
              {{ money(row.estimated, row.rule.currency) }}
            </td>
            <td class="numeric" data-label="Posted">
              {{ money(row.posted, row.rule.currency) }}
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
        <tfoot v-if="totals.length > 0">
          <tr v-for="total in totals" :key="total.currency" class="total-row">
            <th scope="row" colspan="3">Total {{ total.currency }}</th>
            <td />
            <td class="numeric" data-label="Estimated">
              {{ money(total.estimated, total.currency) }}
            </td>
            <td class="numeric" data-label="Posted">
              {{ money(total.posted, total.currency) }}
            </td>
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  </section>
</template>

<style scoped>
.bills {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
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

.bills-header {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: baseline;
  justify-content: space-between;
  padding: var(--space-4) var(--space-5);
  border-bottom: 1px solid var(--border);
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

.total-row {
  background: var(--surface-2);
  font-weight: 600;
}
</style>
