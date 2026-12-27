<script setup>
import { computed } from 'vue';
import { useMoney } from '../../composables/useMoney.js';
import Button from '../ui/Button.vue';
import EmptyState from '../ui/EmptyState.vue';
import GoalCard from './GoalCard.vue';
import Icon from '../ui/Icon.vue';
import StatCard from '../ui/StatCard.vue';

const props = defineProps({
  goals: { type: Array, default: () => [] },
  baseCurrency: { type: String, default: 'USD' },
  focusId: { type: String, default: '' },
  loading: { type: Boolean, default: false },
});

const emit = defineEmits([
  'create',
  'create-reserve',
  'reserve',
  'edit',
  'archive',
  'contribute',
  'remove',
  'export-goals',
  'export-contributions',
]);
const { money } = useMoney();
const activeGoals = computed(() =>
  props.goals.filter((goal) => !goal.archived),
);
const archivedGoals = computed(() =>
  props.goals.filter((goal) => goal.archived),
);
const totalSaved = computed(() =>
  activeGoals.value.reduce((sum, goal) => sum + (goal.savedBase ?? 0), 0),
);
const achievedCount = computed(
  () => activeGoals.value.filter((goal) => goal.status === 'achieved').length,
);
</script>

<template>
  <section class="savings-section" aria-label="Savings goals">
    <div class="section-actions">
      <Button variant="secondary" @click="emit('export-goals')">
        <Icon name="download" :size="16" />
        Export CSV
      </Button>
      <Button variant="secondary" @click="emit('export-contributions')">
        <Icon name="download" :size="16" />
        Export contributions CSV
      </Button>
      <Button variant="secondary" @click="emit('create-reserve')">
        Create reserve
      </Button>
      <Button variant="primary" @click="emit('create')">
        <Icon name="plus" :size="16" />
        New goal
      </Button>
    </div>
    <div class="summary-strip">
      <StatCard
        label="Total saved"
        :value="money(totalSaved, baseCurrency)"
        hint="Across active goals, in the base currency"
        icon="piggy-bank"
        data-summary="total-saved"
      />
      <StatCard
        label="Active goals"
        :value="String(activeGoals.length)"
        icon="target"
        data-summary="active-goals"
      />
      <StatCard
        label="Achieved"
        :value="String(achievedCount)"
        icon="circle-check"
        data-summary="achieved"
      />
    </div>
    <EmptyState
      v-if="!loading && goals.length === 0"
      icon="target"
      title="No goals yet"
      description="Set a savings target and track the progress toward it."
    >
      <template #action>
        <Button variant="primary" @click="emit('create')">
          <Icon name="plus" :size="16" />
          Add first goal
        </Button>
      </template>
    </EmptyState>
    <template v-else>
      <div v-if="activeGoals.length" class="goal-grid">
        <div v-for="goal in activeGoals" :key="goal.id">
          <GoalCard
            :goal="goal"
            :base-currency="baseCurrency"
            :highlighted="focusId === goal.id"
            @reserve="emit('reserve', $event)"
            @edit="emit('edit', $event)"
            @archive="emit('archive', $event)"
            @contribute="emit('contribute', $event)"
            @remove="emit('remove', $event)"
          />
          <RouterLink
            :to="{
              path: '/reports',
              query: { tab: 'scenarios', kind: 'savings', source: goal.id },
            }"
          >
            Preview savings scenario
          </RouterLink>
        </div>
      </div>
      <p v-else-if="!loading" class="muted">
        Every goal is archived. Unarchive one to track it again.
      </p>
      <section
        v-if="archivedGoals.length"
        class="archived-section"
        aria-label="Archived goals"
      >
        <h3>Archived ({{ archivedGoals.length }})</h3>
        <ul class="archived-list">
          <li
            v-for="goal in archivedGoals"
            :key="goal.id"
            class="archived-row"
            :data-archived-goal-id="goal.id"
          >
            <span class="archived-icon" :style="{ '--goal-color': goal.color }">
              <Icon :name="goal.icon" :size="16" />
            </span>
            <span class="archived-name">{{ goal.name }}</span>
            <span class="archived-amount muted numeric">
              {{ money(goal.saved, goal.currency) }} /
              {{ money(goal.targetAmount, goal.currency) }}
            </span>
            <Button
              variant="secondary"
              size="sm"
              :aria-label="`Unarchive ${goal.name}`"
              @click="emit('archive', goal)"
            >
              <Icon name="refresh-cw" :size="16" />
              Unarchive
            </Button>
            <Button
              variant="ghost"
              size="sm"
              :aria-label="`Delete ${goal.name}`"
              @click="emit('remove', goal)"
            >
              <Icon name="trash-2" :size="16" />
            </Button>
          </li>
        </ul>
      </section>
    </template>
  </section>
</template>

<style scoped>
.savings-section {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.section-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  justify-content: flex-end;
}

.summary-strip {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-3);
}

.goal-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr));
  gap: var(--space-3);
}

.archived-section {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}

.archived-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}

.archived-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  padding: var(--space-2);
  border-radius: var(--radius-s);
}

.archived-row:hover {
  background: var(--surface-2);
}

.archived-icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  color: var(--goal-color, var(--accent));
  background: color-mix(
    in srgb,
    var(--goal-color, var(--accent)) 14%,
    transparent
  );
  border-radius: 50%;
}

.archived-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.archived-amount {
  font-size: 12px;
  white-space: nowrap;
}

@media (max-width: 720px) {
  .summary-strip {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
