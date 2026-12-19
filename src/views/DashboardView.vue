<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import api from '../api/index.js';
import { useAppStore } from '../stores/app.js';
import { useReferenceStore } from '../stores/reference.js';
import { useAsync } from '../composables/useAsync.js';
import { useDate } from '../composables/useDate.js';
import { useMoney } from '../composables/useMoney.js';
import { useToast } from '../composables/useToast.js';
import BudgetsSnapshot from '../components/dashboard/BudgetsSnapshot.vue';
import ForecastCard from '../components/dashboard/ForecastCard.vue';
import HealthScoreCard from '../components/reports/HealthScoreCard.vue';
import GoalsSnapshot from '../components/dashboard/GoalsSnapshot.vue';
import InsightsList from '../components/dashboard/InsightsList.vue';
import MonthSummary from '../components/dashboard/MonthSummary.vue';
import NetWorthCard from '../components/dashboard/NetWorthCard.vue';
import RemindersSnapshot from '../components/dashboard/RemindersSnapshot.vue';
import UpcomingList from '../components/dashboard/UpcomingList.vue';
import Button from '../components/ui/Button.vue';
import Card from '../components/ui/Card.vue';
import EmptyState from '../components/ui/EmptyState.vue';
import Icon from '../components/ui/Icon.vue';
import StatCard from '../components/ui/StatCard.vue';

const KIND_ICONS = Object.freeze({
  income: 'arrow-down',
  expense: 'arrow-up',
  transfer: 'arrow-left-right',
});

const app = useAppStore();
const reference = useReferenceStore();
const router = useRouter();
const { money, signed } = useMoney();
const { formatDate } = useDate();
const { toast } = useToast();

const ready = ref(false);
const {
  data,
  error,
  loading: fetching,
  reload,
} = useAsync(() => api.dashboard.get());

const dashboard = computed(() => data.value);
const loading = computed(() => !ready.value || fetching.value);

watch(error, (cause) => {
  if (cause) {
    toast.error(cause.message);
  }
});

/**
 * @param {object} item recent transaction
 * @returns {string} the signed amount in its own currency
 */
function amountText(item) {
  if (item.kind === 'income') {
    return signed(item.amount, item.currency);
  }
  if (item.kind === 'expense') {
    return money(-item.amount, item.currency);
  }
  const source = money(-item.amount, item.currency);
  const crossCurrency =
    item.toCurrency &&
    item.toCurrency !== item.currency &&
    item.toAmount != null;
  return crossCurrency
    ? `${source} \u2192 ${money(item.toAmount, item.toCurrency)}`
    : source;
}

/**
 * @param {object} item recent transaction
 * @returns {string} tone class of the amount
 */
function amountClass(item) {
  return `amount-${item.kind}`;
}

/**
 * @param {object} item recent transaction
 * @returns {string} icon name of the transaction kind
 */
function kindIcon(item) {
  return KIND_ICONS[item.kind] ?? 'receipt-text';
}

/**
 * @param {object} item recent transaction
 * @returns {string} display name of its category
 */
function categoryName(item) {
  return reference.categoryById(item.categoryId)?.name ?? 'Uncategorized';
}

/**
 * Loads the dashboard and clears the initial loading flag.
 *
 * @returns {Promise<void>}
 */
async function load() {
  await reload();
  ready.value = true;
}

onMounted(async () => {
  try {
    if (!reference.loaded) {
      await reference.refresh();
    }
  } catch (cause) {
    toast.error(cause.message);
  }
  await load();
});

/** Opens the new transaction drawer. */
function newTransaction() {
  router.push('/transactions/new');
}

/**
 * Posts the next occurrence of one recurring rule, then reloads the dashboard
 * and the reference data.
 *
 * @param {string} ruleId recurring rule id
 * @returns {Promise<void>}
 */
async function markPaid(ruleId) {
  try {
    await api.recurring.post(ruleId);
    toast.success('Bill marked paid.');
  } catch (cause) {
    toast.error(cause.message);
    return;
  }
  await Promise.allSettled([load(), reference.refresh()]);
}

/**
 * Skips the next occurrence of one recurring rule, then reloads the dashboard
 * and the reference data.
 *
 * @param {string} ruleId recurring rule id
 * @returns {Promise<void>}
 */
async function skip(ruleId) {
  try {
    await api.recurring.skip(ruleId);
    toast.success('Bill skipped.');
  } catch (cause) {
    toast.error(cause.message);
    return;
  }
  await Promise.allSettled([load(), reference.refresh()]);
}
</script>

<template>
  <section
    class="dashboard-view"
    data-view="dashboard"
    :data-loading="loading ? 'true' : undefined"
  >
    <header class="view-header">
      <div>
        <h2>Dashboard</h2>
        <p v-if="dashboard" class="muted">
          As of {{ formatDate(dashboard.asOf) }}
        </p>
      </div>
      <div class="view-actions">
        <Button variant="primary" @click="newTransaction">
          <Icon name="plus" :size="16" />
          New transaction
        </Button>
      </div>
    </header>

    <div v-if="error && !dashboard" class="view-error" role="alert">
      <Icon name="circle-alert" :size="16" />
      <span>{{ error.message }}</span>
      <Button variant="ghost" size="sm" @click="load">Retry</Button>
    </div>

    <template v-if="dashboard">
      <div class="stat-row">
        <NetWorthCard
          :net-worth="dashboard.netWorth"
          :change="dashboard.netWorthChange30d"
          :currency="app.baseCurrency"
          :history="dashboard.netWorthHistory"
          :by-currency="dashboard.byCurrency"
        />
        <StatCard
          data-stat="cash"
          label="Cash and bank"
          :value="money(dashboard.groups.cash, app.baseCurrency)"
          icon="wallet"
          :hint="app.baseCurrency"
        />
        <StatCard
          data-stat="investments"
          label="Investments"
          :value="money(dashboard.groups.investments, app.baseCurrency)"
          icon="trending-up"
          :hint="app.baseCurrency"
        />
        <StatCard
          data-stat="debt"
          label="Card debt"
          :value="money(dashboard.groups.debt, app.baseCurrency)"
          icon="credit-card"
          hint="Owed"
          tone="warning"
        />
      </div>

      <MonthSummary
        :income="dashboard.month.income"
        :expenses="dashboard.month.expenses"
        :budget-total="dashboard.month.budgetTotal"
        :budget-spent="dashboard.month.budgetSpent"
        :savings-rate="dashboard.month.savingsRate"
        :currency="app.baseCurrency"
      />

      <div class="dashboard-grid">
        <Card title="Recent transactions" class="recent-card">
          <EmptyState
            v-if="dashboard.recentTransactions.length === 0"
            icon="receipt-text"
            title="No transactions yet"
            description="Record your first transaction to see it here."
          >
            <template #action>
              <Button variant="primary" size="sm" @click="newTransaction">
                New transaction
              </Button>
            </template>
          </EmptyState>
          <ul v-else class="recent-list">
            <li v-for="item in dashboard.recentTransactions" :key="item.id">
              <a class="recent-row" :href="`#/transactions/${item.id}/edit`">
                <span class="recent-icon" aria-hidden="true">
                  <Icon :name="kindIcon(item)" :size="16" />
                </span>
                <span class="recent-info">
                  <span class="recent-payee">
                    {{ item.payee || categoryName(item) }}
                  </span>
                  <span class="recent-meta muted">
                    {{ formatDate(item.date) }} · {{ categoryName(item) }}
                  </span>
                </span>
                <span class="recent-amount numeric" :class="amountClass(item)">
                  {{ amountText(item) }}
                </span>
              </a>
            </li>
          </ul>
        </Card>

        <UpcomingList
          :items="dashboard.upcoming"
          @post="markPaid"
          @skip="skip"
        />
        <InsightsList :insights="dashboard.insights" />
        <HealthScoreCard />
      </div>

      <div class="dashboard-grid">
        <ForecastCard />
        <RemindersSnapshot />
        <BudgetsSnapshot :budgets="dashboard.budgetsNearLimit" />
        <GoalsSnapshot :goals="dashboard.goals" />
      </div>
    </template>
  </section>
</template>

<style scoped>
.dashboard-view {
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
  gap: var(--space-3);
  align-items: center;
}

.view-error {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  padding: var(--space-4);
  color: var(--danger);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}

.stat-row {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--space-3);
}

.stat-row > *,
.dashboard-grid > * {
  min-width: 0;
}

.dashboard-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr));
  gap: var(--space-4);
  align-items: start;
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

.recent-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}

.recent-row {
  display: flex;
  gap: var(--space-3);
  align-items: center;
  padding: var(--space-2);
  color: var(--text);
  border-radius: var(--radius-s);
  transition: background-color var(--transition-fast);
}

.recent-row:hover {
  background: var(--surface-2);
  text-decoration: none;
}

.recent-icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  color: var(--text-muted);
  background: var(--surface-2);
  border-radius: 50%;
}

.recent-info {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.recent-payee {
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.recent-meta {
  overflow: hidden;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.recent-amount {
  font-weight: 600;
  white-space: nowrap;
}

.amount-income {
  color: var(--income);
}

.amount-expense {
  color: var(--expense);
}

.amount-transfer {
  color: var(--transfer);
}

/* Four stat cards stay on one row, wrap to an even two by two, then stack. */
@media (max-width: 1160px) {
  .stat-row {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .dashboard-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .recent-amount {
    min-width: 0;
    overflow-wrap: anywhere;
    white-space: normal;
  }
}

@media (min-width: 1120px) and (max-width: 1160px) {
  .stat-row {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }

  .dashboard-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 584px) {
  .stat-row {
    grid-template-columns: minmax(0, 1fr);
  }
}

/* Two panels need room; below that a single column reads better. */
@media (max-width: 944px) {
  .dashboard-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
