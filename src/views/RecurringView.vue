<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import ResourceNotice from '../components/ui/ResourceNotice.vue';
import { useRoute, useRouter } from 'vue-router';
import api from '../api/index.js';
import { useAppStore } from '../stores/app.js';
import { useReferenceStore } from '../stores/reference.js';
import { useAsync } from '../composables/useAsync.js';
import { useDate } from '../composables/useDate.js';
import { useMoney } from '../composables/useMoney.js';
import { useToast } from '../composables/useToast.js';
import BillTable from '../components/recurring/BillTable.vue';
import RecurringFormModal from '../components/recurring/RecurringFormModal.vue';
import SubscriptionTable from '../components/recurring/SubscriptionTable.vue';
import UpcomingTable from '../components/recurring/UpcomingTable.vue';
import AmountInput from '../components/ui/AmountInput.vue';
import Button from '../components/ui/Button.vue';
import Icon from '../components/ui/Icon.vue';
import Modal from '../components/ui/Modal.vue';
import Tabs from '../components/ui/Tabs.vue';
import RecurringSuggestions from '../components/recurring/RecurringSuggestions.vue';

/** Day window of the upcoming list. */
const UPCOMING_DAYS = 30;

/** Page size large enough for one month of posted transactions. */
const MONTH_LIMIT = 200;

const TABS = Object.freeze([
  { id: 'upcoming', label: 'Upcoming', icon: 'calendar' },
  { id: 'subscriptions', label: 'Subscriptions', icon: 'repeat' },
  { id: 'bills', label: 'Bills', icon: 'receipt-text' },
]);

const route = useRoute();
const router = useRouter();
const app = useAppStore();
const reference = useReferenceStore();
const { money } = useMoney();
const { monthOf, monthRange, today } = useDate();
const { toast, confirm } = useToast();

const currentMonth = computed(() => monthOf(today()));
const monthWindow = computed(() => monthRange(currentMonth.value));

const formOpen = ref(false);
const editingRule = ref(null);
const defaultType = ref('bill');
const saving = ref(false);
const payPrompt = ref(null);
const payAmount = ref(null);
const payToAmount = ref(null);

/**
 * True when the pending payment is a transfer between accounts in different
 * currencies, which needs an explicit destination amount.
 */
const payNeedsDestination = computed(
  () =>
    payPrompt.value?.type === 'transfer' &&
    Boolean(payPrompt.value.toCurrency) &&
    payPrompt.value.toCurrency !== payPrompt.value.currency,
);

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
 * Selected tab, kept in the route query so dashboard links land on the
 * right list and a refresh reopens it.
 */
const tab = computed(() => {
  const requested = queryText(route.query.tab);
  return TABS.some((entry) => entry.id === requested) ? requested : 'upcoming';
});

if (queryText(route.query.tab) !== tab.value) {
  router.replace({
    path: route.path,
    query: { ...route.query, tab: tab.value },
  });
}

const {
  data: rulesData,
  error: rulesError,
  loading: rulesLoading,
  reload: reloadRules,
} = useAsync(() => api.recurring.list());

const {
  data: upcomingData,
  error: upcomingError,
  loading: upcomingLoading,
  reload: reloadUpcoming,
} = useAsync(() => api.recurring.upcoming(UPCOMING_DAYS));

const {
  data: postedData,
  error: postedError,
  loading: postedLoading,
  reload: reloadPosted,
} = useAsync(() =>
  api.transactions.list({
    from: monthWindow.value.start,
    to: monthWindow.value.end,
    limit: MONTH_LIMIT,
  }),
);

const rules = computed(() => rulesData.value?.items ?? []);
const upcomingItems = computed(() => upcomingData.value?.items ?? []);
const postedTransactions = computed(() => postedData.value?.items ?? []);
const subscriptions = computed(() =>
  rules.value.filter((rule) => rule.type === 'subscription'),
);
const bills = computed(() =>
  rules.value.filter((rule) => rule.type === 'bill'),
);
const loading = computed(
  () =>
    rulesLoading.value ||
    upcomingLoading.value ||
    postedLoading.value ||
    saving.value,
);
const activeError = computed(
  () =>
    rulesError.value ??
    (tab.value === 'upcoming'
      ? upcomingError.value
      : tab.value === 'bills'
        ? postedError.value
        : null),
);
const activeData = computed(
  () =>
    rulesData.value &&
    (tab.value === 'upcoming'
      ? upcomingData.value
      : tab.value === 'bills'
        ? postedData.value
        : true),
);
watch(
  [() => route.query.edit, rules],
  ([value, items]) => {
    const id = queryText(value);
    const rule = items.find((item) => item.id === id);
    if (rule) openEdit(rule);
  },
  { immediate: true },
);

/**
 * @param {string} id tab id
 * @returns {void}
 */
function setTab(id) {
  router.replace({ path: route.path, query: { ...route.query, tab: id } });
}

/**
 * Reloads the rules, the upcoming occurrences and the month's transactions.
 *
 * @returns {Promise<void>}
 */
async function refresh() {
  await Promise.allSettled([reloadRules(), reloadUpcoming(), reloadPosted()]);
}

/**
 * Opens the form for a new rule.
 *
 * @param {string} [type] rule type to preselect
 * @returns {void}
 */
function openCreate(type = 'bill') {
  editingRule.value = null;
  defaultType.value = type;
  formOpen.value = true;
}

/**
 * @param {object} rule rule to edit
 * @returns {void}
 */
function openEdit(rule) {
  editingRule.value = rule;
  defaultType.value = rule.type;
  formOpen.value = true;
}

/**
 * Posts the next occurrence of a rule. A variable rule sends the amount that
 * was actually paid in the request body; a cross-currency transfer also sends
 * the destination amount. A fixed rule sends no body.
 *
 * @param {string} ruleId recurring rule id
 * @param {number} [amount] amount of a variable rule, minor units
 * @param {number} [toAmount] destination amount of a cross-currency transfer
 * @returns {Promise<unknown>} the posted transaction
 */
function postRule(ruleId, amount, toAmount) {
  if (amount === undefined) {
    return api.recurring.post(ruleId);
  }
  return api.recurring.post(
    ruleId,
    toAmount === undefined ? { amount } : { amount, toAmount },
  );
}

/**
 * Posts one occurrence and reloads the lists.
 *
 * @param {string} ruleId recurring rule id
 * @param {number} [amount] amount of a variable rule, minor units
 * @param {number} [toAmount] destination amount of a cross-currency transfer
 * @returns {Promise<void>}
 */
async function markPaid(ruleId, amount, toAmount) {
  saving.value = true;
  try {
    await postRule(ruleId, amount, toAmount);
    toast.success('Bill marked paid.');
    payPrompt.value = null;
  } catch (cause) {
    toast.error(cause.message);
    return;
  } finally {
    saving.value = false;
  }
  await refresh();
}

/**
 * Handles the Mark paid action of an upcoming row: a variable rule asks for
 * its amount first.
 *
 * @param {object} item upcoming occurrence
 * @returns {void}
 */
function onPost(item) {
  if (item.variable) {
    payAmount.value = item.amount;
    payToAmount.value = item.toAmount ?? null;
    payPrompt.value = item;
    return;
  }
  void markPaid(item.ruleId);
}

/**
 * Confirms the amount prompt of a variable rule.
 *
 * @returns {Promise<void>}
 */
async function confirmPay() {
  if (!payPrompt.value || !(payAmount.value > 0)) {
    return;
  }
  if (payNeedsDestination.value && !(payToAmount.value > 0)) {
    return;
  }
  await markPaid(
    payPrompt.value.ruleId,
    payAmount.value,
    payNeedsDestination.value ? payToAmount.value : undefined,
  );
}

/**
 * @param {string} ruleId recurring rule id
 * @returns {Promise<void>}
 */
async function skipRule(ruleId) {
  saving.value = true;
  try {
    await api.recurring.skip(ruleId);
    toast.success('Bill skipped.');
  } catch (cause) {
    toast.error(cause.message);
    return;
  } finally {
    saving.value = false;
  }
  await refresh();
}

/**
 * Pauses or resumes a rule.
 *
 * @param {object} rule recurring rule
 * @returns {Promise<void>}
 */
async function toggleActive(rule) {
  saving.value = true;
  try {
    await api.recurring.update(rule.id, { active: !rule.active });
    toast.success(rule.active ? 'Rule paused.' : 'Rule resumed.');
  } catch (cause) {
    toast.error(cause.message);
    return;
  } finally {
    saving.value = false;
  }
  await refresh();
}

/**
 * Confirms and deletes a rule.
 *
 * @param {object} rule recurring rule
 * @returns {Promise<void>}
 */
async function removeRule(rule) {
  const accepted = await confirm({
    title: 'Delete rule?',
    message: `"${rule.name}" will be removed. The transactions it already posted stay in your history.`,
    confirmLabel: 'Delete',
    danger: true,
  });
  if (!accepted) {
    return;
  }
  saving.value = true;
  try {
    await api.recurring.remove(rule.id);
    toast.success('Rule deleted.');
  } catch (cause) {
    toast.error(cause.message);
    return;
  } finally {
    saving.value = false;
  }
  await refresh();
}

/**
 * @param {{ created: boolean }} result saved rule summary
 * @returns {Promise<void>}
 */
async function onSaved({ created }) {
  toast.success(created ? 'Rule created.' : 'Rule updated.');
  formOpen.value = false;
  editingRule.value = null;
  await refresh();
}

onMounted(async () => {
  try {
    if (!reference.loaded) {
      await reference.refresh();
    }
  } catch (cause) {
    toast.error(cause.message);
  }
  await refresh();
});
</script>

<template>
  <section
    class="recurring-view"
    data-view="recurring"
    :data-loading="loading ? 'true' : undefined"
  >
    <header class="view-header">
      <div>
        <h2>Bills and subscriptions</h2>
        <p class="muted">
          Recurring bills, subscriptions, income and transfers in one place.
        </p>
      </div>
      <div class="view-actions">
        <Button variant="primary" @click="openCreate('bill')">
          <Icon name="plus" :size="16" />
          New rule
        </Button>
      </div>
    </header>

    <RecurringSuggestions @created="refresh" />

    <Tabs
      :model-value="tab"
      :tabs="TABS"
      label="Bills and subscriptions sections"
      @update:model-value="setTab"
    />

    <ResourceNotice
      subject="recurring activity"
      :loading="loading"
      :error="activeError"
      :has-data="!!activeData"
      @retry="refresh"
    />

    <template v-if="activeData">
      <UpcomingTable
        v-if="tab === 'upcoming'"
        :items="upcomingItems"
        :rules="rules"
        :accounts="reference.accounts"
        :loading="upcomingLoading"
        @post="onPost"
        @skip="skipRule"
        @toggle="toggleActive"
        @edit="openEdit"
        @remove="removeRule"
        @create="openCreate('bill')"
      />

      <SubscriptionTable
        v-else-if="tab === 'subscriptions'"
        :items="subscriptions"
        :accounts="reference.accounts"
        :categories="reference.categories"
        :base-currency="app.baseCurrency"
        :loading="rulesLoading"
        @toggle="toggleActive"
        @skip="skipRule"
        @edit="openEdit"
        @remove="removeRule"
        @create="openCreate('subscription')"
      />

      <BillTable
        v-else
        :rules="bills"
        :transactions="postedTransactions"
        :accounts="reference.accounts"
        :month="currentMonth"
        :loading="rulesLoading || postedLoading"
        @toggle="toggleActive"
        @skip="skipRule"
        @edit="openEdit"
        @remove="removeRule"
        @create="openCreate('bill')"
      />
    </template>

    <RecurringFormModal
      :open="formOpen"
      :rule="editingRule"
      :default-type="defaultType"
      :accounts="reference.accounts"
      :expense-categories="reference.expenseCategories"
      :income-categories="reference.incomeCategories"
      :base-currency="app.baseCurrency"
      @close="formOpen = false"
      @saved="onSaved"
    />

    <Modal
      :open="payPrompt !== null"
      title="Record payment"
      size="sm"
      @close="payPrompt = null"
    >
      <div v-if="payPrompt" class="pay-prompt" data-dialog="variable-amount">
        <p class="muted">
          {{ payPrompt.name }} is due now for
          {{ money(payPrompt.amount, payPrompt.currency) }}. Enter the amount
          actually paid.
        </p>
        <AmountInput
          v-model="payAmount"
          :currency="payPrompt.currency"
          label="Amount paid"
        />
        <AmountInput
          v-if="payNeedsDestination"
          v-model="payToAmount"
          :currency="payPrompt.toCurrency"
          label="Destination amount"
        />
      </div>
      <template #footer>
        <Button variant="ghost" @click="payPrompt = null">Cancel</Button>
        <Button
          variant="primary"
          :disabled="
            saving ||
            !(payAmount > 0) ||
            (payNeedsDestination && !(payToAmount > 0))
          "
          @click="confirmPay"
        >
          Mark paid
        </Button>
      </template>
    </Modal>
  </section>
</template>

<style scoped>
.recurring-view {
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

.pay-prompt {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
</style>
