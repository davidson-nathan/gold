<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import api from '../api/index.js';
import { useAppStore } from '../stores/app.js';
import { useReferenceStore } from '../stores/reference.js';
import { useToast } from '../composables/useToast.js';
import AccountFormModal from '../components/accounts/AccountFormModal.vue';
import InstallmentWorkspace from '../components/cards/InstallmentWorkspace.vue';
import CreditCardPanel from '../components/cards/CreditCardPanel.vue';
import StatementTable from '../components/cards/StatementTable.vue';
import CardReductionWorkspace from '../components/cards/CardReductionWorkspace.vue';
import WhatIfPreview from '../components/WhatIfPreview.vue';
import Button from '../components/ui/Button.vue';
import EmptyState from '../components/ui/EmptyState.vue';
import Icon from '../components/ui/Icon.vue';

const DEFAULT_PERIODS = 3;

const app = useAppStore();
const reference = useReferenceStore();
const router = useRouter();
const route = useRoute();
const { toast } = useToast();

const ready = ref(false);
const cards = ref([]);
const cardsLoading = ref(false);
const statements = ref([]);
const statementsLoading = ref(false);
const selectedCardId = ref('');
const periods = ref(DEFAULT_PERIODS);
const localToday = new Date();
const month = ref(
  `${localToday.getFullYear()}-${String(localToday.getMonth() + 1).padStart(2, '0')}`,
);
const reduction = ref(null);
const previousReduction = ref(null);
const plans = ref([]);
const budgets = ref([]);
const goals = ref([]);
const recurringRules = ref([]);
const reductionLoading = ref(false);
const planLoading = ref(false);
const planSaving = ref(false);
const reductionError = ref(null);
const error = ref(null);
const formOpen = ref(false);
const editingAccount = ref(null);
let latestStatements = 0;
let latestReduction = 0;
let latestPlan = 0;

const loading = computed(
  () => !ready.value || cardsLoading.value || statementsLoading.value,
);

const selectedCard = computed(
  () => cards.value.find((card) => card.id === selectedCardId.value) ?? null,
);

const selectedCurrency = computed(
  () => selectedCard.value?.currency ?? app.baseCurrency,
);
const selectedReduction = computed(
  () =>
    reduction.value?.cards?.find(
      (card) => card.cardId === selectedCardId.value,
    ) ?? null,
);
const selectedGoals = computed(() =>
  goals.value.filter((goal) => goal.accountId === selectedCardId.value),
);
const payoffFacts = computed(() => {
  const card = selectedReduction.value;
  if (!card) return null;
  const goal = selectedGoals.value.find((item) => !item.archived);
  return {
    card,
    goal,
    payment:
      (goal?.minimumPayment ?? card.minimumPaymentMinor ?? 0) +
      (goal?.plannedPayment ?? 0),
    payoffMonth: goal?.estimatedPayoffMonth ?? null,
  };
});

/**
 * Loads the credit card summaries and keeps the selected card valid.
 *
 * @returns {Promise<void>}
 */
async function loadCards() {
  cardsLoading.value = true;
  error.value = null;
  try {
    const response = await api.credit.cards();
    cards.value = Array.isArray(response?.items) ? response.items : [];
    if (!cards.value.some((card) => card.id === selectedCardId.value)) {
      selectedCardId.value =
        cards.value.find((card) => card.id === route.query.card)?.id ??
        cards.value[0]?.id ??
        '';
    }
  } catch (cause) {
    error.value = cause;
    cards.value = [];
    selectedCardId.value = '';
  } finally {
    cardsLoading.value = false;
  }
}

/**
 * Loads the closed statement periods of one card, keeping only the result of
 * the latest request.
 *
 * @param {string} cardId credit account id
 * @returns {Promise<void>}
 */
async function loadStatements(cardId) {
  latestStatements += 1;
  const current = latestStatements;
  if (!cardId) {
    statements.value = [];
    statementsLoading.value = false;
    return;
  }

  statementsLoading.value = true;
  try {
    const response = await api.credit.statements(cardId, periods.value);
    if (current === latestStatements) {
      statements.value = Array.isArray(response?.items) ? response.items : [];
    }
  } catch (cause) {
    if (current === latestStatements) {
      error.value = error.value ?? cause;
      statements.value = [];
    }
  } finally {
    if (current === latestStatements) {
      statementsLoading.value = false;
    }
  }
}

async function loadReduction(selectedMonth = month.value) {
  const current = ++latestReduction;
  reductionLoading.value = true;
  reductionError.value = null;
  try {
    const [response, previous] = await Promise.all([
      api.credit.reduction(selectedMonth),
      api.credit.reduction(shiftMonthValue(selectedMonth, -1)),
    ]);
    if (current === latestReduction && selectedMonth === month.value) {
      reduction.value = response;
      previousReduction.value = previous;
    }
  } catch (cause) {
    if (current === latestReduction) {
      reductionError.value = cause;
      reduction.value = null;
    }
  } finally {
    if (current === latestReduction) reductionLoading.value = false;
  }
}

function shiftMonthValue(value, amount) {
  const [year, number] = value.split('-').map(Number);
  const index = year * 12 + number - 1 + amount;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

async function loadPlan(cardId) {
  const current = ++latestPlan;
  if (!cardId) {
    plans.value = [];
    planLoading.value = false;
    return;
  }
  planLoading.value = true;
  try {
    const response = await api.credit.reductionPlan(cardId);
    if (current === latestPlan && cardId === selectedCardId.value)
      plans.value = response?.versions ?? [];
  } catch (cause) {
    if (current === latestPlan) {
      plans.value = [];
      reductionError.value = cause;
    }
  } finally {
    if (current === latestPlan) planLoading.value = false;
  }
}

async function savePlan(body) {
  if (!selectedCardId.value) return;
  planSaving.value = true;
  reductionError.value = null;
  try {
    await api.credit.saveReductionPlan(selectedCardId.value, body);
    toast.success('Reduction plan saved.');
    await Promise.all([loadReduction(), loadPlan(selectedCardId.value)]);
  } catch (cause) {
    reductionError.value = cause;
  } finally {
    planSaving.value = false;
  }
}

watch(
  [selectedCardId, periods],
  ([cardId]) => {
    loadStatements(cardId);
    loadPlan(cardId);
  },
  {
    immediate: true,
  },
);
watch(month, (value) => {
  if (value) loadReduction(value);
});

/**
 * Loads the reference data and the cards, and is also the retry handler.
 *
 * @returns {Promise<void>}
 */
async function init() {
  ready.value = false;
  error.value = null;
  const previousCardId = selectedCardId.value;
  try {
    if (!reference.loaded) {
      await reference.refresh();
    }
  } catch (cause) {
    error.value = cause;
  }
  await loadCards();
  if (selectedCardId.value === previousCardId) {
    await loadStatements(selectedCardId.value);
  }
  ready.value = true;
}

onMounted(init);
onMounted(() => loadReduction());
onMounted(async () => {
  const [budgetResponse, goalResponse, recurringResponse] =
    await Promise.allSettled([
      api.budgets.list(month.value),
      api.debtGoals.list(),
      api.recurring.list(),
    ]);
  budgets.value =
    budgetResponse.status === 'fulfilled'
      ? (budgetResponse.value?.items ?? [])
      : [];
  goals.value =
    goalResponse.status === 'fulfilled'
      ? (goalResponse.value?.items ?? [])
      : [];
  recurringRules.value =
    recurringResponse.status === 'fulfilled'
      ? (recurringResponse.value?.items ?? []).map((rule) => ({
          ...rule,
          ruleId: rule.id,
        }))
      : [];
});
watch(month, async (value) => {
  const response = await api.budgets.list(value).catch(() => null);
  budgets.value = response?.items ?? [];
});

function formatMoney(minor, currency) {
  return new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency,
  }).format(Number(minor || 0) / 100);
}

function budgetFor(categoryId) {
  return budgets.value.find(
    (budget) =>
      budget.scopeType === 'category' &&
      budget.scopeId === categoryId &&
      budget.currency === selectedCurrency.value,
  );
}

function onWhatIfEdit(action) {
  if (action.type === 'budget')
    router.push({ path: '/budgets', query: { month: month.value } });
  if (action.type === 'recurring')
    router.push({ path: '/recurring', query: { edit: action.id } });
}

/**
 * Navigates to the prefilled transfer drawer for a card payment.
 *
 * @param {object} card credit card summary
 * @returns {void}
 */
function onPayment(card) {
  const cardSummary = cards.value.find((item) => item.id === card.cardId);
  if (cardSummary) card = cardSummary;
  const amount = Number(
    card.remainingStatementBalance ?? card.statementBalanceMinor ?? 0,
  );
  if (amount <= 0) {
    return;
  }
  // The balance is in the card currency, so it belongs to the destination leg.
  // Prefer an active non-card account in that currency as the source; when
  // none exists the drawer asks for both legs.
  const source = reference.accounts.find(
    (account) =>
      !account.archived &&
      account.type !== 'credit' &&
      account.currency === card.currency,
  );
  const query = {
    kind: 'transfer',
    toAccountId: card.id,
    toAmount: String(amount),
  };
  if (source) {
    query.accountId = source.id;
  }
  router.push({ path: '/transactions/new', query });
}

/**
 * Opens the account form for the card account.
 *
 * @param {object} card credit card summary
 * @returns {void}
 */
function onEdit(card) {
  const account = reference.accountById(card.id);
  if (!account) {
    toast.error('The card account is not available.');
    return;
  }
  editingAccount.value = account;
  formOpen.value = true;
}

/**
 * Reloads the reference data, the cards and the statements after a save.
 *
 * @param {{ created: boolean }} result saved account summary
 * @returns {Promise<void>}
 */
async function onSaved(result) {
  toast.success(result.created ? 'Card created.' : 'Card updated.');
  formOpen.value = false;
  editingAccount.value = null;
  try {
    await reference.refresh();
  } catch (cause) {
    toast.error(cause.message);
  }
  await loadCards();
  await loadStatements(selectedCardId.value);
}

/**
 * Closes the account form.
 *
 * @returns {void}
 */
function closeForm() {
  formOpen.value = false;
  editingAccount.value = null;
}
</script>

<template>
  <section
    class="cards-view"
    data-view="cards"
    :data-loading="loading ? 'true' : undefined"
  >
    <header class="view-header">
      <div>
        <h2>Cards</h2>
        <p class="muted">
          {{ cards.length }}
          {{ cards.length === 1 ? 'credit card' : 'credit cards' }}
        </p>
      </div>
      <div v-if="selectedCardId" class="view-actions">
        <RouterLink
          :to="{
            path: '/reports',
            query: { tab: 'scenarios', kind: 'debt', source: selectedCardId },
          }"
        >
          Preview extra payment
        </RouterLink>
        <Button
          label="Quick entry"
          variant="secondary"
          @click="
            router.push({
              path: '/transactions',
              query: { entry: 'quick', entryAccount: selectedCardId },
            })
          "
        />
        <Button
          label="Batch entry"
          variant="secondary"
          @click="
            router.push({
              path: '/transactions',
              query: { entry: 'batch', entryAccount: selectedCardId },
            })
          "
        />
      </div>
    </header>

    <div v-if="error" class="view-error" role="alert">
      <Icon name="circle-alert" :size="16" />
      <span>{{ error.message }}</span>
      <Button variant="ghost" size="sm" @click="init">Retry</Button>
    </div>
    <div v-if="reductionError" class="view-error" role="alert">
      <Icon name="circle-alert" :size="16" />
      <span>{{ reductionError.message }}</span>
      <Button variant="ghost" size="sm" @click="loadReduction()">Retry</Button>
    </div>

    <CardReductionWorkspace
      v-if="cards.length > 0"
      v-model:month="month"
      v-model:selected-card-id="selectedCardId"
      :data="reductionLoading ? null : reduction"
      :previous-usage="
        previousReduction?.cards?.find((card) => card.cardId === selectedCardId)
          ?.combinedUsageMinor ?? null
      "
      :plans="plans"
      :plan-loading="planLoading"
      :saving="planSaving"
      @save="savePlan"
      @payment="onPayment"
    />

    <section
      v-if="selectedReduction"
      class="card-insights"
      aria-label="Selected card spending and payoff"
    >
      <section class="insight-panel">
        <h3>Card-charge category breakdown · {{ selectedCurrency }}</h3>
        <p class="muted">
          Category budgets cover all spending in the category, not only this
          card.
        </p>
        <ul>
          <li
            v-for="category in selectedReduction.categoryBreakdown ?? []"
            :key="category.categoryId || 'uncategorized'"
          >
            <span>{{ category.name }}</span>
            <span>{{
              formatMoney(category.amountMinor, selectedCurrency)
            }}</span>
            <span>{{
              budgetFor(category.categoryId)?.amount == null
                ? 'No budget limit'
                : `All-spending limit: ${formatMoney(budgetFor(category.categoryId).amount, selectedCurrency)}`
            }}</span>
          </li>
        </ul>
        <h4>Largest discretionary purchases</h4>
        <ul>
          <li
            v-for="purchase in selectedReduction.largestDiscretionary ?? []"
            :key="purchase.transactionId"
          >
            {{ purchase.payee || 'Purchase' }} · {{ purchase.categoryName }} ·
            {{ formatMoney(purchase.amountMinor, selectedCurrency) }}
            <RouterLink
              v-if="purchase.transactionId"
              :to="{ path: `/transactions/${purchase.transactionId}/edit` }"
              >View transaction</RouterLink
            >
          </li>
        </ul>
        <p v-if="!selectedReduction.largestDiscretionary?.length" class="muted">
          No discretionary purchases recorded this month.
        </p>
        <h4>Recurring commitments</h4>
        <ul>
          <li
            v-for="item in selectedReduction.recurringCharges ?? []"
            :key="`${item.recurringId}-${item.date}`"
          >
            {{ item.name || 'Recurring charge' }} ·
            {{ formatMoney(item.amountMinor, selectedCurrency) }}
            <RouterLink
              v-if="item.recurringId"
              :to="{ path: '/recurring', query: { edit: item.recurringId } }"
              >Edit recurring rule</RouterLink
            >
            <RouterLink
              v-else-if="item.transactionId"
              :to="{ path: `/transactions/${item.transactionId}/edit` }"
              >View transaction</RouterLink
            >
          </li>
        </ul>
      </section>
      <WhatIfPreview
        :currency="selectedCurrency"
        :recurring-rules="
          recurringRules.filter((rule) => rule.currency === selectedCurrency)
        "
        :remaining="selectedReduction.remainingMinor ?? 0"
        :daily-allowance="
          selectedReduction.remainingMinor == null
            ? 0
            : selectedReduction.remainingMinor /
              Math.max(1, new Date(month + '-01').getDate())
        "
        :cash-flow="0"
        :debt-capacity="0"
        :projected-usage="
          selectedReduction.commitments?.projectedMinor ??
          selectedReduction.combinedUsageMinor
        "
        :format-money="formatMoney"
        @edit="onWhatIfEdit"
      />
      <section class="insight-panel" aria-label="Card payoff facts">
        <h3>Payoff facts · {{ selectedCurrency }}</h3>
        <template v-if="payoffFacts">
          <p>
            Outstanding balance:
            {{
              formatMoney(
                payoffFacts.card.currentBalanceMinor,
                selectedCurrency,
              )
            }}
          </p>
          <p>
            Minimum due:
            {{
              formatMoney(
                payoffFacts.card.minimumPaymentMinor,
                selectedCurrency,
              )
            }}
          </p>
          <p>
            Planned payment estimate:
            {{ formatMoney(payoffFacts.payment, selectedCurrency) }}
          </p>
          <p v-if="payoffFacts.payoffMonth != null">
            Estimated payoff: {{ payoffFacts.payoffMonth }} months
          </p>
          <p v-else class="muted">
            Missing terms: APR or sufficient payment data is unavailable.
          </p>
          <RouterLink
            v-if="payoffFacts.goal"
            :to="{
              path: '/goals',
              query: { tab: 'debt', focus: payoffFacts.goal.id },
            }"
            >{{ payoffFacts.goal.account?.name ?? 'Debt goal' }}</RouterLink
          >
          <RouterLink v-else :to="{ path: '/goals', query: { tab: 'debt' } }"
            >Set up a debt payoff goal</RouterLink
          >
          <p v-if="payoffFacts.goal" class="muted">
            Payoff timing uses the debt goal's payment and interest assumptions.
          </p>
          <a href="#monthly-schedule">View monthly usage schedule</a>
          <Button @click="onPayment({ cardId: selectedReduction.cardId })">
            Record card payment
          </Button>
        </template>
      </section>
    </section>

    <EmptyState
      v-else-if="!loading && cards.length === 0"
      icon="credit-card"
      title="No credit cards yet"
      description="Add a credit account to track limits, statements and due dates."
    >
      <template #action>
        <a class="empty-link" href="#/accounts">Go to accounts</a>
      </template>
    </EmptyState>

    <div v-if="cards.length > 0" class="cards-grid">
      <CreditCardPanel
        v-for="card in cards"
        :key="card.id"
        :card="card"
        @edit="onEdit"
        @payment="onPayment"
      />
    </div>

    <InstallmentWorkspace
      v-if="cards.length > 0 && reference.loaded"
      :cards="cards"
      :categories="reference.categories"
      :default-card-id="selectedCardId"
      @changed="
        loadCards();
        loadReduction();
      "
    />

    <StatementTable
      v-if="cards.length > 0"
      :cards="cards"
      :selected-card-id="selectedCardId"
      :periods="periods"
      :statements="statements"
      :currency="selectedCurrency"
      :loading="statementsLoading"
      @update:selected-card-id="selectedCardId = $event"
      @update:periods="periods = $event"
    />

    <AccountFormModal
      :open="formOpen"
      :account="editingAccount"
      :base-currency="app.baseCurrency"
      @close="closeForm"
      @saved="onSaved"
    />
  </section>
</template>

<style scoped>
.cards-view {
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

.cards-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr));
  gap: var(--space-4);
  align-items: stretch;
}

.cards-grid > * {
  min-width: 0;
}
.card-insights {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr));
  gap: var(--space-3);
}
.insight-panel {
  min-width: 0;
  padding: var(--space-4);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
  background: var(--surface);
  overflow-wrap: anywhere;
}
.insight-panel li {
  margin: var(--space-2) 0;
}

.empty-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 36px;
  padding: var(--space-2) var(--space-4);
  color: var(--on-accent);
  font-weight: 600;
  background: var(--accent);
  border-radius: var(--radius-s);
}

.empty-link:hover {
  text-decoration: none;
  background: color-mix(in srgb, var(--accent) 88%, var(--bg));
}
</style>
