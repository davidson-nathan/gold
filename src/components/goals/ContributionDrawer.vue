<script setup>
import { computed, reactive, ref, watch } from 'vue';
import api from '../../api/index.js';
import { useDate } from '../../composables/useDate.js';
import { useMoney } from '../../composables/useMoney.js';
import { useToast } from '../../composables/useToast.js';
import AmountInput from '../ui/AmountInput.vue';
import Button from '../ui/Button.vue';
import DateInput from '../ui/DateInput.vue';
import Drawer from '../ui/Drawer.vue';
import Icon from '../ui/Icon.vue';
import SelectInput from '../ui/SelectInput.vue';
import TextInput from '../ui/TextInput.vue';

/**
 * ContributionDrawer props.
 *
 * @typedef {Object} ContributionDrawerProps
 * @property {boolean} [open] renders the panel only while true
 * @property {object|null} [goal] goal receiving the contribution
 * @property {Array<object>} [accounts] accounts available as the transfer source
 */

/** @type {ContributionDrawerProps} */
const props = defineProps({
  open: { type: Boolean, default: false },
  goal: { type: Object, default: null },
  accounts: { type: Array, default: () => [] },
});

/**
 * Emits close when the panel is dismissed and changed after a committed
 * contribution mutation.
 *
 * @type {(event: 'close', payload?: void) => void
 *   | (event: 'changed', payload?: void) => void}
 */
const emit = defineEmits(['close', 'changed']);

const { money } = useMoney();
const { formatDate, today } = useDate();
const { toast, confirm } = useToast();

const form = reactive({
  amount: null,
  date: today(),
  note: '',
  sourceAccountId: '',
  fromAmount: null,
  destinationAccountId: '',
  toAmount: null,
});

const errors = ref({});
const formError = ref('');
const contributions = ref([]);
const loading = ref(false);
const saving = ref(false);
const roundUp = ref(null);
const applyingRoundUp = ref(false);
const action = ref('contribution');
const withdrawalReview = ref(false);

const accountEntries = computed(() =>
  props.accounts.map((account) => ({
    id: account.id,
    label: `${account.name} (${account.currency})`,
  })),
);

const sourceAccount = computed(
  () =>
    props.accounts.find((account) => account.id === form.sourceAccountId) ??
    null,
);

const sourceCurrency = computed(() => sourceAccount.value?.currency ?? '');

const destinationAccount = computed(
  () =>
    props.accounts.find(
      (account) => account.id === form.destinationAccountId,
    ) ?? null,
);
const destinationCurrency = computed(
  () => destinationAccount.value?.currency ?? '',
);
const needsDestinationAmount = computed(
  () =>
    destinationAccount.value !== null &&
    destinationCurrency.value !== goalCurrency.value,
);
const liquidAccounts = computed(() =>
  props.accounts.filter((account) =>
    ['checking', 'savings', 'cash', 'other'].includes(account.type),
  ),
);
const destinationEntries = computed(() =>
  liquidAccounts.value.map((account) => ({
    id: account.id,
    label: `${account.name} (${account.currency})`,
  })),
);
const savedAsOfDate = computed(() =>
  contributions.value.reduce((total, item) => {
    if (item.date > form.date) return total;
    return total + (item.kind === 'withdrawal' ? -item.amount : item.amount);
  }, 0),
);

const needsSourceAmount = computed(
  () =>
    sourceAccount.value !== null &&
    props.goal !== null &&
    sourceAccount.value.currency !== props.goal.currency,
);

const goalCurrency = computed(() => props.goal?.currency ?? 'USD');

/**
 * Loads the contribution history of the open goal, newest first.
 *
 * @returns {Promise<void>}
 */
async function loadContributions() {
  if (!props.goal) {
    contributions.value = [];
    return;
  }
  loading.value = true;
  try {
    const response = await api.goals.contributions(props.goal.id);
    contributions.value = Array.isArray(response?.items) ? response.items : [];
  } catch (error) {
    contributions.value = [];
    formError.value = error.message;
    toast.error(error.message);
  } finally {
    loading.value = false;
  }
}

async function loadRoundUp() {
  roundUp.value = null;
  if (!props.goal?.roundUpStep) {
    return;
  }
  try {
    roundUp.value = await api.goals.roundUp(props.goal.id);
  } catch (error) {
    formError.value = error.message;
    toast.error(error.message);
  }
}

async function applyRoundUps() {
  if (
    applyingRoundUp.value ||
    !props.goal?.roundUpStep ||
    !roundUp.value?.amount
  ) {
    return;
  }
  formError.value = '';
  const body = {};
  if (form.sourceAccountId) {
    body.transferFromAccountId = form.sourceAccountId;
    if (needsSourceAmount.value) {
      if (
        form.fromAmount === null ||
        form.fromAmount === undefined ||
        form.fromAmount < 1
      ) {
        errors.value.fromAmount = 'Enter the source amount.';
        return;
      }
      body.fromAmount = form.fromAmount;
    }
  }
  applyingRoundUp.value = true;
  try {
    await api.goals.applyRoundUp(props.goal.id, body);
    toast.success('Round-ups applied.');
    roundUp.value = { ...roundUp.value, amount: 0 };
    await loadContributions();
    emit('changed');
  } catch (error) {
    formError.value = error.message;
    toast.error(error.message);
  } finally {
    applyingRoundUp.value = false;
  }
}

/**
 * @param {object} contribution stored contribution
 * @returns {string} accessible name of its delete button
 */
function deleteLabel(contribution) {
  return `Delete contribution of ${money(
    contribution.amount,
    contribution.currency,
  )}`;
}

watch(
  [() => props.open, () => props.goal],
  ([open]) => {
    if (!open) {
      return;
    }
    form.amount = null;
    form.date = today();
    form.note = '';
    form.sourceAccountId = '';
    form.fromAmount = null;
    form.destinationAccountId = '';
    form.toAmount = null;
    action.value = 'contribution';
    withdrawalReview.value = false;
    errors.value = {};
    formError.value = '';
    roundUp.value = null;
    loadContributions();
    loadRoundUp();
  },
  { immediate: true },
);

watch(needsSourceAmount, (needed) => {
  if (!needed) {
    form.fromAmount = null;
  }
});

watch(needsDestinationAmount, (needed) => {
  if (!needed) form.toAmount = null;
});

/**
 * Validates the form and records the contribution. The amount is always in
 * the goal currency; a source account in another currency requires the
 * explicit source amount.
 *
 * @returns {Promise<void>}
 */
async function submit() {
  if (saving.value || !props.goal) {
    return;
  }
  errors.value = {};
  formError.value = '';

  if (form.amount === null || form.amount === undefined || form.amount < 1) {
    errors.value.amount = 'Enter an amount greater than zero.';
  }
  if (!form.date) {
    errors.value.date = 'Choose a date.';
  }
  if (
    needsSourceAmount.value &&
    (form.fromAmount === null ||
      form.fromAmount === undefined ||
      form.fromAmount < 1)
  ) {
    errors.value.fromAmount = 'Enter the source amount.';
  }
  if (Object.keys(errors.value).length > 0) {
    return;
  }

  const body = {
    date: form.date,
    amount: form.amount,
    note: form.note.trim() === '' ? null : form.note.trim(),
  };
  if (form.sourceAccountId) {
    body.transferFromAccountId = form.sourceAccountId;
    if (needsSourceAmount.value) {
      body.fromAmount = form.fromAmount;
    }
  }

  saving.value = true;
  try {
    await api.goals.addContribution(props.goal.id, body);
    toast.success('Contribution added.');
    form.amount = null;
    form.note = '';
    form.fromAmount = null;
    await loadContributions();
    emit('changed');
  } catch (error) {
    const details = Array.isArray(error.details) ? error.details : [];
    for (const detail of details) {
      const field = String(detail.field ?? '');
      if (field) {
        errors.value[field] ??= detail.message;
      } else {
        formError.value ||= detail.message;
      }
    }
    if (details.length === 0) {
      formError.value = error.message;
    }
    toast.error(error.message);
  } finally {
    saving.value = false;
  }
}

function reviewWithdrawal() {
  errors.value = {};
  formError.value = '';
  if (!form.date) errors.value.date = 'Choose a date.';
  if (form.amount === null || form.amount === undefined || form.amount < 1) {
    errors.value.amount = 'Enter an amount greater than zero.';
  } else if (form.amount > savedAsOfDate.value) {
    errors.value.amount = 'Amount exceeds the saved balance on this date.';
  }
  if (needsDestinationAmount.value && (!form.toAmount || form.toAmount < 1)) {
    errors.value.toAmount = 'Enter the destination amount.';
  }
  if (Object.keys(errors.value).length === 0) withdrawalReview.value = true;
}

async function submitWithdrawal() {
  if (saving.value || !props.goal) return;
  const body = {
    date: form.date,
    amount: form.amount,
    note: form.note.trim() || null,
  };
  if (form.destinationAccountId) {
    body.transferToAccountId = form.destinationAccountId;
    if (needsDestinationAmount.value) body.toAmount = form.toAmount;
  }
  saving.value = true;
  formError.value = '';
  try {
    await api.goals.addWithdrawal(props.goal.id, body);
    toast.success('Withdrawal recorded.');
    withdrawalReview.value = false;
    form.amount = null;
    form.note = '';
    form.toAmount = null;
    await loadContributions();
    emit('changed');
  } catch (error) {
    withdrawalReview.value = false;
    const details = Array.isArray(error.details) ? error.details : [];
    for (const detail of details) {
      const field = String(detail.field ?? '');
      if (field) errors.value[field] ??= detail.message;
      else formError.value ||= detail.message;
    }
    if (details.length === 0) formError.value = error.message;
    toast.error(error.message);
  } finally {
    saving.value = false;
  }
}

/**
 * Confirms and deletes one contribution, including its linked transfer.
 *
 * @param {object} contribution stored contribution
 * @returns {Promise<void>}
 */
async function removeContribution(contribution) {
  const accepted = await confirm({
    title: 'Delete contribution?',
    message: contribution.transactionId
      ? 'The contribution and its linked transfer transaction will be removed permanently.'
      : 'The contribution will be removed permanently.',
    confirmLabel: 'Delete',
    danger: true,
  });
  if (!accepted) {
    return;
  }
  try {
    await api.goals.removeContribution(contribution.id);
    toast.success('Contribution deleted.');
    await loadContributions();
    emit('changed');
  } catch (error) {
    formError.value = error.message;
    toast.error(error.message);
  }
}
</script>

<template>
  <Drawer
    :open="open"
    :title="goal ? `Contributions: ${goal.name}` : 'Contributions'"
    @close="emit('close')"
  >
    <div
      v-if="goal"
      class="contribution-panel"
      :data-loading="loading ? 'true' : undefined"
    >
      <div class="action-switch" role="group" aria-label="Goal transaction">
        <Button
          variant="secondary"
          :aria-pressed="action === 'contribution'"
          @click="
            action = 'contribution';
            withdrawalReview = false;
          "
        >
          Add contribution
        </Button>
        <Button
          variant="secondary"
          :aria-pressed="action === 'withdrawal'"
          @click="
            action = 'withdrawal';
            withdrawalReview = false;
          "
        >
          Withdraw
        </Button>
      </div>
      <section
        v-if="withdrawalReview"
        class="withdrawal-review"
        aria-label="Review withdrawal"
      >
        <h3>Review withdrawal</h3>
        <p>
          {{ money(form.amount, goalCurrency) }} from {{ goal.name }} on
          {{ formatDate(form.date) }}
        </p>
        <p>
          Saved balance on that date: {{ money(savedAsOfDate, goalCurrency) }}
        </p>
        <p v-if="form.destinationAccountId">
          Destination: {{ destinationAccount?.name }},
          {{
            money(
              needsDestinationAmount ? form.toAmount : form.amount,
              destinationCurrency,
            )
          }}
        </p>
        <p v-if="form.note">{{ form.note }}</p>
        <div class="review-actions">
          <Button variant="ghost" @click="withdrawalReview = false">
            Back
          </Button>
          <Button
            variant="primary"
            :disabled="saving"
            @click="submitWithdrawal"
          >
            {{ saving ? 'Recording...' : 'Confirm withdrawal' }}
          </Button>
        </div>
      </section>
      <form
        v-else
        class="contribution-form"
        @submit.prevent="
          action === 'withdrawal' ? reviewWithdrawal() : submit()
        "
      >
        <AmountInput
          v-model="form.amount"
          :currency="goalCurrency"
          label="Amount"
        />
        <p v-if="errors.amount" class="field-error" role="alert">
          {{ errors.amount }}
        </p>
        <p
          v-if="action === 'withdrawal' && form.amount > savedAsOfDate"
          class="field-error"
          role="alert"
        >
          Amount exceeds the saved balance on this date.
        </p>
        <p v-if="action === 'withdrawal'" class="field-hint">
          Available on {{ form.date }}: {{ money(savedAsOfDate, goalCurrency) }}
        </p>

        <DateInput v-model="form.date" label="Date" />
        <p v-if="errors.date" class="field-error" role="alert">
          {{ errors.date }}
        </p>

        <TextInput
          v-model="form.note"
          label="Note"
          placeholder="Optional note"
        />

        <SelectInput
          v-if="action === 'contribution'"
          v-model="form.sourceAccountId"
          :entries="accountEntries"
          label="Transfer from account"
          placeholder="No transfer"
        />

        <SelectInput
          v-if="action === 'withdrawal' && goal.linkedAccountId"
          v-model="form.destinationAccountId"
          :entries="destinationEntries"
          label="Transfer to liquid account"
          placeholder="No destination transfer"
        />
        <p
          v-if="action === 'withdrawal' && !goal.linkedAccountId"
          class="field-hint"
        >
          This goal has no linked account, so no account transfer will be made.
        </p>

        <div
          v-if="action === 'contribution' && needsSourceAmount"
          class="field-block"
        >
          <AmountInput
            v-model="form.fromAmount"
            :currency="sourceCurrency"
            :label="`Source amount (${sourceCurrency})`"
          />
          <p class="field-hint">
            The account currency differs from the goal currency, so the source
            leg is entered separately.
          </p>
          <p v-if="errors.fromAmount" class="field-error" role="alert">
            {{ errors.fromAmount }}
          </p>
        </div>
        <div
          v-if="action === 'withdrawal' && needsDestinationAmount"
          class="field-block"
        >
          <AmountInput
            v-model="form.toAmount"
            :currency="destinationCurrency"
            :label="`Destination amount (${destinationCurrency})`"
          />
          <p v-if="errors.toAmount" class="field-error" role="alert">
            {{ errors.toAmount }}
          </p>
        </div>
        <p
          v-else-if="action === 'contribution' && errors.transferFromAccountId"
          class="field-error"
          role="alert"
        >
          {{ errors.transferFromAccountId }}
        </p>

        <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>

        <Button
          type="submit"
          variant="primary"
          :disabled="
            saving || (action === 'withdrawal' && form.amount > savedAsOfDate)
          "
          class="contribution-submit"
        >
          <Icon :name="action === 'withdrawal' ? 'minus' : 'plus'" :size="16" />
          {{
            action === 'withdrawal'
              ? 'Review withdrawal'
              : saving
                ? 'Adding...'
                : 'Add contribution'
          }}
        </Button>
      </form>

      <section
        v-if="goal.roundUpStep"
        class="round-up-panel"
        aria-label="Round-ups"
      >
        <div>
          <h3>Round-ups</h3>
          <p v-if="roundUp" class="muted">
            Pending: {{ money(roundUp.amount, roundUp.currency) }}
          </p>
          <p v-else class="muted">Loading pending round-ups...</p>
        </div>
        <Button
          variant="secondary"
          :disabled="applyingRoundUp || !roundUp || roundUp.amount <= 0"
          @click="applyRoundUps"
        >
          {{ applyingRoundUp ? 'Applying...' : 'Apply round-ups' }}
        </Button>
      </section>

      <section class="history" aria-label="Contribution history">
        <h3>History</h3>
        <p v-if="!loading && contributions.length === 0" class="muted">
          No contributions yet.
        </p>
        <ul class="history-list">
          <li
            v-for="contribution in contributions"
            :key="contribution.id"
            class="history-row"
          >
            <span class="history-date muted">
              {{ formatDate(contribution.date) }}
            </span>
            <span class="history-amount numeric">
              {{ money(contribution.amount, contribution.currency) }}
            </span>
            <span v-if="contribution.note" class="history-note muted">
              {{ contribution.note }}
            </span>
            <Button
              variant="ghost"
              size="sm"
              class="history-delete"
              :aria-label="deleteLabel(contribution)"
              @click="removeContribution(contribution)"
            >
              <Icon name="trash-2" :size="16" />
            </Button>
          </li>
        </ul>
      </section>
    </div>
  </Drawer>
</template>

<style scoped>
.contribution-panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
}

.contribution-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.field-block {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.field-hint {
  color: var(--text-muted);
  font-size: 12px;
}

.field-error,
.form-error {
  color: var(--danger);
  font-size: 12px;
}

.contribution-submit {
  align-self: flex-start;
}

.round-up-panel {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
  justify-content: space-between;
  padding: var(--space-3);
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}

.round-up-panel h3,
.round-up-panel p {
  margin: 0;
}

.history {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding-top: var(--space-3);
  border-top: 1px solid var(--border);
}

.history-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}

.history-row {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  padding: var(--space-2);
  border-radius: var(--radius-s);
}

.history-row:hover {
  background: var(--surface-2);
}

.history-date {
  flex: none;
  font-size: 12px;
}

.history-amount {
  font-weight: 600;
  white-space: nowrap;
}

.history-note {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.history-delete {
  margin-left: auto;
}
</style>
