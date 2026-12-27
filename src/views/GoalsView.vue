<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import api from '../api/index.js';
import { useAppStore } from '../stores/app.js';
import { useReferenceStore } from '../stores/reference.js';
import { useAsync } from '../composables/useAsync.js';
import { useToast } from '../composables/useToast.js';
import ContributionDrawer from '../components/goals/ContributionDrawer.vue';
import DebtGoalsSection from '../components/goals/DebtGoalsSection.vue';
import ReserveDetails from '../components/goals/ReserveDetails.vue';
import GoalFormModal from '../components/goals/GoalFormModal.vue';
import MonthlyPlanSection from '../components/goals/MonthlyPlanSection.vue';
import SavingsGoalsSection from '../components/goals/SavingsGoalsSection.vue';
import Button from '../components/ui/Button.vue';
import Icon from '../components/ui/Icon.vue';
import ResourceNotice from '../components/ui/ResourceNotice.vue';

const route = useRoute();
const router = useRouter();
const app = useAppStore();
const reference = useReferenceStore();
const { toast, confirm } = useToast();
const ready = ref(false);
const formOpen = ref(false);
const createReserve = ref(false);
const reserveGoal = ref(null);
const editingGoal = ref(null);
const contributionOpen = ref(false);
const contributionGoal = ref(null);
const tabs = [
  { id: 'savings', label: 'Savings goals' },
  { id: 'debt', label: 'Debt goals' },
  { id: 'plan', label: 'Monthly plan' },
];
const activeTab = ref('savings');

const {
  data,
  error,
  loading: fetching,
  reload,
} = useAsync(() => api.goals.list());
const goals = computed(() => data.value?.items ?? []);
const loading = computed(() => !ready.value || fetching.value);
const focusId = computed(() => {
  const value = route.query.focus;
  const text = Array.isArray(value) ? value[0] : value;
  return typeof text === 'string' ? text : '';
});
const queryTab = computed(() => {
  const value = route.query.tab;
  const tab = Array.isArray(value) ? value[0] : value;
  return tabs.some((item) => item.id === tab) ? tab : 'savings';
});

watch(
  queryTab,
  (tab) => {
    activeTab.value = tab;
  },
  { immediate: true },
);

watch(
  [focusId, goals],
  async ([id]) => {
    if (!id) return;
    await nextTick();
    [...document.querySelectorAll('[data-goal-id], [data-debt-goal-id]')]
      .find(
        (element) =>
          element.dataset.goalId === id || element.dataset.debtGoalId === id,
      )
      ?.scrollIntoView?.({
        behavior: globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')
          .matches
          ? 'auto'
          : 'smooth',
        block: 'center',
      });
  },
  { immediate: true },
);

async function setTab(tab, moveFocus = false) {
  activeTab.value = tab;
  await router.replace({ query: { ...route.query, tab } });
  if (moveFocus) {
    await nextTick();
    document.getElementById(`goals-tab-${tab}`)?.focus();
  }
}

function onTabKeydown(event, index) {
  let nextIndex = null;
  if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
  else if (event.key === 'ArrowLeft')
    nextIndex = (index + tabs.length - 1) % tabs.length;
  else if (event.key === 'Home') nextIndex = 0;
  else if (event.key === 'End') nextIndex = tabs.length - 1;
  if (nextIndex === null) return;
  event.preventDefault();
  setTab(tabs[nextIndex].id, true);
}

function openCreate() {
  createReserve.value = false;
  editingGoal.value = null;
  formOpen.value = true;
}

function openReserveCreate() {
  openCreate();
  createReserve.value = true;
}
function openEdit(goal) {
  createReserve.value = false;
  editingGoal.value = goal;
  formOpen.value = true;
}

function openContribution(goal) {
  contributionGoal.value = goal;
  contributionOpen.value = true;
}

async function setArchived(goal) {
  try {
    await api.goals.update(goal.id, { archived: !goal.archived });
    toast.success(goal.archived ? 'Goal restored.' : 'Goal archived.');
    await reload();
  } catch (cause) {
    toast.error(cause.message);
  }
}

async function removeGoal(goal) {
  const accepted = await confirm({
    title: 'Delete goal?',
    message: `"${goal.name}" will be removed permanently. Its contributions, their linked transfer transactions and the income-rule allocation links are removed too.`,
    confirmLabel: 'Delete',
    danger: true,
  });
  if (!accepted) return;
  try {
    await api.goals.remove(goal.id);
    toast.success('Goal deleted.');
    await reload();
  } catch (cause) {
    toast.error(cause.message);
  }
}

async function onGoalSaved(result) {
  toast.success(result.created ? 'Goal created.' : 'Goal updated.');
  formOpen.value = false;
  editingGoal.value = null;
  await reload();
}

async function onContributionChanged() {
  await reload();
  try {
    await Promise.all([
      reference.refresh(),
      api.forecast.get(new Date().toISOString().slice(0, 7)),
    ]);
  } catch (cause) {
    toast.error(cause.message);
  }
}

async function saveCsv(kind) {
  const bridge = globalThis.window?.gold;
  if (!bridge || typeof bridge.saveFile !== 'function') {
    toast.error('Saving files is not available.');
    return;
  }
  try {
    const payload =
      kind === 'goals'
        ? await api.export.goalsCsv()
        : await api.export.contributionsCsv();
    const result = await bridge.saveFile({
      defaultName: payload.fileName,
      content: payload.content,
    });
    if (result && !result.canceled) {
      toast.success(
        kind === 'goals' ? 'Goals exported.' : 'Contributions exported.',
      );
    }
  } catch (cause) {
    toast.error(cause.message);
  }
}

onMounted(async () => {
  try {
    if (!reference.loaded) await reference.refresh();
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
        <p class="muted">Savings, debt payoff, and your monthly plan</p>
        <RouterLink :to="{ path: '/reports', query: { tab: 'monthly-review' } }"
          >Monthly review</RouterLink
        >
      </div>
    </header>

    <div class="tabs" role="tablist" aria-label="Goals sections">
      <button
        v-for="(tab, index) in tabs"
        :id="`goals-tab-${tab.id}`"
        :key="tab.id"
        type="button"
        role="tab"
        :aria-selected="activeTab === tab.id"
        :aria-controls="`goals-panel-${tab.id}`"
        :tabindex="activeTab === tab.id ? 0 : -1"
        @click="setTab(tab.id)"
        @keydown="onTabKeydown($event, index)"
      >
        {{ tab.label }}
      </button>
    </div>

    <div
      v-show="activeTab === 'savings'"
      id="goals-panel-savings"
      role="tabpanel"
      aria-labelledby="goals-tab-savings"
      tabindex="0"
    >
      <ResourceNotice
        subject="savings goals"
        :loading="loading"
        :error="error"
        :has-data="!!data"
        @retry="reload"
      />
      <SavingsGoalsSection
        v-if="data"
        :goals="goals"
        :base-currency="app.baseCurrency"
        :focus-id="focusId"
        :loading="loading"
        @create="openCreate"
        @create-reserve="openReserveCreate"
        @reserve="reserveGoal = $event"
        @edit="openEdit"
        @archive="setArchived"
        @contribute="openContribution"
        @remove="removeGoal"
        @export-goals="saveCsv('goals')"
        @export-contributions="saveCsv('contributions')"
      />
    </div>
    <div
      v-show="activeTab === 'debt'"
      id="goals-panel-debt"
      role="tabpanel"
      aria-labelledby="goals-tab-debt"
      tabindex="0"
    >
      <DebtGoalsSection
        v-if="activeTab === 'debt'"
        :accounts="reference.accounts"
        :fx-rates="app.settings?.fxRates ?? {}"
        :focus-id="focusId || null"
      />
    </div>
    <div
      v-show="activeTab === 'plan'"
      id="goals-panel-plan"
      role="tabpanel"
      aria-labelledby="goals-tab-plan"
      tabindex="0"
    >
      <MonthlyPlanSection
        v-if="activeTab === 'plan'"
        :goals="goals"
        :accounts="reference.accounts"
        :fx-rates="app.settings?.fxRates ?? {}"
      />
    </div>

    <GoalFormModal
      :open="formOpen"
      :create-reserve="createReserve"
      :goal="editingGoal"
      :base-currency="app.baseCurrency"
      :accounts="reference.accounts"
      @close="formOpen = false"
      @saved="onGoalSaved"
    />
    <ReserveDetails
      :goal="reserveGoal"
      :accounts="reference.accounts"
      :categories="reference.categories"
      @close="reserveGoal = null"
      @changed="
        onContributionChanged();
        reserveGoal = null;
      "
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

.tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 0 var(--space-1);
  border-bottom: 1px solid var(--border);
}

.tabs button {
  padding: var(--space-2) var(--space-3);
  color: var(--text-muted);
  background: transparent;
  border: 0;
  border-bottom: 2px solid transparent;
}

.tabs button[aria-selected='true'] {
  color: var(--accent);
  border-bottom-color: var(--accent);
}

.tabs button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}

[role='tabpanel'] {
  min-width: 0;
}

.list-error {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  padding: var(--space-4);
  margin-bottom: var(--space-4);
  color: var(--danger);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}
</style>
