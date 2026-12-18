<script setup>
import { useMoney } from '../../composables/useMoney.js';
import Card from '../ui/Card.vue';
import EmptyState from '../ui/EmptyState.vue';
import ProgressBar from '../ui/ProgressBar.vue';

/**
 * Active goals with a progress bar and amounts in the goal's own currency.
 *
 * @typedef {Object} GoalItem
 * @property {string} id goal id
 * @property {string} name goal name
 * @property {string} currency currency of the goal
 * @property {number} targetAmount target amount, minor units
 * @property {number} saved amount saved, minor units
 * @property {number} progress saved over the target, four decimals
 * @property {string} [status] achieved, behind or on-track
 *
 * @typedef {Object} GoalsSnapshotProps
 * @property {GoalItem[]} [goals] non-archived goals
 */

/** @type {GoalsSnapshotProps} */
defineProps({
  goals: { type: Array, default: () => [] },
});

const { money } = useMoney();

/**
 * @param {GoalItem} goal goal entry
 * @returns {'income'|'warning'|'accent'} progress tone
 */
function goalTone(goal) {
  if (goal.status === 'achieved') {
    return 'income';
  }
  return goal.status === 'behind' ? 'warning' : 'accent';
}
</script>

<template>
  <Card title="Goals">
    <EmptyState
      v-if="goals.length === 0"
      icon="target"
      title="No goals yet"
      description="Create a goal to track progress toward it here."
    >
      <template #action>
        <a class="link-button" href="#/goals">Create a goal</a>
      </template>
    </EmptyState>
    <ul v-else class="goal-list">
      <li v-for="goal in goals" :key="goal.id" class="goal-row">
        <div class="goal-head">
          <span class="goal-name">{{ goal.name }}</span>
          <span class="goal-amount numeric">
            {{ money(goal.saved, goal.currency) }} /
            {{ money(goal.targetAmount, goal.currency) }}
          </span>
        </div>
        <ProgressBar
          :value="(goal.progress ?? 0) * 100"
          :tone="goalTone(goal)"
          :label="`${goal.name} progress`"
        />
      </li>
    </ul>
  </Card>
</template>

<style scoped>
.goal-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding: 0;
  margin: 0;
  list-style: none;
}

.goal-row {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.goal-head {
  display: flex;
  gap: var(--space-2);
  align-items: baseline;
  justify-content: space-between;
}

.goal-name {
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.goal-amount {
  color: var(--text-muted);
  font-size: 12px;
  white-space: nowrap;
}

@media (max-width: 1160px) {
  .goal-head,
  .goal-name {
    min-width: 0;
  }

  .goal-name {
    flex: 1 1 160px;
    min-width: min(160px, 100%);
  }

  .goal-amount {
    min-width: 0;
    overflow-wrap: anywhere;
    white-space: normal;
  }
}

.link-button {
  font-weight: 600;
}
</style>
