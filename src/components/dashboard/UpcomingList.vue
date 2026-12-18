<script setup>
import { useDate } from '../../composables/useDate.js';
import { useMoney } from '../../composables/useMoney.js';
import Badge from '../ui/Badge.vue';
import Button from '../ui/Button.vue';
import Card from '../ui/Card.vue';
import EmptyState from '../ui/EmptyState.vue';

/**
 * Upcoming bills for the next two weeks with Mark paid and Skip actions.
 *
 * The list is presentational: it emits the rule id and the dashboard view
 * performs the API call, the reload and the toast.
 *
 * @typedef {Object} UpcomingItem
 * @property {string} ruleId recurring rule id
 * @property {string} name rule name
 * @property {string} type rule type
 * @property {string} date next occurrence date
 * @property {number} daysUntil whole days from today
 * @property {number} amount native amount, minor units
 * @property {string} currency currency of the amount
 *
 * @typedef {Object} UpcomingListProps
 * @property {UpcomingItem[]} [items] upcoming occurrences
 */

/** @type {UpcomingListProps} */
defineProps({
  items: { type: Array, default: () => [] },
});

/**
 * Emits the chosen action for one rule.
 *
 * @type {(event: 'post'|'skip', ruleId: string) => void}
 */
defineEmits(['post', 'skip']);

const { money } = useMoney();
const { formatDate } = useDate();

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
</script>

<template>
  <Card title="Upcoming bills" subtitle="Next 14 days">
    <EmptyState
      v-if="items.length === 0"
      icon="calendar"
      title="No upcoming bills"
      description="Recurring bills due in the next two weeks appear here."
    >
      <template #action>
        <a class="link-button" href="#/recurring">Manage recurring</a>
      </template>
    </EmptyState>
    <ul v-else class="upcoming-list">
      <li
        v-for="(item, index) in items"
        :key="`${item.ruleId}-${item.date}-${index}`"
        class="upcoming-row"
      >
        <div class="upcoming-info">
          <span class="upcoming-name">{{ item.name }}</span>
          <span class="upcoming-meta muted">{{ formatDate(item.date) }}</span>
        </div>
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
            data-action="mark-paid"
            :aria-label="`Mark ${item.name} paid`"
            @click="$emit('post', item.ruleId)"
          >
            Mark paid
          </Button>
          <Button
            size="sm"
            variant="ghost"
            data-action="skip"
            :aria-label="`Skip ${item.name}`"
            @click="$emit('skip', item.ruleId)"
          >
            Skip
          </Button>
        </div>
      </li>
    </ul>
  </Card>
</template>

<style scoped>
.upcoming-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: 0;
  margin: 0;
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
  flex: 1 1 160px;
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
  margin-left: auto;
}

@media (max-width: 1160px) {
  .upcoming-info {
    max-width: 100%;
    min-width: min(160px, 100%);
  }

  .upcoming-row > :not(.upcoming-actions) {
    min-width: 0;
    max-width: 100%;
  }

  .upcoming-amount {
    min-width: 0;
    overflow-wrap: anywhere;
    white-space: normal;
  }

  .upcoming-actions {
    flex: 1 1 100%;
    flex-wrap: wrap;
    min-width: 0;
    margin-left: 0;
    justify-content: flex-end;
  }
}

.link-button {
  font-weight: 600;
}
</style>
