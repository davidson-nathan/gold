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
import AllocationPlan from '../components/income/AllocationPlan.vue';
import IncomeRuleModal from '../components/income/IncomeRuleModal.vue';
import IncomeRulesTable from '../components/income/IncomeRulesTable.vue';
import PaycheckList from '../components/income/PaycheckList.vue';
import Button from '../components/ui/Button.vue';
import EmptyState from '../components/ui/EmptyState.vue';
import Icon from '../components/ui/Icon.vue';
import MonthInput from '../components/ui/MonthInput.vue';
import StatCard from '../components/ui/StatCard.vue';

const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;

const route = useRoute();
const router = useRouter();
const app = useAppStore();
const reference = useReferenceStore();
const { money } = useMoney();
const { monthLabel, today, monthOf, addMonths, monthRange } = useDate();
const { toast } = useToast();

const currentMonth = monthOf(today());
const ready = ref(false);
const ruleModalOpen = ref(false);
const editingRule = ref(null);
const allocationOpen = ref(false);
const allocationRule = ref(null);
const allocationPaycheckDate = ref('');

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
const range = computed(() => monthRange(month.value));

if (queryText(route.query.month) !== month.value) {
  router.replace({
    path: route.path,
    query: { ...route.query, month: month.value },
  });
}

const planAsync = useAsync(() => api.income.plan(month.value));
const rulesAsync = useAsync(() => api.recurring.list({ type: 'income' }));
const paychecksAsync = useAsync(() =>
  api.transactions.list({
    kind: 'income',
    from: range.value.start,
    to: range.value.end,
    limit: 200,
  }),
);

watch(
  month,
  () => {
    planAsync.reload();
    paychecksAsync.reload();
  },
  { immediate: true },
);

const plan = computed(() => planAsync.data.value ?? null);
const baseCurrency = computed(() => plan.value?.currency ?? app.baseCurrency);
const recurringRules = computed(() => rulesAsync.data.value?.items ?? []);
const paychecks = computed(() => paychecksAsync.data.value?.items ?? []);
const paychecksLoading = computed(() => paychecksAsync.loading.value);

const loading = computed(
  () =>
    !ready.value ||
    planAsync.loading.value ||
    rulesAsync.loading.value ||
    paychecksAsync.loading.value,
);

const error = computed(
  () =>
    planAsync.error.value ??
    rulesAsync.error.value ??
    paychecksAsync.error.value ??
    null,
);

/**
 * @param {object} rule recurring rule
 * @returns {number} monthly equivalent in the rule currency, mirroring the
 *   server's factors
 */
function monthlyEquivalentOf(rule) {
  switch (rule.frequency) {
    case 'weekly':
      return Math.round(rule.amount * 4.345);
    case 'biweekly':
      return Math.round(rule.amount * 2.175);
    case 'semimonthly':
      return rule.amount * 2;
    case 'quarterly':
      return Math.round(rule.amount / 3);
    case 'yearly':
      return Math.round(rule.amount / 12);
    case 'once':
    case 'monthly':
    default:
      return rule.amount;
  }
}

/**
 * Merges one income plan rule with its recurring rule.
 *
 * @param {object|null} entry plan rule, null for a rule without occurrences
 * @param {object|null} rule recurring rule
 * @returns {object} table row
 */
function toRow(entry, rule) {
  const occurrences = entry?.occurrences ?? [];
  return {
    ruleId: entry?.ruleId ?? rule?.id ?? '',
    name: rule?.name ?? entry?.name ?? '',
    amount: entry?.amount ?? rule?.amount ?? 0,
    currency: entry?.currency ?? rule?.currency ?? 'USD',
    accountId: entry?.accountId ?? rule?.accountId ?? null,
    frequency: rule?.frequency ?? '',
    startDate: rule?.startDate ?? '',
    dayOfMonth: rule?.dayOfMonth ?? null,
    secondDayOfMonth: rule?.secondDayOfMonth ?? null,
    nextPayDate:
      rule?.nextDue ?? occurrences.at(-1)?.date ?? rule?.startDate ?? '',
    monthlyEquivalent: rule ? monthlyEquivalentOf(rule) : null,
    active: rule?.active ?? true,
    occurrences,
    rule: rule ?? null,
  };
}

const tableRules = computed(() => {
  const rulesById = new Map(
    recurringRules.value.map((rule) => [rule.id, rule]),
  );
  const rows = [];
  const seen = new Set();

  for (const entry of plan.value?.rules ?? []) {
    const rule = rulesById.get(entry.ruleId) ?? null;
    if (rule) {
      seen.add(rule.id);
    }
    rows.push(toRow(entry, rule));
  }
  for (const rule of recurringRules.value) {
    if (!seen.has(rule.id)) {
      rows.push(toRow(null, rule));
    }
  }
  return rows;
});

const summary = computed(() => ({
  expected: plan.value?.expected ?? 0,
  posted: plan.value?.posted ?? 0,
  oneOff: plan.value?.oneOff ?? 0,
}));

watch(error, (cause) => {
  if (cause) {
    toast.error(cause.message);
  }
});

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
 * @returns {void}
 */
function openCreate() {
  editingRule.value = null;
  ruleModalOpen.value = true;
}

/**
 * Resolves the full recurring rule of a row.
 *
 * @param {object} row table row
 * @returns {Promise<object>} the recurring rule
 */
async function fullRule(row) {
  return row.rule ?? (await api.recurring.get(row.ruleId));
}

/**
 * @param {object} row table row
 * @returns {Promise<void>}
 */
async function openEdit(row) {
  try {
    editingRule.value = await fullRule(row);
    ruleModalOpen.value = true;
  } catch (cause) {
    toast.error(cause.message);
  }
}

/**
 * @param {object} row table row
 * @returns {string} latest paycheck date of the month, or the next due date
 */
function latestPaycheckDate(row) {
  const dates = [
    ...(row.occurrences ?? []).map((occurrence) => occurrence.date),
    ...paychecks.value
      .filter((transaction) => transaction.recurringId === row.ruleId)
      .map((transaction) => transaction.date),
  ];
  if (dates.length > 0) {
    return dates.sort().at(-1);
  }
  return row.nextPayDate || today();
}

/**
 * @param {object} row table row
 * @returns {Promise<void>}
 */
async function openAllocation(row) {
  try {
    allocationRule.value = await fullRule(row);
    allocationPaycheckDate.value = latestPaycheckDate(row);
    allocationOpen.value = true;
  } catch (cause) {
    toast.error(cause.message);
  }
}

/**
 * Reloads the income plan and the recurring rules.
 *
 * @returns {Promise<void>}
 */
async function reloadIncome() {
  await Promise.all([planAsync.reload(), rulesAsync.reload()]);
}

/**
 * @param {{ created: boolean }} result saved rule summary
 * @returns {Promise<void>}
 */
async function onRuleSaved(result) {
  ruleModalOpen.value = false;
  editingRule.value = null;
  toast.success(
    result.created ? 'Income rule created.' : 'Income rule updated.',
  );
  await reloadIncome();
}

/**
 * @returns {Promise<void>}
 */
async function onAllocationSaved() {
  await reloadIncome();
}

/**
 * @returns {Promise<void>}
 */
async function onAllocationApplied() {
  allocationOpen.value = false;
  allocationRule.value = null;
  await Promise.all([reloadIncome(), paychecksAsync.reload()]);
}

onMounted(async () => {
  try {
    if (!reference.loaded) {
      await reference.refresh();
    }
  } catch (cause) {
    toast.error(cause.message);
  }
  ready.value = true;
  await rulesAsync.reload();
});
</script>

<template>
  <section
    class="income-view"
    data-view="income"
    :data-loading="loading ? 'true' : undefined"
  >
    <header class="view-header">
      <div>
        <h2>Income</h2>
        <p class="muted">{{ monthTitle }}</p>
      </div>
      <div class="view-actions">
        <RouterLink
          class="record-link"
          :to="{ path: '/transactions/new', query: { kind: 'income' } }"
        >
          <Icon name="plus" :size="16" />
          Record income
        </RouterLink>
        <Button variant="primary" @click="openCreate">
          <Icon name="plus" :size="16" />
          New income rule
        </Button>
      </div>
    </header>

    <div class="month-stepper" role="group" aria-label="Income month">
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
        label="Expected"
        :value="money(summary.expected, baseCurrency)"
        hint="Recurring income expected this month"
        icon="trending-up"
        data-summary="expected"
      />
      <StatCard
        label="Posted so far"
        :value="money(summary.posted, baseCurrency)"
        hint="Income already recorded"
        icon="banknote"
        data-summary="posted"
      />
      <StatCard
        label="One-off income"
        :value="money(summary.oneOff, baseCurrency)"
        hint="Posted income without a rule"
        icon="hand-coins"
        data-summary="one-off"
      />
    </div>

    <div v-if="error" class="list-error" role="alert">
      <Icon name="circle-alert" :size="16" />
      <span>{{ error.message }}</span>
      <Button variant="ghost" size="sm" @click="reloadIncome">Retry</Button>
    </div>

    <EmptyState
      v-if="!loading && !error && tableRules.length === 0"
      icon="briefcase"
      title="No income rules yet"
      description="Add a rule for your salary or any other recurring income."
    >
      <template #action>
        <Button variant="primary" @click="openCreate">
          <Icon name="plus" :size="16" />
          Add first income rule
        </Button>
      </template>
    </EmptyState>

    <IncomeRulesTable
      v-else-if="tableRules.length > 0"
      :rules="tableRules"
      :locale="app.locale"
      @edit="openEdit"
      @allocate="openAllocation"
    />

    <PaycheckList :items="paychecks" :loading="paychecksLoading" />

    <IncomeRuleModal
      :open="ruleModalOpen"
      :rule="editingRule"
      :accounts="reference.accounts"
      :categories="reference.incomeCategories"
      @close="ruleModalOpen = false"
      @saved="onRuleSaved"
    />

    <AllocationPlan
      :open="allocationOpen"
      :rule="allocationRule"
      :paycheck-date="allocationPaycheckDate"
      @close="allocationOpen = false"
      @saved="onAllocationSaved"
      @applied="onAllocationApplied"
    />
  </section>
</template>

<style scoped>
.income-view {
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

.record-link {
  display: inline-flex;
  gap: var(--space-2);
  align-items: center;
  justify-content: center;
  padding: var(--space-2) var(--space-4);
  color: var(--text);
  font-weight: 600;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-s);
}

.record-link:hover {
  background: var(--surface-2);
  text-decoration: none;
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
    flex: 1 1 220px;
    min-width: min(220px, 100%);
    justify-content: flex-end;
  }

  .view-actions > * {
    flex: 1 1 170px;
    min-width: min(170px, 100%);
  }
}

.summary-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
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
</style>
