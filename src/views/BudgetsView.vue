<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import api from '../api/index.js';
import { useAppStore } from '../stores/app.js';
import { useReferenceStore } from '../stores/reference.js';
import { useAsync } from '../composables/useAsync.js';
import { useDate } from '../composables/useDate.js';
import { useMoney } from '../composables/useMoney.js';
import { useToast } from '../composables/useToast.js';
import BudgetEditor from '../components/budgets/BudgetEditor.vue';
import MoveBudgetModal from '../components/budgets/MoveBudgetModal.vue';
import BudgetRow from '../components/budgets/BudgetRow.vue';
import WhatIfDrawer from '../components/budgets/WhatIfDrawer.vue';
import Button from '../components/ui/Button.vue';
import Card from '../components/ui/Card.vue';
import EmptyState from '../components/ui/EmptyState.vue';
import Icon from '../components/ui/Icon.vue';
import MonthInput from '../components/ui/MonthInput.vue';
import StatCard from '../components/ui/StatCard.vue';

const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;

const SECTION_DEFINITIONS = Object.freeze([
  { id: 'total', label: 'Total', scopeType: 'total' },
  { id: 'group', label: 'Groups', scopeType: 'group' },
  { id: 'category', label: 'Categories', scopeType: 'category' },
]);

const route = useRoute();
const router = useRouter();
const app = useAppStore();
const reference = useReferenceStore();
const { money } = useMoney();
const { monthLabel, today, monthOf, addMonths, daysInMonth } = useDate();
const { toast, confirm } = useToast();

const currentMonth = monthOf(today());
const saving = ref(false);
const editorOpen = ref(false);
const editorPrefill = ref(null);
const moveOpen = ref(false);
const moveSource = ref(null);
const whatIfOpen = ref(false);

/**
 * @param {unknown} value raw query value
 * @returns {string} the text, or an empty string
 */
function queryText(value) {
  if (Array.isArray(value)) {
    return queryText(value[0]);
  }
  return typeof value === 'string' ? value : '';
}

/**
 * @param {unknown} value candidate month
 * @returns {boolean} whether the value is a YYYY-MM month
 */
function isValidMonth(value) {
  return typeof value === 'string' && MONTH_PATTERN.test(value);
}

/**
 * Current month of the view: the route query when valid, otherwise this
 * month. Keeping it in the query means a refresh reopens the same month.
 */
const month = computed(() => {
  const requested = queryText(route.query.month);
  return isValidMonth(requested) ? requested : currentMonth;
});

const monthTitle = computed(() => monthLabel(month.value));
const previousMonth = computed(() =>
  monthOf(addMonths(`${month.value}-01`, -1)),
);

if (queryText(route.query.month) !== month.value) {
  router.replace({
    path: route.path,
    query: { ...route.query, month: month.value },
  });
}

const { data, error, loading, reload } = useAsync(() =>
  api.budgets.list(month.value),
);

watch(month, () => reload(), { immediate: true });

watch(error, (cause) => {
  if (cause) {
    toast.error(cause.message);
  }
});

const dueReserves = ref([]);
watch(
  month,
  async (value) => {
    try {
      dueReserves.value = (await api.forecast.get(value)).reserves ?? [];
    } catch {
      dueReserves.value = [];
    }
  },
  { immediate: true },
);

const items = computed(() => data.value?.items ?? []);
const unbudgeted = computed(() => data.value?.unbudgeted ?? []);
const baseCurrency = computed(() => data.value?.currency ?? app.baseCurrency);
const busy = computed(() => loading.value || saving.value);

const sections = computed(() =>
  SECTION_DEFINITIONS.map((section) => ({
    ...section,
    items: items.value.filter((item) => item.scopeType === section.scopeType),
  })).filter((section) => section.items.length > 0),
);

/**
 * @param {string} value month in the YYYY-MM form
 * @returns {number} number of days of the month
 */
function monthDays(value) {
  return daysInMonth(value);
}

/**
 * Days of the month still available for spending, including today. Past
 * months report one day, future months the whole month.
 *
 * @returns {number} days left, at least one
 */
function daysLeft() {
  const total = monthDays(month.value);
  if (month.value < currentMonth) {
    return 1;
  }
  if (month.value > currentMonth) {
    return total;
  }
  return Math.max(1, total - Number(today().slice(8, 10)) + 1);
}

/**
 * Elapsed share of the month, used as the pace marker of every row.
 */
const elapsedFraction = computed(() => {
  const total = monthDays(month.value);
  if (month.value < currentMonth) {
    return 1;
  }
  if (month.value > currentMonth) {
    return 0;
  }
  const elapsed = Math.min(Math.max(Number(today().slice(8, 10)), 1), total);
  return elapsed / total;
});

const summary = computed(() => {
  let amount = 0;
  let spent = 0;
  let remaining = 0;
  for (const item of items.value) {
    amount += item.amountBase ?? 0;
    spent += item.spentBase ?? 0;
    remaining += item.remainingBase ?? 0;
  }
  const daily = Math.round(Math.max(0, remaining) / daysLeft());
  return { amount, spent, remaining, daily };
});

/**
 * @param {object} item evaluated budget
 * @returns {string} swatch color of the scope
 */
function colorFor(item) {
  if (item.scopeType === 'category') {
    return reference.categoryById(item.scopeId)?.color ?? 'var(--accent)';
  }
  if (item.scopeType === 'group') {
    const category = reference.categories.find(
      (entry) => entry.group === item.scopeId,
    );
    return category?.color ?? 'var(--accent)';
  }
  return 'var(--accent)';
}

/**
 * @param {object} item evaluated budget
 * @returns {{ scopeType: string, scopeId: string|null, amount: number, currency: string }} request entry
 */
function toPayload(item) {
  return {
    scopeType: item.scopeType,
    scopeId: item.scopeType === 'total' ? null : item.scopeId,
    amount: item.amount,
    currency: item.currency,
  };
}

/**
 * @param {number} offset month offset, negative for the past
 * @returns {void}
 */
function shiftMonth(offset) {
  setMonth(monthOf(addMonths(`${month.value}-01`, offset)));
}

/**
 * Writes a month into the route query; invalid values are ignored.
 *
 * @param {string} value month in the YYYY-MM form
 * @returns {void}
 */
function setMonth(value) {
  if (!isValidMonth(value) || value === month.value) {
    return;
  }
  router.replace({ path: route.path, query: { ...route.query, month: value } });
}

/**
 * Opens the editor with an optional prefilled scope.
 *
 * @param {{ scopeType?: string, scopeId?: string }|null} [prefill] scope to preselect
 * @returns {void}
 */
function openEditor(prefill = null) {
  editorPrefill.value = prefill;
  editorOpen.value = true;
}

/**
 * @returns {void}
 */
function closeEditor() {
  editorOpen.value = false;
}

function openMove(id) {
  moveSource.value = items.value.find((item) => item.id === id) ?? null;
  moveOpen.value = Boolean(moveSource.value);
}

function closeMove() {
  moveOpen.value = false;
  moveSource.value = null;
}

async function onBudgetMoved() {
  closeMove();
  await reload();
}

/**
 * Stores one changed inline limit by replacing the whole month set.
 *
 * @param {{ id: string, amount: number }} change edited budget
 * @returns {Promise<void>}
 */
async function saveItem({ id, amount }) {
  const current = data.value;
  if (!current) {
    return;
  }
  const items = current.items.map((item) =>
    item.id === id ? { ...toPayload(item), amount } : toPayload(item),
  );

  saving.value = true;
  try {
    data.value = await api.budgets.replace(month.value, { items });
    toast.success('Budget updated.');
  } catch (cause) {
    toast.error(cause.message);
  } finally {
    saving.value = false;
  }
}

/**
 * Confirms and removes one budget by replacing the month set without it.
 *
 * @param {string} id budget id
 * @returns {Promise<void>}
 */
async function removeItem(id) {
  const current = data.value;
  const target = current?.items.find((item) => item.id === id);
  if (!current || !target) {
    return;
  }
  const accepted = await confirm({
    title: 'Remove budget?',
    message: `The budget for "${target.scopeName}" will be removed from ${monthTitle.value}.`,
    confirmLabel: 'Remove',
    danger: true,
  });
  if (!accepted) {
    return;
  }

  const items = current.items.filter((item) => item.id !== id).map(toPayload);
  saving.value = true;
  try {
    data.value = await api.budgets.replace(month.value, { items });
    toast.success('Budget removed.');
  } catch (cause) {
    toast.error(cause.message);
  } finally {
    saving.value = false;
  }
}

/**
 * Confirms and copies the previous month's budgets into this month.
 *
 * @returns {Promise<void>}
 */
async function copyPrevious() {
  const accepted = await confirm({
    title: 'Copy previous month?',
    message: `The budgets of ${monthLabel(previousMonth.value)} will replace the budgets of ${monthTitle.value}.`,
    confirmLabel: 'Copy',
  });
  if (!accepted) {
    return;
  }

  saving.value = true;
  try {
    data.value = await api.budgets.copyPrevious(month.value);
    toast.success('Budgets copied from the previous month.');
  } catch (cause) {
    if (cause.status === 422) {
      toast.info('The previous month has no budgets to copy.');
    } else {
      toast.error(cause.message);
    }
  } finally {
    saving.value = false;
  }
}

/**
 * Saves the budget CSV through the preload bridge.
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
    const payload = await api.export.budgetsCsv();
    const result = await bridge.saveFile({
      defaultName: payload.fileName,
      content: payload.content,
    });
    if (result && !result.canceled) {
      toast.success('Budgets exported.');
    }
  } catch (cause) {
    toast.error(cause.message);
  }
}

/**
 * @param {object} response evaluated month returned by the editor
 * @returns {void}
 */
function onEditorSaved(response) {
  data.value = response;
  editorOpen.value = false;
  toast.success('Budget added.');
}

onMounted(async () => {
  if (reference.loaded) {
    return;
  }
  try {
    await reference.refresh();
  } catch (cause) {
    toast.error(cause.message);
  }
});
</script>

<template>
  <section
    class="budgets-view"
    data-view="budgets"
    :data-loading="busy ? 'true' : undefined"
  >
    <section v-if="dueReserves.length" aria-label="Reserves due this month">
      <h3>Reserves due this month</h3>
      <p v-for="goal in dueReserves" :key="goal.goalId">
        <RouterLink :to="{ path: '/goals', query: { focus: goal.goalId } }">{{
          goal.name
        }}</RouterLink>
        · {{ goal.date }} · {{ money(goal.amount, goal.currency) }}
      </p>
    </section>
    <header class="view-header">
      <div>
        <h2>Budgets</h2>
        <p class="muted">{{ monthTitle }}</p>
      </div>
      <div class="view-actions">
        <RouterLink
          :to="{ path: '/reports', query: { tab: 'monthly-review', month } }"
          >Monthly review</RouterLink
        >
        <Button variant="secondary" @click="exportCsv">
          <Icon name="download" :size="16" />
          Export CSV
        </Button>
        <Button variant="secondary" @click="copyPrevious">
          <Icon name="copy" :size="16" />
          Copy previous month
        </Button>
        <Button variant="primary" @click="openEditor()">
          <Icon name="plus" :size="16" />
          Add budget
        </Button>
        <Button variant="secondary" @click="whatIfOpen = true">
          What if
        </Button>
      </div>
    </header>

    <div class="month-stepper" role="group" aria-label="Budget month">
      <Button
        variant="ghost"
        size="sm"
        aria-label="Previous month"
        @click="shiftMonth(-1)"
      >
        <Icon name="chevron-left" :size="16" />
      </Button>
      <MonthInput
        :model-value="month"
        label="Month"
        @update:model-value="setMonth"
      />
      <Button
        variant="ghost"
        size="sm"
        aria-label="Next month"
        @click="shiftMonth(1)"
      >
        <Icon name="chevron-right" :size="16" />
      </Button>
      <Button
        variant="ghost"
        size="sm"
        :disabled="month === currentMonth"
        @click="setMonth(currentMonth)"
      >
        This month
      </Button>
    </div>

    <div class="summary-grid">
      <StatCard
        label="Total budget"
        :value="money(summary.amount, baseCurrency)"
        icon="chart-column"
        data-summary="total-budget"
      />
      <StatCard
        label="Spent"
        :value="money(summary.spent, baseCurrency)"
        icon="trending-down"
        data-summary="spent"
      />
      <StatCard
        label="Remaining"
        :value="money(summary.remaining, baseCurrency)"
        icon="wallet"
        data-summary="remaining"
      />
      <StatCard
        label="Daily allowance"
        :value="money(summary.daily, baseCurrency)"
        hint="Remaining divided by the days left"
        icon="calendar"
        data-summary="daily"
      />
    </div>

    <div v-if="error" class="list-error" role="alert">
      <Icon name="circle-alert" :size="16" />
      <span>{{ error.message }}</span>
      <Button variant="ghost" size="sm" @click="reload">Retry</Button>
    </div>

    <EmptyState
      v-if="!busy && !error && items.length === 0"
      icon="chart-column"
      title="No budgets yet"
      description="Set a monthly limit for a category, a group or the whole month."
    >
      <template #action>
        <Button variant="primary" @click="openEditor()">
          <Icon name="plus" :size="16" />
          Add first budget
        </Button>
      </template>
    </EmptyState>

    <div v-else class="budget-sections">
      <Card
        v-for="section in sections"
        :key="section.id"
        :title="section.label"
        :data-budget-section="section.id"
      >
        <ul class="budget-list">
          <li v-for="item in section.items" :key="item.id">
            <BudgetRow
              :item="item"
              :base-currency="baseCurrency"
              :color="colorFor(item)"
              :elapsed-fraction="elapsedFraction"
              @save="saveItem"
              @remove="removeItem"
              @move="openMove"
            />
            <RouterLink
              :to="{
                path: '/reports',
                query: {
                  tab: 'scenarios',
                  kind: 'budget',
                  source: item.id,
                  month,
                },
              }"
            >
              Preview budget scenario
            </RouterLink>
          </li>
        </ul>
      </Card>
    </div>

    <Card
      v-if="!busy && unbudgeted.length > 0"
      title="Unbudgeted spending"
      subtitle="Categories with spending but no budget this month."
      data-unbudgeted
    >
      <ul class="unbudgeted-list">
        <li
          v-for="entry in unbudgeted"
          :key="entry.categoryId"
          class="unbudgeted-row"
        >
          <span class="unbudgeted-icon" aria-hidden="true">
            <Icon name="tag" :size="16" />
          </span>
          <span class="unbudgeted-info">
            <span class="unbudgeted-name">{{ entry.name }}</span>
            <span class="unbudgeted-group muted">{{ entry.group }}</span>
          </span>
          <span class="unbudgeted-spent numeric">
            {{ money(entry.spent, entry.currency) }}
          </span>
          <Button
            variant="ghost"
            size="sm"
            :aria-label="`Add budget for ${entry.name}`"
            @click="
              openEditor({ scopeType: 'category', scopeId: entry.categoryId })
            "
          >
            <Icon name="plus" :size="16" />
            Add
          </Button>
        </li>
      </ul>
    </Card>

    <BudgetEditor
      :open="editorOpen"
      :month="month"
      :base-currency="app.baseCurrency"
      :items="items"
      :categories="reference.expenseCategories"
      :prefill="editorPrefill"
      @close="closeEditor"
      @saved="onEditorSaved"
    />
    <MoveBudgetModal
      :open="moveOpen"
      :month="month"
      :source="moveSource"
      :items="items"
      @close="closeMove"
      @moved="onBudgetMoved"
    />
    <WhatIfDrawer
      :open="whatIfOpen"
      :month="month"
      @close="whatIfOpen = false"
    />
  </section>
</template>

<style scoped>
.budgets-view {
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

.month-stepper {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: flex-end;
  padding: var(--space-2) var(--space-3);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}

.month-stepper :deep(.field) {
  min-width: min(170px, 100%);
}

@media (max-width: 1160px) {
  .view-header > div:first-child {
    flex: 1 1 200px;
    min-width: min(200px, 100%);
  }

  .view-actions {
    flex: 1 1 350px;
    min-width: min(350px, 100%);
    justify-content: flex-end;
  }

  .view-actions > * {
    flex: 1 1 170px;
    min-width: min(170px, 100%);
  }
}

.summary-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--space-3);
}

.summary-grid > * {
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

.budget-sections {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.budget-list,
.unbudgeted-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}

.unbudgeted-row {
  display: flex;
  gap: var(--space-3);
  align-items: center;
  padding: var(--space-2);
  border-radius: var(--radius-s);
}

.unbudgeted-row:hover {
  background: var(--surface-2);
}

.unbudgeted-icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  color: var(--text-muted);
  background: var(--surface-2);
  border-radius: 50%;
}

.unbudgeted-info {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.unbudgeted-name {
  font-weight: 600;
}

.unbudgeted-group {
  font-size: 12px;
}

.unbudgeted-spent {
  font-weight: 600;
  white-space: nowrap;
}

@media (max-width: 1160px) {
  .summary-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 584px) {
  .summary-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
