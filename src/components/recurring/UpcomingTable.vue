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
 * One upcoming occurrence of a recurring rule.
 *
 * @typedef {Object} UpcomingItem
 * @property {string} ruleId recurring rule id
 * @property {string} name rule name
 * @property {string} type rule type
 * @property {string} date occurrence date
 * @property {number} daysUntil whole days from today
 * @property {number} amount native amount, minor units
 * @property {string} currency currency of the amount
 * @property {boolean} [variable] whether the amount changes per occurrence
 * @property {string} [accountId] account the occurrence moves money from
 */

/**
 * UpcomingTable props.
 *
 * @typedef {Object} UpcomingTableProps
 * @property {UpcomingItem[]} [items] occurrences of the next 30 days
 * @property {Array<object>} [rules] recurring rules, used by the row menu
 * @property {Array<object>} [accounts] accounts for the row subtitle
 * @property {boolean} [loading] whether the occurrences are being fetched
 */

/** @type {UpcomingTableProps} */
const props = defineProps({
  items: { type: Array, default: () => [] },
  rules: { type: Array, default: () => [] },
  accounts: { type: Array, default: () => [] },
  loading: { type: Boolean, default: false },
});

/**
 * Emits the row actions.
 *
 * @type {(event: 'post', payload: UpcomingItem) => void
 *   | (event: 'skip', payload: string) => void
 *   | (event: 'toggle'|'edit'|'remove', payload: object) => void
 *   | (event: 'create', payload?: void) => void}
 */
const emit = defineEmits([
  'post',
  'skip',
  'toggle',
  'edit',
  'remove',
  'create',
]);

const { money } = useMoney();
const { formatDate, today, addDays } = useDate();

/**
 * @param {number} days whole days from today
 * @returns {string} short relative label
 */
function daysLabel(days) {
  if (days <= 0) {
    return 'Today';
  }
  if (days === 1) {
    return 'Tomorrow';
  }
  return `in ${days} days`;
}

/**
 * @param {number} days whole days from today
 * @returns {'warning'|'neutral'} badge tone, warning when due within three days
 */
function badgeTone(days) {
  return days <= 3 ? 'warning' : 'neutral';
}

/**
 * @param {string} id account id
 * @returns {string} account name, or a neutral fallback
 */
function accountName(id) {
  return props.accounts.find((account) => account.id === id)?.name ?? 'Account';
}

/**
 * @param {UpcomingItem} item upcoming occurrence
 * @returns {object|null} the rule behind the occurrence
 */
function ruleFor(item) {
  return props.rules.find((rule) => rule.id === item.ruleId) ?? null;
}

/**
 * Row menu entries of one occurrence, reflecting the rule's active state.
 *
 * @param {UpcomingItem} item upcoming occurrence
 * @returns {Array<{ id: string, label: string, icon: string, danger?: boolean }>} entries
 */
function menuFor(item) {
  const rule = ruleFor(item);
  return [
    {
      id: 'toggle',
      label: rule?.active ? 'Pause' : 'Resume',
      icon: 'refresh-cw',
    },
    { id: 'edit', label: 'Edit', icon: 'pencil' },
    { id: 'remove', label: 'Delete', icon: 'trash-2', danger: true },
  ];
}

/**
 * Forwards a row menu choice with the rule it belongs to.
 *
 * @param {UpcomingItem} item upcoming occurrence
 * @param {string} action chosen entry id
 * @returns {void}
 */
function onMenu(item, action) {
  const rule = ruleFor(item);
  if (!rule) {
    return;
  }
  if (action === 'toggle' || action === 'edit' || action === 'remove') {
    emit(action, rule);
  }
}

/**
 * Occurrences grouped in seven day buckets from today, each labelled with
 * its week and date range.
 */
const groups = computed(() => {
  const start = today();
  const buckets = new Map();
  for (const item of props.items) {
    const index = Math.max(0, Math.floor(item.daysUntil / 7));
    if (!buckets.has(index)) {
      buckets.set(index, []);
    }
    buckets.get(index).push(item);
  }
  return [...buckets.entries()]
    .sort(([left], [right]) => left - right)
    .map(([index, entries]) => ({
      index,
      label:
        index === 0
          ? 'This week'
          : index === 1
            ? 'Next week'
            : `In ${index} weeks`,
      range: `${formatDate(addDays(start, index * 7))} - ${formatDate(
        addDays(start, index * 7 + 6),
      )}`,
      items: entries,
    }));
});
</script>

<template>
  <section
    class="upcoming"
    data-recurring-table="upcoming"
    :data-loading="loading ? 'true' : undefined"
  >
    <EmptyState
      v-if="!loading && items.length === 0"
      icon="calendar"
      title="Nothing due in the next 30 days"
      description="Bills, subscriptions, income and transfers due soon appear here, grouped by week."
    >
      <template #action>
        <Button variant="primary" @click="emit('create')">
          <Icon name="plus" :size="16" />
          Add a rule
        </Button>
      </template>
    </EmptyState>

    <div v-else class="week-groups">
      <section
        v-for="group in groups"
        :key="group.index"
        class="week-group"
        :data-week="group.index"
      >
        <header class="week-header">
          <h3>{{ group.label }}</h3>
          <span class="muted">{{ group.range }}</span>
        </header>
        <ul class="upcoming-list">
          <li
            v-for="(item, index) in group.items"
            :key="`${item.ruleId}-${item.date}-${index}`"
            class="upcoming-row"
            :data-upcoming-rule="item.ruleId"
          >
            <div class="upcoming-info">
              <span class="upcoming-name">{{ item.name }}</span>
              <span class="upcoming-meta muted">
                {{ formatDate(item.date) }} &middot;
                {{ accountName(item.accountId) }}
              </span>
            </div>
            <Badge v-if="item.variable" tone="info">Variable</Badge>
            <Badge :tone="badgeTone(item.daysUntil)">
              {{ daysLabel(item.daysUntil) }}
            </Badge>
            <span class="upcoming-amount numeric">
              {{ money(item.amount, item.currency) }}
            </span>
            <div class="upcoming-actions">
              <Button
                size="sm"
                variant="secondary"
                :aria-label="`Mark ${item.name} paid`"
                @click="emit('post', item)"
              >
                Mark paid
              </Button>
              <Button
                size="sm"
                variant="ghost"
                :aria-label="`Skip ${item.name}`"
                @click="emit('skip', item.ruleId)"
              >
                Skip
              </Button>
              <DropdownMenu
                :items="menuFor(item)"
                :label="`Actions for ${item.name}`"
                @select="onMenu(item, $event)"
              >
                <template #trigger>
                  <Icon name="ellipsis-vertical" :size="16" />
                </template>
              </DropdownMenu>
            </div>
          </li>
        </ul>
      </section>
    </div>
  </section>
</template>

<style scoped>
.upcoming {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.week-groups {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.week-group {
  padding: var(--space-3) var(--space-4);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}

.week-header {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: baseline;
  justify-content: space-between;
  padding-bottom: var(--space-2);
  border-bottom: 1px solid var(--border);
}

.upcoming-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: 0;
  margin: var(--space-2) 0 0;
  list-style: none;
}

.upcoming-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  align-items: center;
  padding: var(--space-2);
  border-radius: var(--radius-s);
  transition: background-color var(--transition-fast);
}

.upcoming-row:hover {
  background: var(--surface-2);
}

.upcoming-info {
  display: flex;
  flex: 1 1 180px;
  flex-direction: column;
  min-width: 0;
}

.upcoming-name {
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.upcoming-meta {
  font-size: 12px;
}

.upcoming-amount {
  font-weight: 600;
  white-space: nowrap;
}

.upcoming-actions {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  margin-left: auto;
}
</style>
