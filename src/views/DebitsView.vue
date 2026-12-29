<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import api from '../api/index.js';
import { useAppStore } from '../stores/app.js';
import { useReferenceStore } from '../stores/reference.js';
import { addMonths, monthOf, today } from '../lib/date.js';
import { formatMoney } from '../lib/format.js';
import Button from '../components/ui/Button.vue';
import Card from '../components/ui/Card.vue';
import EmptyState from '../components/ui/EmptyState.vue';
import Icon from '../components/ui/Icon.vue';
import MonthInput from '../components/ui/MonthInput.vue';
import SelectInput from '../components/ui/SelectInput.vue';
import SpendingProgress from '../components/SpendingProgress.vue';
import WhatIfPreview from '../components/WhatIfPreview.vue';
import PayoffSummary from '../components/PayoffSummary.vue';

const PAGE_SIZE = 50;
const router = useRouter();
const app = useAppStore();
const reference = useReferenceStore();
const month = ref(monthOf(today()));
const accountId = ref('');
const currency = ref('');
const status = ref('all');
const page = ref(1);
const summary = ref([]);
const activity = ref({
  items: [],
  page: 1,
  pageSize: PAGE_SIZE,
  total: 0,
  totalPages: 0,
});
const loading = ref(false);
const error = ref(null);
const budgets = ref([]);
const previousSummary = ref([]);
const progressTransactions = ref([]);
const upcomingItems = ref([]);
const goals = ref([]);
let latestRequest = 0;

const bankAccounts = computed(() =>
  reference.accounts.filter(
    (account) =>
      !account.archived && ['checking', 'savings'].includes(account.type),
  ),
);
const accountEntries = computed(() =>
  bankAccounts.value.map((account) => ({
    id: account.id,
    label: `${account.name} (${account.currency})`,
  })),
);
const currencyEntries = computed(() =>
  [...new Set(summary.value.map((entry) => entry.currency))].map((code) => ({
    id: code,
    label: code,
  })),
);
const visibleSummary = computed(() =>
  summary.value.filter(
    (entry) => !currency.value || entry.currency === currency.value,
  ),
);
const pageCount = computed(() => activity.value.totalPages || 1);
const hasActivityFilters = computed(() =>
  Boolean(accountId.value || currency.value || status.value !== 'all'),
);
const monthLabel = computed(() =>
  new Intl.DateTimeFormat(app.locale, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${month.value}-01T00:00:00Z`)),
);
const accountCurrency = computed(
  () =>
    bankAccounts.value.find((account) => account.id === accountId.value)
      ?.currency,
);
const relevantCurrencies = computed(() =>
  accountCurrency.value
    ? [accountCurrency.value]
    : [...new Set(summary.value.map((item) => item.currency))],
);
const daysRemaining = computed(() => {
  const now = new Date();
  const currentMonth = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  if (month.value !== currentMonth) return null;
  return (
    new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0),
    ).getUTCDate() -
    now.getUTCDate() +
    1
  );
});
const debtAccounts = computed(() =>
  reference.accounts.filter(
    (item) =>
      ['credit', 'loan'].includes(item.type) &&
      (!item.archived || item.owed > 0),
  ),
);
const debtGoals = computed(() =>
  goals.value.filter(
    (goal) =>
      !goal.archived &&
      debtAccounts.value.some((item) => item.id === goal.accountId),
  ),
);
const upcomingForAccount = computed(() =>
  upcomingItems.value.filter(
    (item) =>
      (!accountId.value || item.accountId === accountId.value) &&
      ['bill', 'subscription'].includes(item.type),
  ),
);
const progressEntries = computed(() =>
  relevantCurrencies.value.flatMap((code) => {
    const currencyBudgets = budgets.value.filter(
      (budget) => budget.currency === code,
    );
    const budgetTransactions = progressTransactions.value.filter(
      (item) => item.currency === code && item.kind === 'expense',
    );
    const result = [];
    for (const budget of currencyBudgets) {
      const categories = reference.categories.filter((category) =>
        budget.scopeType === 'category'
          ? category.id === budget.scopeId
          : budget.scopeType === 'group'
            ? category.group === budget.scopeId
            : category.kind === 'expense',
      );
      const spent = budgetTransactions
        .filter(
          (item) =>
            categories.some((category) => category.name === item.category) &&
            item.status === 'cleared',
        )
        .reduce((sum, item) => sum + item.amountMinor, 0);
      const pending = budgetTransactions
        .filter(
          (item) =>
            categories.some((category) => category.name === item.category) &&
            item.status === 'pending',
        )
        .reduce((sum, item) => sum + item.amountMinor, 0);
      const previousSpent =
        previousSummary.value.find((item) => item.currency === code)
          ?.clearedExpenses ?? null;
      result.push({
        key: `${budget.scopeType}-${budget.scopeId ?? 'total'}-${code}`,
        title:
          budget.scopeType === 'category'
            ? (categories[0]?.name ?? 'Category')
            : budget.scopeType === 'group'
              ? budget.scopeId
              : 'Account spending',
        currency: code,
        limit: budget.amount,
        spent,
        pending,
        remaining: budget.amount - spent - pending,
        dailyAllowance:
          daysRemaining.value == null
            ? null
            : Math.floor(
                (budget.amount - spent - pending) / daysRemaining.value,
              ),
        previousSpent,
      });
    }
    return result;
  }),
);
const breakdown = computed(() =>
  ['essential', 'discretionary'].map((kind) => ({
    kind,
    title:
      kind === 'essential' ? 'Essential expenses' : 'Discretionary expenses',
    items: reference.categories.filter(
      (category) =>
        category.kind === 'expense' &&
        Boolean(category.essential) === (kind === 'essential'),
    ),
  })),
);
const rangeStart = computed(() =>
  activity.value.total === 0
    ? 0
    : (activity.value.page - 1) * activity.value.pageSize + 1,
);
const rangeEnd = computed(() =>
  Math.min(activity.value.page * activity.value.pageSize, activity.value.total),
);

const SUMMARY_FIELDS = Object.freeze([
  ['clearedExpenses', 'Cleared expenses'],
  ['debitCardPurchases', 'Debit-card purchases'],
  ['unclassifiedExpenses', 'Unclassified expenses'],
  ['transfersOut', 'Transfers out'],
  ['pendingExpenses', 'Pending expenses'],
]);
const STATUS_ENTRIES = Object.freeze([
  { id: 'all', label: 'All activity' },
  { id: 'cleared', label: 'Cleared activity' },
  { id: 'pending', label: 'Pending activity' },
]);
const PAYMENT_METHOD_LABELS = Object.freeze({
  debit: 'Debit card',
  direct_debit: 'Direct debit',
  cash: 'Cash',
  credit: 'Credit',
  other: 'Other',
});

async function load() {
  const request = ++latestRequest;
  loading.value = true;
  error.value = null;
  try {
    const response = await api.debits.list({
      month: month.value,
      accountId: accountId.value || undefined,
      status: status.value,
      page: page.value,
      pageSize: PAGE_SIZE,
    });
    if (request !== latestRequest) return;
    summary.value = response?.summary?.byCurrency ?? [];
    activity.value = response?.activity ?? {
      items: [],
      page: 1,
      pageSize: PAGE_SIZE,
      total: 0,
      totalPages: 0,
    };
    const previousMonth = monthOf(addMonths(`${month.value}-01`, -1));
    const [
      budgetResponse,
      priorResponse,
      upcomingResponse,
      goalResponse,
      spendingResponse,
    ] = await Promise.all([
      api.budgets.list(month.value),
      api.debits.list({
        month: previousMonth,
        accountId: accountId.value || undefined,
        status: 'all',
        page: 1,
        pageSize: PAGE_SIZE,
      }),
      api.recurring.upcoming(30),
      api.debtGoals.list(),
      api.debits.list({
        month: month.value,
        accountId: accountId.value || undefined,
        status: 'all',
        page: 1,
        pageSize: 50,
      }),
    ]);
    if (request !== latestRequest) return;
    budgets.value = budgetResponse?.items ?? budgetResponse ?? [];
    previousSummary.value = priorResponse?.summary?.byCurrency ?? [];
    upcomingItems.value = upcomingResponse?.items ?? [];
    goals.value = goalResponse?.items ?? [];
    progressTransactions.value = spendingResponse?.activity?.items ?? [];
  } catch (cause) {
    if (request !== latestRequest) return;
    error.value = cause;
    summary.value = [];
    activity.value = {
      items: [],
      page: 1,
      pageSize: PAGE_SIZE,
      total: 0,
      totalPages: 0,
    };
    budgets.value = [];
  } finally {
    if (request === latestRequest) loading.value = false;
  }
}

function setMonth(value) {
  if (value && /^\d{4}-\d{2}$/.test(value)) {
    month.value = value;
    page.value = 1;
  }
}

function shiftMonth(amount) {
  setMonth(monthOf(addMonths(`${month.value}-01`, amount)));
}

function setAccount(value) {
  accountId.value = value;
  page.value = 1;
}

function setStatus(value) {
  status.value = value;
  page.value = 1;
}

function clearActivityFilters() {
  accountId.value = '';
  currency.value = '';
  status.value = 'all';
  page.value = 1;
}

function goToPage(next) {
  if (next >= 1 && next <= pageCount.value) {
    page.value = next;
  }
}

function createExpense() {
  const query = { kind: 'expense' };
  if (accountId.value) query.accountId = accountId.value;
  router.push({ path: '/transactions/new', query });
}

function money(value, code) {
  return formatMoney(value, code, app.locale);
}

function editWhatIf(event) {
  if (event.type === 'recurring' && event.id) {
    router.push({
      path: '/recurring',
      query: { edit: event.id },
    });
  } else {
    router.push('/budgets');
  }
}

watch([month, accountId, status, page], load);

onMounted(async () => {
  if (!reference.loaded) {
    try {
      await reference.refresh();
    } catch (cause) {
      error.value = cause;
    }
  }
  await load();
});
</script>

<template>
  <section
    class="debits-view"
    data-view="debits"
    :data-loading="loading ? 'true' : undefined"
  >
    <header class="view-header">
      <div>
        <h2>Debits</h2>
        <p class="muted">
          Bank-account outflows by month, kept in their native currencies.
        </p>
      </div>
      <Button
        label="Quick entry"
        variant="secondary"
        @click="
          router.push({
            path: '/transactions',
            query: { entry: 'quick', entryAccount: accountId || undefined },
          })
        "
      />
      <Button
        label="Batch entry"
        variant="secondary"
        @click="
          router.push({
            path: '/transactions',
            query: { entry: 'batch', entryAccount: accountId || undefined },
          })
        "
      />
      <Button variant="primary" @click="createExpense">
        <Icon name="plus" :size="16" />
        New bank expense
      </Button>
    </header>

    <div class="filters" aria-label="Debit activity filters">
      <div class="month-control">
        <Button
          variant="ghost"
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
        <span class="month-label" aria-live="polite">{{ monthLabel }}</span>
        <Button variant="ghost" aria-label="Next month" @click="shiftMonth(1)">
          <Icon name="chevron-right" :size="16" />
        </Button>
      </div>
      <div class="filter-control">
        <SelectInput
          :model-value="accountId"
          :entries="accountEntries"
          label="Bank account"
          placeholder="All checking and savings"
          @update:model-value="setAccount"
        />
      </div>
      <div class="filter-control">
        <SelectInput
          v-model="currency"
          :entries="currencyEntries"
          label="Currency"
          placeholder="All currencies"
        />
      </div>
      <div class="filter-control">
        <SelectInput
          :model-value="status"
          :entries="STATUS_ENTRIES"
          label="Activity status"
          @update:model-value="setStatus"
        />
      </div>
      <Button
        v-if="hasActivityFilters"
        variant="ghost"
        @click="clearActivityFilters"
      >
        Clear filters
      </Button>
    </div>

    <div v-if="error" class="view-error" role="alert">
      <Icon name="circle-alert" :size="16" />
      <span>{{ error.message }}</span>
      <Button variant="ghost" size="sm" @click="load">Retry</Button>
    </div>

    <section v-else class="summary-section" aria-label="Monthly debit summary">
      <h3>Monthly summary</h3>
      <div v-if="visibleSummary.length" class="summary-grid">
        <Card
          v-for="entry in visibleSummary"
          :key="entry.currency"
          class="currency-card"
        >
          <h4>{{ entry.currency }} summary</h4>
          <dl>
            <div v-for="[field, label] in SUMMARY_FIELDS" :key="field">
              <dt>{{ label }}</dt>
              <dd>{{ money(entry[field] ?? 0, entry.currency) }}</dd>
            </div>
          </dl>
        </Card>
      </div>
      <p v-else-if="!loading" class="muted">
        No debit totals for this selection.
      </p>
    </section>

    <section class="spending-section" aria-label="Budget progress">
      <h3>Budget progress</h3>
      <p v-if="!progressEntries.length" class="muted">
        No budgets are set for this month and currency.
      </p>
      <div class="progress-grid">
        <SpendingProgress
          v-for="entry in progressEntries"
          :key="entry.key"
          :title="entry.title"
          :currency="entry.currency"
          :limit="entry.limit"
          :spent="entry.spent"
          :pending="entry.pending"
          :remaining="entry.remaining"
          :daily-allowance="entry.dailyAllowance"
          :previous-spent="entry.previousSpent"
          :previous-month="monthOf(addMonths(`${month}-01`, -1))"
          :format-money="money"
        />
      </div>
    </section>

    <section class="spending-section" aria-label="Expense categories">
      <h3>Expense categories</h3>
      <p class="muted">Categories are grouped by their essential setting.</p>
      <div class="progress-grid">
        <Card v-for="group in breakdown" :key="group.kind">
          <h4>{{ group.title }}</h4>
          <p v-if="!group.items.length" class="muted">No categories.</p>
          <ul v-else>
            <li v-for="category in group.items" :key="category.id">
              {{ category.name }}
            </li>
          </ul>
        </Card>
      </div>
      <RouterLink to="/settings"
        >Edit categories and essential markers</RouterLink
      >
    </section>

    <Card class="outflows-card">
      <h3>Upcoming bank-account payments</h3>
      <p v-if="!accountId" class="muted">
        Select a bank account to see its upcoming payments.
      </p>
      <p v-else-if="!upcomingForAccount.length" class="muted">
        No scheduled payments in the next 30 days.
      </p>
      <ul v-else>
        <li
          v-for="item in upcomingForAccount"
          :key="`${item.ruleId}-${item.date}`"
        >
          <RouterLink
            :to="{ path: '/recurring', query: { edit: item.ruleId } }"
          >
            {{ item.name }}
          </RouterLink>
          <span>{{ item.date }} · {{ money(item.amount, item.currency) }}</span>
        </li>
      </ul>
    </Card>

    <div class="tools-grid">
      <WhatIfPreview
        v-if="relevantCurrencies.length"
        :currency="currency || relevantCurrencies[0]"
        :recurring-rules="upcomingForAccount"
        :remaining="
          progressEntries.find(
            (entry) => entry.currency === (currency || relevantCurrencies[0]),
          )?.remaining ?? 0
        "
        :daily-allowance="
          progressEntries.find(
            (entry) => entry.currency === (currency || relevantCurrencies[0]),
          )?.dailyAllowance ?? 0
        "
        :cash-flow="
          (visibleSummary.find(
            (entry) => entry.currency === (currency || relevantCurrencies[0]),
          )?.clearedExpenses ?? 0) * -1
        "
        :debt-capacity="
          Math.max(
            0,
            progressEntries.find(
              (entry) => entry.currency === (currency || relevantCurrencies[0]),
            )?.remaining ?? 0,
          )
        "
        :format-money="money"
        @edit="editWhatIf"
      />
      <PayoffSummary
        :goals="debtGoals"
        :debts="debtAccounts"
        :format-money="money"
      />
    </div>

    <Card class="activity-card">
      <h3>Activity</h3>
      <p v-if="status === 'pending'" class="muted">
        Pending activity is shown separately from cleared totals.
      </p>
      <div v-if="error" class="muted">Activity is unavailable.</div>
      <EmptyState
        v-else-if="!loading && activity.items.length === 0"
        icon="receipt-text"
        title="No debit activity"
        description="There are no matching bank expenses or transfers for this month."
      >
        <template #action>
          <Button variant="primary" @click="createExpense">
            <Icon name="plus" :size="16" />
            New bank expense
          </Button>
        </template>
      </EmptyState>
      <div
        v-else-if="activity.items.length"
        class="table-scroll compact-table-wide"
      >
        <table>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Payee</th>
              <th scope="col">Category</th>
              <th scope="col">Account</th>
              <th scope="col">Payment method</th>
              <th scope="col">Amount</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in activity.items" :key="item.id">
              <td>{{ item.date }}</td>
              <td data-label="Payee">
                <RouterLink
                  class="row-link"
                  :to="`/transactions/${encodeURIComponent(item.id)}/edit`"
                >
                  {{ item.payee || item.description || 'Transaction' }}
                </RouterLink>
              </td>
              <td data-label="Category">
                {{ item.category || 'Uncategorized' }}
              </td>
              <td data-label="Account">{{ item.accountName }}</td>
              <td data-label="Payment method">
                {{
                  PAYMENT_METHOD_LABELS[item.paymentMethod] || 'Not specified'
                }}
              </td>
              <td data-label="Amount">
                {{ item.currency }} {{ money(item.amountMinor, item.currency) }}
              </td>
              <td data-label="Status">
                {{ item.status === 'pending' ? 'Pending' : 'Cleared' }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else-if="loading" class="muted loading-message" role="status">
        Loading debit activity…
      </p>
    </Card>

    <nav
      v-if="activity.total > 0"
      class="pagination"
      aria-label="Debit activity pagination"
    >
      <span class="muted"
        >{{ rangeStart }}-{{ rangeEnd }} of {{ activity.total }}</span
      >
      <div class="pagination-actions">
        <Button
          variant="ghost"
          size="sm"
          aria-label="Previous page"
          :disabled="page <= 1 || loading"
          @click="goToPage(page - 1)"
        >
          <Icon name="chevron-left" :size="16" /> Previous
        </Button>
        <span class="muted">Page {{ activity.page }} of {{ pageCount }}</span>
        <Button
          variant="ghost"
          size="sm"
          aria-label="Next page"
          :disabled="page >= pageCount || loading"
          @click="goToPage(page + 1)"
        >
          Next <Icon name="chevron-right" :size="16" />
        </Button>
      </div>
    </nav>
  </section>
</template>

<style scoped>
.debits-view {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  width: 100%;
  max-width: var(--layout-content-max);
  padding: var(--layout-gutter);
  margin: 0 auto;
}

.view-header,
.filters,
.month-control,
.pagination,
.pagination-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: flex-end;
  justify-content: space-between;
}

.filters {
  justify-content: flex-start;
  align-items: end;
  padding: var(--space-4);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}

.month-control {
  align-items: end;
}

.month-label {
  align-self: center;
  font-weight: 600;
}

.filter-control {
  flex: 1 1 190px;
  min-width: min(190px, 100%);
  max-width: 280px;
}

.summary-section,
.activity-card,
.spending-section,
.outflows-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.progress-grid,
.tools-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr));
  gap: var(--space-3);
}
.outflows-card ul {
  display: grid;
  gap: var(--space-2);
  padding-left: var(--space-4);
}
.outflows-card li {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: var(--space-2);
}

.summary-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr));
  gap: var(--space-3);
}

.currency-card h4 {
  margin-bottom: var(--space-3);
}

.currency-card dl {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin: 0;
}

.currency-card dl > div {
  display: flex;
  justify-content: space-between;
  gap: var(--space-3);
}

.currency-card dt {
  color: var(--text-muted);
}

.currency-card dd {
  margin: 0;
  font-variant-numeric: tabular-nums;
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

.table-scroll {
  overflow-x: auto;
}

table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
}

th,
td {
  padding: var(--space-3);
  border-bottom: 1px solid var(--border);
  overflow-wrap: anywhere;
}

th {
  color: var(--text-muted);
  font-size: 12px;
}

td:nth-child(6) {
  font-variant-numeric: tabular-nums;
}

.row-link {
  color: var(--accent);
  text-align: left;
}

.row-link:hover {
  text-decoration: underline;
}

.pagination-actions {
  align-items: center;
}

@media (max-width: 700px) {
  .view-header {
    align-items: flex-start;
  }
}
</style>
