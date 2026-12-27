<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import api from '../api/index.js';
import { useAppStore } from '../stores/app.js';
import { useReferenceStore } from '../stores/reference.js';
import { useDate } from '../composables/useDate.js';
import { useMoney } from '../composables/useMoney.js';
import { useToast } from '../composables/useToast.js';
import { useDeletionUndo } from '../composables/useDeletionUndo.js';
import Button from '../components/ui/Button.vue';
import Card from '../components/ui/Card.vue';
import EmptyState from '../components/ui/EmptyState.vue';
import Icon from '../components/ui/Icon.vue';
import ProgressBar from '../components/ui/ProgressBar.vue';
import TransactionTable from '../components/transactions/TransactionTable.vue';

const TYPE_LABELS = Object.freeze({
  checking: 'Checking',
  savings: 'Savings',
  cash: 'Cash',
  credit: 'Credit card',
  investment: 'Investment',
  loan: 'Loan',
  other: 'Other',
});

const TYPE_ICONS = Object.freeze({
  checking: 'landmark',
  savings: 'piggy-bank',
  cash: 'wallet',
  credit: 'credit-card',
  investment: 'trending-up',
  loan: 'hand-coins',
  other: 'circle-dollar-sign',
});

const route = useRoute();
const router = useRouter();
const app = useAppStore();
const reference = useReferenceStore();
const { money } = useMoney();
const { monthLabel, monthOf, monthRange, today } = useDate();
const { toast, confirm } = useToast();
const showDeletionUndo = useDeletionUndo();

const account = ref(null);
const transactions = ref([]);
const total = ref(0);
const loading = ref(true);
const error = ref(null);

const accountId = computed(() => String(route.params.id ?? ''));

const currency = computed(() => account.value?.currency ?? app.baseCurrency);
const month = computed(() => monthOf(today()));
const monthRangeValue = computed(() => monthRange(month.value));

const monthTotals = computed(() => {
  const { start, end } = monthRangeValue.value;
  const totals = { income: 0, expense: 0 };
  for (const item of transactions.value) {
    if (!item.date || item.date < start || item.date > end) {
      continue;
    }
    if (item.kind === 'income') {
      totals.income += item.amount ?? 0;
    } else if (item.kind === 'expense') {
      totals.expense += item.amount ?? 0;
    } else if (item.kind === 'transfer') {
      if (item.accountId === accountId.value) {
        totals.expense += item.amount ?? 0;
      }
      if (item.toAccountId === accountId.value) {
        totals.income += item.toAmount ?? item.amount ?? 0;
      }
    }
  }
  return totals;
});

const utilizationTone = computed(() => {
  const utilization = account.value?.utilization ?? 0;
  if (utilization > 0.9) {
    return 'danger';
  }
  if (utilization > 0.3) {
    return 'warning';
  }
  return 'income';
});

/**
 * Loads the account and its transactions in parallel.
 *
 * @returns {Promise<void>}
 */
async function load() {
  loading.value = true;
  error.value = null;
  try {
    const [accountResponse, transactionResponse] = await Promise.all([
      api.accounts.get(accountId.value),
      api.transactions.list({
        accountId: accountId.value,
        sort: 'date,desc',
        limit: 200,
      }),
    ]);
    account.value = accountResponse;
    transactions.value = Array.isArray(transactionResponse?.items)
      ? transactionResponse.items
      : [];
    total.value = Number(
      transactionResponse?.total ?? transactions.value.length,
    );
  } catch (cause) {
    error.value = cause;
    account.value = null;
    transactions.value = [];
    total.value = 0;
  } finally {
    loading.value = false;
  }
}

/**
 * Reloads only the transaction list, keeping the account header.
 *
 * @returns {Promise<void>}
 */
async function loadTransactions() {
  try {
    const response = await api.transactions.list({
      accountId: accountId.value,
      sort: 'date,desc',
      limit: 200,
    });
    transactions.value = Array.isArray(response?.items) ? response.items : [];
    total.value = Number(response?.total ?? transactions.value.length);
  } catch (cause) {
    toast.error(cause.message);
  }
}

/**
 * @param {object} item transaction list item
 * @returns {void}
 */
function openEdit(item) {
  router.push(`/transactions/${item.id}/edit`);
}

/**
 * @param {object} item transaction list item
 * @returns {void}
 */
function duplicate(item) {
  const query = {
    kind: item.kind,
    account: item.accountId,
    toAccountId: item.toAccountId ?? '',
    category: item.categoryId ?? '',
    amount: String(item.amount ?? ''),
    prefillPayee: item.payee ?? '',
    prefillNote: item.note ?? '',
    prefillStatus: item.status ?? '',
  };
  for (const [key, value] of Object.entries(query)) {
    if (value === '' || value === null) {
      delete query[key];
    }
  }
  router.push({ path: '/transactions/new', query });
}

/**
 * @param {object} item transaction list item
 * @returns {Promise<void>}
 */
async function toggleStatus(item) {
  const status = item.status === 'cleared' ? 'pending' : 'cleared';
  try {
    await api.transactions.update(item.id, { status });
    toast.success(`Marked ${status}.`);
    await loadTransactions();
  } catch (cause) {
    toast.error(cause.message);
  }
}

/**
 * @param {object} item transaction list item
 * @returns {Promise<void>}
 */
async function removeTransaction(item) {
  const accepted = await confirm({
    title: 'Delete transaction?',
    message: `"${item.payee || 'This transaction'}" will be moved to recovery for 30 days.`,
    confirmLabel: 'Delete',
    danger: true,
  });
  if (!accepted) {
    return;
  }
  try {
    const recovery = await api.transactions.remove(item.id);
    showDeletionUndo(recovery, 'transaction', async () => {
      await load();
      await reference.refresh();
    });
    await load();
    await reference.refresh();
  } catch (cause) {
    toast.error(cause.message);
  }
}

/**
 * @returns {void}
 */
function recordTransaction() {
  router.push({
    path: '/transactions/new',
    query: { account: accountId.value },
  });
}

/**
 * @param {string} type account type
 * @returns {string} icon name of the type
 */
function iconFor(type) {
  return TYPE_ICONS[type] ?? 'wallet';
}

/**
 * @param {string} type account type
 * @returns {string} human label of the type
 */
function typeLabel(type) {
  return TYPE_LABELS[type] ?? type;
}

watch(accountId, load);
onMounted(load);
</script>

<template>
  <section
    class="account-detail-view"
    data-view="account-detail"
    :data-loading="loading ? 'true' : undefined"
  >
    <a class="back-link" href="#/accounts">
      <Icon name="arrow-left" :size="16" />
      Accounts
    </a>

    <div v-if="error && !loading" class="detail-error" role="alert">
      <Icon name="circle-alert" :size="16" />
      <span>{{ error.message }}</span>
      <Button variant="ghost" size="sm" @click="load">Retry</Button>
    </div>

    <template v-else-if="account">
      <header class="balance-header">
        <div class="balance-identity">
          <span class="balance-icon" aria-hidden="true">
            <Icon :name="iconFor(account.type)" :size="24" />
          </span>
          <div>
            <h2>{{ account.name }}</h2>
            <p class="muted">
              {{ typeLabel(account.type) }} · {{ account.currency }}
            </p>
          </div>
        </div>
        <div class="balance-figure">
          <span class="balance-native numeric">
            {{ money(account.balance, account.currency) }}
          </span>
          <span
            v-if="account.currency !== app.baseCurrency"
            class="balance-base muted numeric"
            :data-base-value="money(account.balanceBase, app.baseCurrency)"
          >
            {{ money(account.balanceBase, app.baseCurrency) }} in
            {{ app.baseCurrency }}
          </span>
        </div>
      </header>

      <div class="detail-grid">
        <Card title="This month">
          <div class="month-summary">
            <span class="month-label muted">{{ monthLabel(month) }}</span>
            <div class="month-metric">
              <span class="muted">Money in</span>
              <span class="month-value numeric month-income">
                {{ money(monthTotals.income, currency) }}
              </span>
            </div>
            <div class="month-metric">
              <span class="muted">Money out</span>
              <span class="month-value numeric month-expense">
                {{ money(monthTotals.expense, currency) }}
              </span>
            </div>
          </div>
        </Card>

        <Card v-if="account.type === 'credit'" title="Card usage">
          <div class="card-usage">
            <div class="usage-line">
              <span class="muted">Owed</span>
              <span class="numeric">{{
                money(account.owed, account.currency)
              }}</span>
            </div>
            <div class="usage-line">
              <span class="muted">Available</span>
              <span class="numeric">
                {{ money(account.available, account.currency) }}
              </span>
            </div>
            <ProgressBar
              :value="(account.utilization ?? 0) * 100"
              :tone="utilizationTone"
              label="Utilization"
            />
          </div>
        </Card>

        <Card v-else-if="account.type === 'investment'" title="Investments">
          <div class="card-usage">
            <div class="usage-line">
              <span class="muted">Cash</span>
              <span class="numeric">{{
                money(account.cash, account.currency)
              }}</span>
            </div>
            <div class="usage-line">
              <span class="muted">Holdings</span>
              <span class="numeric">
                {{ money(account.holdingsValue, account.currency) }}
              </span>
            </div>
          </div>
        </Card>
      </div>

      <div class="detail-actions">
        <Button variant="primary" @click="recordTransaction">
          <Icon name="plus" :size="16" />
          Record transaction
        </Button>
        <a v-if="account.type === 'credit'" class="related-link" href="#/cards">
          <Icon name="credit-card" :size="16" />
          View cards
        </a>
        <a
          v-if="account.type === 'investment'"
          class="related-link"
          href="#/investments"
        >
          <Icon name="chart-line" :size="16" />
          View investments
        </a>
      </div>

      <Card
        title="Transactions"
        :subtitle="`${total} ${total === 1 ? 'transaction' : 'transactions'}`"
      >
        <EmptyState
          v-if="transactions.length === 0"
          icon="receipt-text"
          title="No transactions for this account"
          description="Record a transaction to see it here."
        >
          <template #action>
            <Button variant="primary" @click="recordTransaction">
              <Icon name="plus" :size="16" />
              Record transaction
            </Button>
          </template>
        </EmptyState>
        <TransactionTable
          v-else
          :items="transactions"
          :base-currency="app.baseCurrency"
          @edit="openEdit"
          @duplicate="duplicate"
          @toggle-status="toggleStatus"
          @delete="removeTransaction"
        />
      </Card>
    </template>
  </section>
</template>

<style scoped>
.account-detail-view {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  width: 100%;
  max-width: var(--layout-content-max);
  padding: var(--layout-gutter);
  margin: 0 auto;
}

.back-link {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  width: fit-content;
  color: var(--text-muted);
  font-weight: 600;
}

.back-link:hover {
  color: var(--text);
  text-decoration: none;
}

.detail-error {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  padding: var(--space-4);
  color: var(--danger);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}

.balance-header {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-4);
  align-items: center;
  justify-content: space-between;
  padding: var(--space-5);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}

.balance-identity {
  display: flex;
  gap: var(--space-3);
  align-items: center;
}

.balance-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 48px;
  color: var(--accent);
  background: var(--accent-soft);
  border-radius: 50%;
}

.balance-figure {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  text-align: right;
}

.balance-native {
  font-size: var(--font-size-stat);
  font-weight: 600;
  line-height: 1.2;
}

.balance-base {
  font-size: 12px;
}

.detail-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));
  gap: var(--space-4);
}

.detail-grid > * {
  min-width: 0;
}

.month-summary {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.month-label {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.month-metric,
.usage-line {
  display: flex;
  gap: var(--space-3);
  align-items: baseline;
  justify-content: space-between;
}

.month-value {
  font-weight: 600;
}

.month-income {
  color: var(--income);
}

.month-expense {
  color: var(--expense);
}

.card-usage {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.detail-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
}

.related-link {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  font-weight: 600;
}

.related-link:hover {
  text-decoration: none;
  color: var(--accent);
}
</style>
