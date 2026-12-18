<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import api from '../api/index.js';
import { useAppStore } from '../stores/app.js';
import { useReferenceStore } from '../stores/reference.js';
import { useAsync } from '../composables/useAsync.js';
import { useDate } from '../composables/useDate.js';
import { useMoney } from '../composables/useMoney.js';
import { useToast } from '../composables/useToast.js';
import ActivityDrawer from '../components/investments/ActivityDrawer.vue';
import AllocationDonut from '../components/investments/AllocationDonut.vue';
import HoldingTable from '../components/investments/HoldingTable.vue';
import PortfolioHistory from '../components/investments/PortfolioHistory.vue';
import PriceModal from '../components/investments/PriceModal.vue';
import Badge from '../components/ui/Badge.vue';
import Button from '../components/ui/Button.vue';
import Card from '../components/ui/Card.vue';
import EmptyState from '../components/ui/EmptyState.vue';
import Icon from '../components/ui/Icon.vue';
import Modal from '../components/ui/Modal.vue';
import SelectInput from '../components/ui/SelectInput.vue';
import StatCard from '../components/ui/StatCard.vue';
import TextInput from '../components/ui/TextInput.vue';

const router = useRouter();
const app = useAppStore();
const reference = useReferenceStore();
const { money, signed, percent } = useMoney();
const { formatDate } = useDate();
const { toast, confirm } = useToast();

const ASSET_CLASS_ENTRIES = Object.freeze([
  { id: 'stock', label: 'Stock' },
  { id: 'etf', label: 'ETF' },
  { id: 'fund', label: 'Fund' },
  { id: 'bond', label: 'Bond' },
  { id: 'crypto', label: 'Crypto' },
  { id: 'cash', label: 'Cash' },
  { id: 'other', label: 'Other' },
]);

const ready = ref(false);
const priceOpen = ref(false);
const priceHolding = ref(null);
const activityOpen = ref(false);
const activityDefaultMode = ref('existing');
const editOpen = ref(false);
const editingHolding = ref(null);
const editSaving = ref(false);
const editError = ref('');
const editForm = reactive({ name: '', assetClass: 'stock', note: '' });

const {
  data: portfolioData,
  error: portfolioError,
  loading: portfolioLoading,
  reload: reloadPortfolio,
} = useAsync(() => api.investments.portfolio());

const {
  data: historyData,
  error: historyError,
  loading: historyLoading,
  reload: reloadHistory,
} = useAsync(() => api.investments.history(12));

const {
  data: activityData,
  error: activityError,
  loading: activityLoading,
  reload: reloadActivities,
} = useAsync(() => api.investments.activities({ limit: 50 }));

const baseCurrency = computed(() => app.baseCurrency);
const locale = computed(() => app.locale);

const loading = computed(
  () =>
    !ready.value ||
    portfolioLoading.value ||
    historyLoading.value ||
    activityLoading.value,
);

const holdings = computed(() => portfolioData.value?.holdings ?? []);
const historyItems = computed(() => historyData.value?.items ?? []);
const activityItems = computed(() =>
  (activityData.value?.items ?? []).slice(0, 50),
);
const investmentAccounts = computed(
  () => reference.accountsByType.investment ?? [],
);

const totalValue = computed(() => portfolioData.value?.totalValue ?? 0);
const totalCost = computed(() => portfolioData.value?.totalCost ?? 0);
const totalGain = computed(() => portfolioData.value?.totalGain ?? 0);
const totalGainPct = computed(() => portfolioData.value?.totalGainPct ?? 0);
const brokerageCash = computed(() => portfolioData.value?.cash ?? 0);

const gainTone = computed(() => {
  if (totalGain.value > 0) {
    return 'up';
  }
  return totalGain.value < 0 ? 'down' : 'neutral';
});

const currencyTotals = computed(() => {
  const totals = new Map();
  for (const holding of holdings.value) {
    totals.set(
      holding.currency,
      (totals.get(holding.currency) ?? 0) + holding.value,
    );
  }
  return [...totals.entries()].map(([currency, value]) => ({
    currency,
    value,
  }));
});

const brokerageAccountId = computed(
  () => investmentAccounts.value[0]?.id ?? '',
);

const dividendCategory = computed(
  () =>
    reference.categories.find(
      (category) => category.name === 'Investment income',
    ) ?? null,
);

const dividendTarget = computed(() => {
  const query = { kind: 'income' };
  if (brokerageAccountId.value) {
    query.account = brokerageAccountId.value;
  }
  if (dividendCategory.value) {
    query.category = dividendCategory.value.id;
  }
  return { path: '/transactions/new', query };
});

const loadError = computed(
  () => portfolioError.value ?? historyError.value ?? activityError.value,
);

watch([portfolioError, historyError, activityError], (errors) => {
  for (const error of errors) {
    if (error) {
      toast.error(error.message);
    }
  }
});

/**
 * Reloads the portfolio, history and activity ledger after a mutation.
 *
 * @returns {Promise<void>}
 */
async function reloadInvestments() {
  await Promise.all([reloadPortfolio(), reloadHistory(), reloadActivities()]);
}

/**
 * Reloads the portfolio and its history after a manual price update.
 *
 * @returns {Promise<void>}
 */
async function onPriceSaved() {
  await Promise.all([reloadPortfolio(), reloadHistory()]);
}

/**
 * Reloads everything after a holding or activity mutation, including the
 * account balances in the reference store.
 *
 * @returns {Promise<void>}
 */
async function onActivitySaved() {
  activityOpen.value = false;
  await reloadInvestments();
  try {
    await reference.refresh();
  } catch (error) {
    toast.error(error.message);
  }
}

/**
 * @param {object} holding holding of the clicked price
 * @returns {void}
 */
function openPrice(holding) {
  priceHolding.value = holding;
  priceOpen.value = true;
}

/**
 * @param {'existing'|'new'} mode form mode the drawer starts in
 * @returns {void}
 */
function openActivity(mode) {
  activityDefaultMode.value = mode;
  activityOpen.value = true;
}

/**
 * @param {object} holding holding to edit
 * @returns {void}
 */
function openEdit(holding) {
  editingHolding.value = holding;
  editForm.name = holding.name;
  editForm.assetClass = holding.assetClass;
  editForm.note = holding.note ?? '';
  editError.value = '';
  editOpen.value = true;
}

/**
 * Saves the editable holding fields.
 *
 * @returns {Promise<void>}
 */
async function saveEdit() {
  if (editSaving.value || !editingHolding.value) {
    return;
  }
  editError.value = '';
  if (!editForm.name.trim()) {
    editError.value = 'Name is required.';
    return;
  }

  editSaving.value = true;
  try {
    await api.investments.updateHolding(editingHolding.value.id, {
      name: editForm.name.trim(),
      assetClass: editForm.assetClass,
      note: editForm.note.trim() === '' ? null : editForm.note.trim(),
    });
    toast.success('Holding updated.');
    editOpen.value = false;
    await reloadPortfolio();
  } catch (error) {
    editError.value = error.message;
    toast.error(error.message);
  } finally {
    editSaving.value = false;
  }
}

/**
 * Confirms and deletes a holding, naming the activities when the server
 * refuses because they reference it.
 *
 * @param {object} holding holding to delete
 * @returns {Promise<void>}
 */
async function removeHolding(holding) {
  const accepted = await confirm({
    title: 'Delete holding?',
    message: `"${holding.symbol} - ${holding.name}" will be removed permanently.`,
    confirmLabel: 'Delete',
    danger: true,
  });
  if (!accepted) {
    return;
  }

  try {
    await api.investments.removeHolding(holding.id);
    toast.success('Holding deleted.');
    await reloadInvestments();
  } catch (error) {
    const detail = Array.isArray(error.details) ? error.details[0] : null;
    if (error.code === 'IN_USE') {
      toast.error(
        `Holding is in use: ${detail?.message ?? 'it has activities.'}`,
      );
    } else {
      toast.error(error.message);
    }
  }
}

onMounted(async () => {
  if (!reference.loaded) {
    try {
      await reference.refresh();
    } catch (error) {
      toast.error(error.message);
    }
  }
  await reloadInvestments();
  ready.value = true;
});
</script>

<template>
  <section
    class="investments-view"
    data-view="investments"
    :data-loading="loading ? 'true' : undefined"
  >
    <header class="view-header">
      <div>
        <h2>Investments</h2>
        <p class="muted">
          {{ holdings.length }}
          {{ holdings.length === 1 ? 'holding' : 'holdings' }}
        </p>
      </div>
      <div class="view-actions">
        <Button variant="secondary" @click="openActivity('existing')">
          <Icon name="arrow-left-right" :size="16" />
          Record activity
        </Button>
        <RouterLink
          class="action-link"
          data-record-dividend
          :to="dividendTarget"
        >
          <Icon name="hand-coins" :size="16" />
          Record dividend
        </RouterLink>
      </div>
    </header>

    <div class="summary-strip">
      <StatCard
        label="Total value"
        :value="money(totalValue, baseCurrency)"
        icon="trending-up"
        data-summary="total-value"
      />
      <StatCard
        label="Cost basis"
        :value="money(totalCost, baseCurrency)"
        icon="coins"
        data-summary="total-cost"
      />
      <StatCard
        :class="['gain-stat', { 'is-negative': totalGain < 0 }]"
        label="Gain"
        :value="signed(totalGain, baseCurrency)"
        :hint="percent(totalGainPct)"
        :tone="gainTone"
        icon="chart-line"
        data-summary="gain"
      />
      <StatCard
        label="Cash"
        :value="money(brokerageCash, baseCurrency)"
        hint="In brokerage accounts"
        icon="wallet"
        data-summary="cash"
      />
    </div>

    <p
      v-if="currencyTotals.length > 1"
      class="currency-line muted"
      data-currency-line
    >
      <span>Native holdings:</span>
      <span
        v-for="entry in currencyTotals"
        :key="entry.currency"
        class="currency-entry numeric"
      >
        {{ entry.currency }} {{ money(entry.value, entry.currency) }}
      </span>
    </p>

    <div v-if="loadError" class="list-error" role="alert">
      <Icon name="circle-alert" :size="16" />
      <span>{{ loadError.message }}</span>
      <Button variant="ghost" size="sm" @click="reloadInvestments">
        Retry
      </Button>
    </div>

    <EmptyState
      v-else-if="!loading && investmentAccounts.length === 0"
      icon="wallet"
      title="No brokerage account yet"
      description="Add an investment account before recording holdings or activity."
    >
      <template #action>
        <Button variant="primary" @click="router.push('/accounts')">
          Go to accounts
        </Button>
      </template>
    </EmptyState>

    <EmptyState
      v-else-if="!loading && holdings.length === 0"
      icon="trending-up"
      title="No holdings yet"
      description="Add your first holding to start tracking your portfolio."
    >
      <template #action>
        <Button variant="primary" @click="openActivity('new')">
          <Icon name="plus" :size="16" />
          Add first holding
        </Button>
      </template>
    </EmptyState>

    <template v-else>
      <div class="investments-grid">
        <Card title="Holdings" class="holdings-card">
          <HoldingTable
            :holdings="holdings"
            @price-edit="openPrice"
            @edit="openEdit"
            @remove="removeHolding"
          />
        </Card>

        <div class="investment-chart-scroll" data-hscroll>
          <AllocationDonut
            :allocation="portfolioData?.allocation ?? {}"
            :currency="baseCurrency"
          />
        </div>
      </div>

      <div class="investment-chart-scroll" data-hscroll>
        <PortfolioHistory
          :items="historyItems"
          :currency="baseCurrency"
          :locale="locale"
        />
      </div>

      <Card title="Activity ledger" subtitle="The 50 newest activities">
        <div
          v-if="activityItems.length > 0"
          class="activity-table-wrap"
          data-hscroll
        >
          <table class="activity-table">
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Holding</th>
                <th scope="col">Side</th>
                <th scope="col" class="numeric">Quantity</th>
                <th scope="col" class="numeric">Price</th>
                <th scope="col" class="numeric">Fee</th>
                <th scope="col" class="numeric">Amount</th>
                <th scope="col" class="numeric">Realized gain</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="activity in activityItems"
                :key="activity.id"
                :data-activity-id="activity.id"
              >
                <td class="activity-date">{{ formatDate(activity.date) }}</td>
                <td>
                  <span class="activity-symbol">
                    {{ activity.holdingSymbol ?? 'Unknown' }}
                  </span>
                  <span v-if="activity.holdingName" class="activity-name muted">
                    {{ activity.holdingName }}
                  </span>
                </td>
                <td>
                  <Badge :tone="activity.type === 'buy' ? 'info' : 'warning'">
                    {{ activity.type === 'buy' ? 'Buy' : 'Sell' }}
                  </Badge>
                </td>
                <td class="numeric">{{ activity.quantity }}</td>
                <td class="numeric">
                  {{ money(activity.price, activity.currency) }}
                </td>
                <td class="numeric">
                  {{ money(activity.fee, activity.currency) }}
                </td>
                <td class="numeric">
                  {{ money(activity.amount, activity.currency) }}
                </td>
                <td class="numeric">
                  {{
                    activity.realizedGain === null ||
                    activity.realizedGain === undefined
                      ? 'n/a'
                      : signed(activity.realizedGain, activity.currency)
                  }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="muted activity-empty">No activity yet.</p>
      </Card>
    </template>

    <PriceModal
      :open="priceOpen"
      :holding="priceHolding"
      @close="priceOpen = false"
      @saved="onPriceSaved"
    />

    <ActivityDrawer
      :open="activityOpen"
      :holdings="holdings"
      :accounts="investmentAccounts"
      :default-mode="activityDefaultMode"
      @close="activityOpen = false"
      @saved="onActivitySaved"
    />

    <Modal
      :open="editOpen"
      title="Edit holding"
      size="sm"
      @close="editOpen = false"
    >
      <form class="edit-form" @submit.prevent="saveEdit">
        <TextInput v-model="editForm.name" label="Name" required />
        <SelectInput
          v-model="editForm.assetClass"
          :entries="ASSET_CLASS_ENTRIES"
          label="Asset class"
        />
        <TextInput v-model="editForm.note" label="Note" />
        <p v-if="editError" class="form-error" role="alert">
          {{ editError }}
        </p>
      </form>

      <template #footer>
        <Button variant="ghost" @click="editOpen = false">Cancel</Button>
        <Button variant="primary" :disabled="editSaving" @click="saveEdit">
          {{ editSaving ? 'Saving...' : 'Save holding' }}
        </Button>
      </template>
    </Modal>
  </section>
</template>

<style scoped>
.investments-view {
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
    flex: 1 1 350px;
    min-width: min(350px, 100%);
    justify-content: flex-end;
  }

  .view-actions > * {
    flex: 1 1 170px;
    min-width: min(170px, 100%);
  }
}

.action-link {
  display: inline-flex;
  gap: var(--space-2);
  align-items: center;
  padding: var(--space-2) var(--space-4);
  color: var(--text);
  font-weight: 600;
  white-space: nowrap;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-s);
  transition:
    border-color var(--transition-fast),
    background-color var(--transition-fast);
}

.action-link:hover {
  text-decoration: none;
  border-color: var(--text-muted);
}

.action-link:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.summary-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--space-3);
}

.summary-strip > *,
.investments-grid > * {
  min-width: 0;
}

.gain-stat :deep(.stat-value) {
  color: var(--income);
}

.gain-stat.is-negative :deep(.stat-value) {
  color: var(--expense);
}

.currency-line {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  font-size: 12px;
}

.currency-entry {
  font-weight: 600;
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

.investments-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.8fr) minmax(0, 1fr);
  gap: var(--space-3);
  align-items: start;
}

.holdings-card {
  min-width: 0;
}

.activity-table-wrap {
  width: 100%;
  min-width: 0;
  overflow-x: auto;
}

.activity-table {
  min-width: 720px;
}

.investment-chart-scroll {
  width: 100%;
  min-width: 0;
  overflow-x: auto;
}

.activity-date {
  white-space: nowrap;
}

.activity-symbol {
  font-weight: 600;
}

.activity-name {
  display: block;
  font-size: 12px;
}

.activity-empty {
  padding: var(--space-6) 0;
  text-align: center;
}

.edit-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.form-error {
  color: var(--danger);
  font-size: 12px;
}

@media (max-width: 1160px) {
  .summary-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 584px) {
  .summary-strip {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 964px) {
  .investments-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
