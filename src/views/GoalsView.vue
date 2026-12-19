<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import api from '../api/index.js';
import { useAppStore } from '../stores/app.js';
import { useReferenceStore } from '../stores/reference.js';
import { useAsync } from '../composables/useAsync.js';
import { useMoney } from '../composables/useMoney.js';
import { useToast } from '../composables/useToast.js';
import ContributionDrawer from '../components/goals/ContributionDrawer.vue';
import GoalCard from '../components/goals/GoalCard.vue';
import GoalFormModal from '../components/goals/GoalFormModal.vue';
import Button from '../components/ui/Button.vue';
import EmptyState from '../components/ui/EmptyState.vue';
import Icon from '../components/ui/Icon.vue';
import StatCard from '../components/ui/StatCard.vue';

const route = useRoute();
const app = useAppStore();
const reference = useReferenceStore();
const { money } = useMoney();
const { toast, confirm } = useToast();

const ready = ref(false);
const formOpen = ref(false);
const editingGoal = ref(null);
const contributionOpen = ref(false);
const contributionGoal = ref(null);

const {
  data,
  error,
  loading: fetching,
  reload,
} = useAsync(() => api.goals.list());

const goals = computed(() => data.value?.items ?? []);
const activeGoals = computed(() =>
  goals.value.filter((goal) => !goal.archived),
);
const archivedGoals = computed(() =>
  goals.value.filter((goal) => goal.archived),
);

const achievedCount = computed(
  () => activeGoals.value.filter((goal) => goal.status === 'achieved').length,
);

const totalSaved = computed(() =>
  activeGoals.value.reduce((sum, goal) => sum + (goal.savedBase ?? 0), 0),
);

const loading = computed(() => !ready.value || fetching.value);

/**
 * Goal targeted by the `focus` query, set by the command palette.
 *
 * @type {import('vue').ComputedRef<string>}
 */
const focusId = computed(() => {
  const value = route.query.focus;
  const text = Array.isArray(value) ? value[0] : value;
  return typeof text === 'string' ? text : '';
});

watch(
  [focusId, goals],
  async ([id]) => {
    if (!id) {
      return;
    }
    await nextTick();
    const element = document.querySelector(`[data-goal-id="${id}"]`);
    element?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  },
  { immediate: true },
);

watch(error, (cause) => {
  if (cause) {
    toast.error(cause.message);
  }
});

/**
 * Opens the form for a new goal.
 *
 * @returns {void}
 */
function openCreate() {
  editingGoal.value = null;
  formOpen.value = true;
}

/**
 * @param {object} goal goal list item
 * @returns {void}
 */
function openEdit(goal) {
  editingGoal.value = goal;
  formOpen.value = true;
}

/**
 * @param {object} goal goal list item
 * @returns {void}
 */
function openContribution(goal) {
  contributionGoal.value = goal;
  contributionOpen.value = true;
}

/**
 * Archives or restores one goal.
 *
 * @param {object} goal goal list item
 * @param {boolean} archived next archived flag
 * @returns {Promise<void>}
 */
async function setArchived(goal, archived) {
  try {
    await api.goals.update(goal.id, { archived });
    toast.success(archived ? 'Goal archived.' : 'Goal restored.');
    await reload();
  } catch (cause) {
    toast.error(cause.message);
  }
}

/**
 * Confirms and deletes one goal with its cascade.
 *
 * @param {object} goal goal list item
 * @returns {Promise<void>}
 */
async function removeGoal(goal) {
  const accepted = await confirm({
    title: 'Delete goal?',
    message: `"${goal.name}" will be removed permanently. Its contributions, their linked transfer transactions and the income-rule allocation links are removed too.`,
    confirmLabel: 'Delete',
    danger: true,
  });
  if (!accepted) {
    return;
  }
  try {
    await api.goals.remove(goal.id);
    toast.success('Goal deleted.');
    await reload();
  } catch (cause) {
    toast.error(cause.message);
  }
}

/**
 * Reports a committed goal save and reloads the list.
 *
 * @param {{ created: boolean }} result saved goal summary
 * @returns {Promise<void>}
 */
async function onGoalSaved(result) {
  toast.success(result.created ? 'Goal created.' : 'Goal updated.');
  formOpen.value = false;
  editingGoal.value = null;
  await reload();
}

/**
 * Reloads the goals and the reference data after a contribution changed a
 * balance.
 *
 * @returns {Promise<void>}
 */
async function onContributionChanged() {
  await reload();
  try {
    await reference.refresh();
  } catch (cause) {
    toast.error(cause.message);
  }
}

/**
 * Saves the goals CSV through the preload bridge.
 *
 * @returns {Promise<void>}
 */
async function exportCsv() {
  const bridge = globalThis.window?.gold;
  if (!bridge || typeof bridge.saveFile !== 'function') {
    toast.error('Saving files is not available.');
    return;
  }

  try {
    const payload = await api.export.goalsCsv();
    const result = await bridge.saveFile({
      defaultName: payload.fileName,
      content: payload.content,
    });
    if (result && !result.canceled) {
      toast.success('Goals exported.');
    }
  } catch (cause) {
    toast.error(cause.message);
  }
}

/**
 * Saves the contributions CSV through the preload bridge.
 *
 * @returns {Promise<void>}
 */
async function exportContributionsCsv() {
  const bridge = globalThis.window?.gold;
  if (!bridge || typeof bridge.saveFile !== 'function') {
    toast.error('Saving files is not available.');
    return;
  }

  try {
    const payload = await api.export.contributionsCsv();
    const result = await bridge.saveFile({
      defaultName: payload.fileName,
      content: payload.content,
    });
    if (result && !result.canceled) {
      toast.success('Contributions exported.');
    }
  } catch (cause) {
    toast.error(cause.message);
  }
}

onMounted(async () => {
  try {
    if (!reference.loaded) {
      await reference.refresh();
    }
  } catch (cause) {
    toast.error(cause.message);
  }
  await reload();
  ready.value = true;
});
</script>

<template>
  <section
    class="goals-view"
    data-view="goals"
    :data-loading="loading ? 'true' : undefined"
  >
    <header class="view-header">
      <div>
        <h2>Goals</h2>
        <p class="muted">
          {{ activeGoals.length }}
          {{ activeGoals.length === 1 ? 'active goal' : 'active goals' }}
        </p>
      </div>
      <div class="view-actions">
        <Button variant="secondary" @click="exportCsv">
          <Icon name="download" :size="16" />
          Export CSV
        </Button>
        <Button variant="secondary" @click="exportContributionsCsv">
          <Icon name="download" :size="16" />
          Export contributions CSV
        </Button>
        <Button variant="primary" @click="openCreate">
          <Icon name="plus" :size="16" />
          New goal
        </Button>
      </div>
    </header>

    <div class="summary-strip">
      <StatCard
        label="Total saved"
        :value="money(totalSaved, app.baseCurrency)"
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

    <div v-if="error" class="list-error" role="alert">
      <Icon name="circle-alert" :size="16" />
      <span>{{ error.message }}</span>
      <Button variant="ghost" size="sm" @click="reload">Retry</Button>
    </div>

    <EmptyState
      v-else-if="!loading && goals.length === 0"
      icon="target"
      title="No goals yet"
      description="Set a savings target and track the progress toward it."
    >
      <template #action>
        <Button variant="primary" @click="openCreate">
          <Icon name="plus" :size="16" />
          Add first goal
        </Button>
      </template>
    </EmptyState>

    <template v-else>
      <div v-if="activeGoals.length > 0" class="goal-grid">
        <GoalCard
          v-for="goal in activeGoals"
          :key="goal.id"
          :goal="goal"
          :base-currency="app.baseCurrency"
          :highlighted="focusId === goal.id"
          @edit="openEdit"
          @archive="setArchived($event, !$event.archived)"
          @contribute="openContribution"
          @remove="removeGoal"
        />
      </div>
      <p v-else-if="!loading" class="muted">
        Every goal is archived. Unarchive one to track it again.
      </p>

      <section
        v-if="archivedGoals.length > 0"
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
              @click="setArchived(goal, false)"
            >
              <Icon name="refresh-cw" :size="16" />
              Unarchive
            </Button>
            <Button
              variant="ghost"
              size="sm"
              :aria-label="`Delete ${goal.name}`"
              @click="removeGoal(goal)"
            >
              <Icon name="trash-2" :size="16" />
            </Button>
          </li>
        </ul>
      </section>
    </template>

    <GoalFormModal
      :open="formOpen"
      :goal="editingGoal"
      :base-currency="app.baseCurrency"
      :accounts="reference.accounts"
      @close="formOpen = false"
      @saved="onGoalSaved"
    />

    <ContributionDrawer
      :open="contributionOpen"
      :goal="contributionGoal"
      :accounts="reference.accounts"
      @close="contributionOpen = false"
      @changed="onContributionChanged"
    />
  </section>
</template>

<style scoped>
.goals-view {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  width: 100%;
  max-width: var(--layout-content-max);
  padding: var(--layout-gutter);
  margin: 0 auto;
}

.view-header {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: flex-end;
  justify-content: space-between;
}

.view-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

@media (max-width: 1160px) {
  .view-header > div:first-child {
    flex: 1 1 200px;
    min-width: min(200px, 100%);
  }

  .view-actions {
    flex: 1 1 220px;
    min-width: min(220px, 100%);
    justify-content: flex-end;
  }

  .view-actions > * {
    flex: 1 1 170px;
    min-width: min(170px, 100%);
  }
}

.summary-strip {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-3);
}

.summary-strip > *,
.goal-grid > * {
  min-width: 0;
}

.list-error {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  padding: var(--space-4);
  color: var(--danger);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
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
