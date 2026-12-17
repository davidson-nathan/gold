<script setup>
import { useMoney } from '../../composables/useMoney.js';
import { useDate } from '../../composables/useDate.js';
import Badge from '../ui/Badge.vue';
import Card from '../ui/Card.vue';
import Icon from '../ui/Icon.vue';

/**
 * PaycheckList props.
 *
 * @typedef {Object} PaycheckListProps
 * @property {Array<object>} [items] posted income transactions of the month
 * @property {boolean} [loading] whether the transactions are still loading
 */

/** @type {PaycheckListProps} */
defineProps({
  items: { type: Array, default: () => [] },
  loading: { type: Boolean, default: false },
});

const { money } = useMoney();
const { formatDate } = useDate();
</script>

<template>
  <Card
    title="Paychecks"
    subtitle="Income posted this month, in its native currency."
    :data-loading="loading ? 'true' : undefined"
  >
    <div class="list-header">
      <RouterLink
        class="record-link"
        :to="{ path: '/transactions/new', query: { kind: 'income' } }"
      >
        <Icon name="plus" :size="16" />
        Record income
      </RouterLink>
    </div>

    <ul v-if="items.length > 0" class="paycheck-list">
      <li
        v-for="item in items"
        :key="item.id"
        class="paycheck-row"
        :data-paycheck-id="item.id"
      >
        <span class="paycheck-icon" aria-hidden="true">
          <Icon name="banknote" :size="16" />
        </span>
        <span class="paycheck-info">
          <span class="paycheck-payee">{{ item.payee || 'Income' }}</span>
          <span class="paycheck-date muted">{{ formatDate(item.date) }}</span>
        </span>
        <Badge v-if="item.recurringId" tone="info">Recurring</Badge>
        <span class="paycheck-amount numeric">
          {{ money(item.amount, item.currency) }}
        </span>
      </li>
    </ul>
    <p v-else class="muted">No income posted this month.</p>
  </Card>
</template>

<style scoped>
.list-header {
  display: flex;
  justify-content: flex-end;
  margin-bottom: var(--space-2);
}

.record-link {
  display: inline-flex;
  gap: var(--space-2);
  align-items: center;
  padding: 6px var(--space-3);
  font-size: 12px;
  font-weight: 600;
  color: var(--text);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-s);
  transition:
    border-color var(--transition-fast),
    background-color var(--transition-fast);
}

.record-link:hover {
  text-decoration: none;
  border-color: var(--text-muted);
}

.record-link:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.paycheck-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}

.paycheck-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
  padding: var(--space-2);
  border-radius: var(--radius-s);
}

.paycheck-row:hover {
  background: var(--surface-2);
}

.paycheck-icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  color: var(--income);
  background: color-mix(in srgb, var(--income) 14%, transparent);
  border-radius: 50%;
}

.paycheck-info {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.paycheck-payee {
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.paycheck-date {
  font-size: 12px;
}

.paycheck-amount {
  font-weight: 600;
  white-space: nowrap;
}
</style>
