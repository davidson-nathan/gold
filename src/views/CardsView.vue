<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import api from '../api/index.js';
import { useAppStore } from '../stores/app.js';
import { useReferenceStore } from '../stores/reference.js';
import { useToast } from '../composables/useToast.js';
import AccountFormModal from '../components/accounts/AccountFormModal.vue';
import CreditCardPanel from '../components/cards/CreditCardPanel.vue';
import StatementTable from '../components/cards/StatementTable.vue';
import Button from '../components/ui/Button.vue';
import EmptyState from '../components/ui/EmptyState.vue';
import Icon from '../components/ui/Icon.vue';

const DEFAULT_PERIODS = 3;

const app = useAppStore();
const reference = useReferenceStore();
const router = useRouter();
const { toast } = useToast();

const ready = ref(false);
const cards = ref([]);
const cardsLoading = ref(false);
const statements = ref([]);
const statementsLoading = ref(false);
const selectedCardId = ref('');
const periods = ref(DEFAULT_PERIODS);
const error = ref(null);
const formOpen = ref(false);
const editingAccount = ref(null);
let latestStatements = 0;

const loading = computed(
  () => !ready.value || cardsLoading.value || statementsLoading.value,
);

const selectedCard = computed(
  () => cards.value.find((card) => card.id === selectedCardId.value) ?? null,
);

const selectedCurrency = computed(
  () => selectedCard.value?.currency ?? app.baseCurrency,
);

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
      selectedCardId.value = cards.value[0]?.id ?? '';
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

watch([selectedCardId, periods], ([cardId]) => loadStatements(cardId), {
  immediate: true,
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

/**
 * Navigates to the prefilled transfer drawer for a card payment.
 *
 * @param {object} card credit card summary
 * @returns {void}
 */
function onPayment(card) {
  const amount = Number(card.remainingStatementBalance ?? 0);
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
    </header>

    <div v-if="error" class="view-error" role="alert">
      <Icon name="circle-alert" :size="16" />
      <span>{{ error.message }}</span>
      <Button variant="ghost" size="sm" @click="init">Retry</Button>
    </div>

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
