<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import api from '../api/index.js';
import { useAppStore } from '../stores/app.js';
import { useReferenceStore } from '../stores/reference.js';
import { useAsync } from '../composables/useAsync.js';
import { useAutoRefresh } from '../composables/useAutoRefresh.js';
import { useDate } from '../composables/useDate.js';
import { useMoney } from '../composables/useMoney.js';
import { useToast } from '../composables/useToast.js';
import ActivityDrawer from '../components/investments/ActivityDrawer.vue';
import InvestmentFormModal from '../components/investments/InvestmentFormModal.vue';
import AllocationDonut from '../components/investments/AllocationDonut.vue';
import HoldingTable from '../components/investments/HoldingTable.vue';
import PortfolioHistory from '../components/investments/PortfolioHistory.vue';
import PriceModal from '../components/investments/PriceModal.vue';
import Badge from '../components/ui/Badge.vue';
import Button from '../components/ui/Button.vue';
import Card from '../components/ui/Card.vue';
import EmptyState from '../components/ui/EmptyState.vue';
import ResourceNotice from '../components/ui/ResourceNotice.vue';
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
const investmentFormOpen = ref(false);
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
const refreshedLabel = computed(() => {
  const timestamp = autoRefresh.lastRefreshedAt.value;
  return new Date(timestamp ?? Date.now()).toLocaleTimeString(locale.value, {
    hour: '2-digit',
    minute: '2-digit',
  });
});
const basisSummary = computed(() => portfolioData.value?.basisSummary ?? {});
const holdingMinorTotal = (field) =>
  holdings.value.reduce(
    (total, holding) =>
      total + (Number.isInteger(holding[field]) ? holding[field] : 0),
    0,
  );
const missingHoldings = computed(() =>
  holdings.value.filter(
    (holding) =>
      holding.warnings?.length ||
      holding.valueMinor === null ||
      holding.valuationAvailable === false,
  ),
);
const maturities = computed(() =>
  [...(portfolioData.value?.upcomingMaturities ?? [])]
    .map((entry) => ({
      ...entry,
      daysRemaining: Number.isFinite(entry.daysRemaining)
        ? entry.daysRemaining
        : Math.max(
            0,
            Math.ceil(
              (new Date(entry.date ?? entry.maturityDate).getTime() -
                Date.now()) /
                86400000,
            ),
          ),
    }))
    .sort((a, b) => a.daysRemaining - b.daysRemaining),
);
const perCurrency = computed(() => {
  const supplied = portfolioData.value?.perCurrency;
  if (Array.isArray(supplied)) return supplied;
  if (supplied && typeof supplied === 'object')
    return Object.entries(supplied).map(([currency, totals]) => ({
      currency,
      ...totals,
    }));
  return currencyTotals.value.map(({ currency, value }) => ({
    currency,
    valueMinor: value,
  }));
});
const returns = computed(() => portfolioData.value?.returns ?? {});
const fxEffects = computed(() => portfolioData.value?.fxEffects?.items ?? []);
const allocationBreakdown = computed(
  () =>
    portfolioData.value?.allocation?.byProductType ??
    portfolioData.value?.allocation?.byCurrency ??
    [],
);

const autoRefresh = useAutoRefresh(
  async () => {
    await Promise.all([reloadPortfolio(), reloadHistory()]);
  },
  { intervalMs: 60000, immediate: false },
);

function amountMinor(value, currency = baseCurrency.value) {
  return value == null || !Number.isInteger(value)
    ? 'Unavailable'
    : money(value, currency);
}

function returnValue(item) {
  if (!item || item.available === false || item.value == null) return null;
  return typeof item.value === 'number'
    ? percent(item.value)
    : String(item.value);
}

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

/**
 * Reloads the portfolio, history and activity ledger after a mutation.
 *
 * @returns {Promise<void>}
 */
async function reloadInvestments() {
  await Promise.all([autoRefresh.refresh(), reloadActivities()]);
}

/**
 * Reloads the portfolio and its history after a manual price update.
 *
 * @returns {Promise<void>}
 */
async function onPriceSaved() {
  await autoRefresh.refresh();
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

async function onInvestmentSaved(holding) {
  investmentFormOpen.value = false;
  await Promise.all([
    reloadInvestments(),
    api.investments.getHolding(holding.id).catch((error) => {
      toast.error(error.message);
    }),
  ]);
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
    await autoRefresh.refresh();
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
  autoRefresh.lastRefreshedAt.value = Date.now();
  ready.value = true;
});
async function exportInvestments() {
  const bridge = globalThis.window?.gold;
  if (!bridge?.saveFile) {
    toast.error('Saving files is not available.');
    return;
  }
  try {
    const payload = await api.export.investmentsCsv();
    const result = await bridge.saveFile({
      defaultName: payload.fileName,
      content: payload.content,
    });
    if (result && !result.canceled)
      toast.success('Investment events exported.');
  } catch (cause) {
    toast.error(cause.message);
  }
}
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
        <p class="muted recalculation-note">
          Estimates recalculated locally at {{ refreshedLabel }}.
          Exchange-traded prices change only when a quote is updated manually.
        </p>
      </div>
      <div class="view-actions">
        <Button variant="secondary" @click="exportInvestments">
          Export events
        </Button>
        <Button variant="primary" @click="investmentFormOpen = true">
          <Icon name="plus" :size="16" />
          Add investment
        </Button>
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
        label="Total cost"
        :value="money(totalCost, baseCurrency)"
        icon="wallet"
        data-summary="total-cost"
      />
      <StatCard
        :class="['gain-stat', { 'is-negative': totalGain < 0 }]"
        label="Total gain"
        :value="`${signed(totalGain, baseCurrency)} (${percent(totalGainPct)})`"
        :tone="gainTone"
        icon="chart-line"
        data-summary="gain"
      />
      <StatCard
        label="Gross value"
        :value="
          amountMinor(
            portfolioData?.grossMinor ??
              portfolioData?.grossValueMinor ??
              holdingMinorTotal('grossMinor') ??
              totalValue,
          )
        "
        icon="coins"
        data-summary="gross-value"
      />
      <StatCard
        label="Net value"
        :value="
          amountMinor(
            portfolioData?.netMinor ??
              (holdingMinorTotal('netMinor') || totalValue),
          )
        "
        icon="wallet"
        data-summary="net-value"
      />
      <StatCard
        label="Income"
        :value="
          amountMinor(
            portfolioData?.incomeNetMinor ??
              holdingMinorTotal('incomeNetMinor'),
          )
        "
        icon="hand-coins"
        data-summary="income"
      />
      <StatCard
        :class="[
          'gain-stat',
          {
            'is-negative':
              (portfolioData?.realizedGainMinor ??
                holdingMinorTotal('realizedGainMinor')) < 0,
          },
        ]"
        label="Realized gain"
        :value="
          signed(
            portfolioData?.realizedGainMinor ??
              holdingMinorTotal('realizedGainMinor'),
            baseCurrency,
          )
        "
        :tone="
          (portfolioData?.realizedGainMinor ??
            holdingMinorTotal('realizedGainMinor')) < 0
            ? 'down'
            : 'up'
        "
        icon="chart-line"
        data-summary="realized-gain"
      />
      <StatCard
        :class="[
          'gain-stat',
          {
            'is-negative':
              (portfolioData?.unrealizedGainMinor ??
                holdingMinorTotal('unrealizedGainMinor')) < 0,
          },
        ]"
        label="Unrealized gain"
        :value="
          signed(
            portfolioData?.unrealizedGainMinor ??
              holdingMinorTotal('unrealizedGainMinor'),
            baseCurrency,
          )
        "
        :tone="
          (portfolioData?.unrealizedGainMinor ??
            holdingMinorTotal('unrealizedGainMinor')) < 0
            ? 'down'
            : 'up'
        "
        icon="chart-line"
        data-summary="unrealized-gain"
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
      v-if="perCurrency.length > 1"
      class="currency-line muted"
      data-currency-line
    >
      <span>Native holdings:</span>
      <span
        v-for="entry in perCurrency"
        :key="entry.currency"
        class="currency-entry numeric"
      >
        {{ entry.currency }}
        {{
          amountMinor(
            entry.valueMinor ?? entry.netMinor ?? entry.value ?? 0,
            entry.currency,
          )
        }}
      </span>
    </p>
    <Card
      v-if="holdings.length"
      title="Valuation basis"
      :subtitle="`Portfolio as of ${portfolioData?.asOf ? formatDate(portfolioData.asOf) : 'date unavailable'}`"
    >
      <p data-basis-summary>
        Actual:
        {{ basisSummary.actualCount ?? basisSummary.actual ?? 0 }} holdings.
        Estimated:
        {{ basisSummary.estimatedCount ?? basisSummary.estimated ?? 0 }}
        holdings.
      </p>
      <p class="muted">
        Recorded valuations are actual. Calculated valuations are estimates as
        of the date shown.
      </p>
    </Card>
    <div
      v-if="missingHoldings.length"
      class="data-warning"
      role="status"
      data-missing-data
    >
      <strong>Valuation data needs attention</strong>
      <ul>
        <li v-for="holding in missingHoldings" :key="holding.id">
          {{ holding.symbol }}:
          {{ holding.warnings?.join(', ') || 'valuation unavailable' }}
        </li>
      </ul>
    </div>

    <ResourceNotice
      subject="investments"
      :loading="loading"
      :error="loadError"
      :has-data="!!portfolioData"
      @retry="reloadInvestments"
    />

    <template v-if="portfolioData">
      <EmptyState
        v-if="investmentAccounts.length === 0"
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
        v-else-if="holdings.length === 0"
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
          <Card title="Upcoming maturities" data-maturities>
            <ul v-if="maturities.length" class="detail-list">
              <li v-for="item in maturities" :key="item.holdingId ?? item.id">
                <strong>{{ item.symbol ?? item.name }}</strong>
                <span>{{ formatDate(item.date ?? item.maturityDate) }}</span>
                <span>{{ item.daysRemaining }} days remaining</span>
              </li>
            </ul>
            <p v-else class="muted">No upcoming maturities.</p>
          </Card>
          <Card
            title="Returns"
            :subtitle="
              returns.period ??
              returns.timeWeighted?.period ??
              'Period unavailable'
            "
            data-returns
          >
            <p v-if="returns.error" role="alert">{{ returns.error }}</p>
            <template v-else>
              <p v-if="returns.boundary">{{ returns.boundary }}</p>
              <p v-else class="muted">Return boundary unavailable.</p>
              <p>Economic gain: {{ amountMinor(returns.economicGainMinor) }}</p>
              <p>
                Net external flows:
                {{ amountMinor(returns.netExternalFlowsMinor) }}
              </p>
              <p>
                Time-weighted return:
                <strong v-if="returnValue(returns.timeWeighted)"
                  >{{ returnValue(returns.timeWeighted) }} ({{
                    returns.timeWeighted.period ??
                    returns.period ??
                    'period unavailable'
                  }})</strong
                >
                <span v-else>{{
                  returns.timeWeighted?.reason ?? 'Unavailable'
                }}</span>
              </p>
              <p>
                Money-weighted return:
                <strong v-if="returnValue(returns.moneyWeighted)"
                  >{{ returnValue(returns.moneyWeighted) }} ({{
                    returns.moneyWeighted.period ??
                    returns.period ??
                    'period unavailable'
                  }})</strong
                >
                <span v-else>{{
                  returns.moneyWeighted?.reason ?? 'Unavailable'
                }}</span>
              </p>
            </template>
          </Card>
          <Card title="FX effects" data-fx-effects>
            <p v-if="portfolioData?.fxEffectsError" role="alert">
              {{ portfolioData.fxEffectsError }}
            </p>
            <ul v-else-if="fxEffects.length" class="detail-list">
              <li v-for="effect in fxEffects" :key="effect.currency">
                <strong>{{ effect.currency }}</strong>
                <template v-if="effect.effect?.available">
                  <span
                    >Native:
                    {{
                      amountMinor(effect.nativeValueMinor, effect.currency)
                    }}</span
                  >
                  <span
                    >Base:
                    {{ amountMinor(effect.baseValueMinor, baseCurrency) }}</span
                  >
                  <span
                    >Rate: {{ effect.rate }} ({{
                      effect.observationDate ?? 'source date unavailable'
                    }})</span
                  >
                  <span
                    >Asset local gain:
                    {{
                      amountMinor(
                        effect.effect.assetLocalGainMinor,
                        baseCurrency,
                      )
                    }}</span
                  >
                  <span
                    >FX effect:
                    {{
                      amountMinor(effect.effect.fxImpactMinor, baseCurrency)
                    }}</span
                  >
                  <span
                    >Cross term:
                    {{
                      amountMinor(effect.effect.crossTermMinor, baseCurrency)
                    }}</span
                  >
                </template>
                <template v-else>
                  <span
                    >Current-rate translation:
                    {{ amountMinor(effect.baseValueMinor, baseCurrency) }}</span
                  >
                  <span>{{
                    effect.effect?.reason ?? 'Decomposition unavailable'
                  }}</span>
                </template>
              </li>
            </ul>
            <p v-else class="muted">No FX effects to report.</p>
          </Card>
          <Card v-if="allocationBreakdown.length" title="Allocation breakdown">
            <ul class="detail-list">
              <li
                v-for="entry in allocationBreakdown"
                :key="entry.productType ?? entry.currency"
              >
                <strong>{{ entry.productType ?? entry.currency }}</strong>
                <span>{{ entry.currency ?? baseCurrency }}</span>
                <span>{{
                  amountMinor(
                    entry.valueMinor ?? entry.value,
                    entry.currency ?? baseCurrency,
                  )
                }}</span>
              </li>
            </ul>
          </Card>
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
            class="activity-table-wrap compact-table-wide"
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
                  <td data-label="Holding">
                    <span class="activity-symbol">
                      {{ activity.holdingSymbol ?? 'Unknown' }}
                    </span>
                    <span
                      v-if="activity.holdingName"
                      class="activity-name muted"
                    >
                      {{ activity.holdingName }}
                    </span>
                  </td>
                  <td data-label="Side">
                    <Badge :tone="activity.type === 'buy' ? 'info' : 'warning'">
                      {{ activity.type === 'buy' ? 'Buy' : 'Sell' }}
                    </Badge>
                  </td>
                  <td class="numeric" data-label="Quantity">
                    {{ activity.quantity }}
                  </td>
                  <td class="numeric" data-label="Price">
                    {{ money(activity.price, activity.currency) }}
                  </td>
                  <td class="numeric" data-label="Fee">
                    {{ money(activity.fee, activity.currency) }}
                  </td>
                  <td class="numeric" data-label="Amount">
                    {{ money(activity.amount, activity.currency) }}
                  </td>
                  <td class="numeric" data-label="Realized gain">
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

    <InvestmentFormModal
      :open="investmentFormOpen"
      :accounts="investmentAccounts"
      @close="investmentFormOpen = false"
      @saved="onInvestmentSaved"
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
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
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

.data-warning {
  padding: var(--space-4);
  color: var(--warning);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}

.detail-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: 0;
  list-style: none;
}

.detail-list li {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  justify-content: space-between;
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
}

.investments-grid .investment-chart-scroll > :deep(.allocation) {
  min-height: 100%;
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
  width: 100%;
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

@media (max-width: 964px) {
  .investments-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
