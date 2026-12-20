<script setup>
import { computed, reactive, ref, watch } from 'vue';
import api from '../../api/index.js';
import { useDate } from '../../composables/useDate.js';
import AmountInput from '../ui/AmountInput.vue';
import Button from '../ui/Button.vue';
import Modal from '../ui/Modal.vue';
import SelectInput from '../ui/SelectInput.vue';
import TextInput from '../ui/TextInput.vue';

/**
 * AccountFormModal props.
 *
 * @typedef {Object} AccountFormModalProps
 * @property {boolean} [open] renders the dialog only while true
 * @property {object|null} [account] account to edit, null to create
 * @property {string} [baseCurrency] base currency used as the create default
 */

/** @type {AccountFormModalProps} */
const props = defineProps({
  open: { type: Boolean, default: false },
  account: { type: Object, default: null },
  baseCurrency: { type: String, default: 'USD' },
});

/**
 * Emits close when the dialog is dismissed and saved after a committed
 * mutation.
 *
 * @type {(event: 'close'|'saved', payload?: { created: boolean, account: object }) => void}
 */
const emit = defineEmits(['close', 'saved']);

const TYPE_ENTRIES = Object.freeze([
  { id: 'checking', label: 'Checking' },
  { id: 'savings', label: 'Savings' },
  { id: 'cash', label: 'Cash' },
  { id: 'credit', label: 'Credit card' },
  { id: 'investment', label: 'Investment' },
  { id: 'loan', label: 'Loan' },
  { id: 'other', label: 'Other' },
]);

const CURRENCY_ENTRIES = Object.freeze([
  { id: 'USD', label: 'USD ($)' },
  { id: 'BRL', label: 'BRL (R$)' },
  { id: 'JPY', label: 'JPY (¥)' },
]);

const DEFAULT_COLOR = '#c9951b';

const { formatDate, today, monthOf, addMonths, daysInMonth } = useDate();

const form = reactive({
  name: '',
  type: 'checking',
  currency: props.baseCurrency,
  initialBalance: 0,
  color: DEFAULT_COLOR,
  note: '',
  creditLimit: 0,
  statementDay: 5,
  dueDay: 25,
  minPaymentRate: 2,
  minPaymentFloor: 2500,
});

const fieldErrors = ref({});
const formError = ref('');
const currencyError = ref('');
const saving = ref(false);

/**
 * @param {object|null} account account carrying reference counts
 * @returns {Array<[string, number]>} the non-zero reference entries
 */
function referenceEntries(account) {
  const references = account?.references ?? {};
  return Object.entries(references).filter(([, count]) => Number(count) > 0);
}

const currencyLocked = computed(
  () => Boolean(props.account) && referenceEntries(props.account).length > 0,
);

const isCredit = computed(() => form.type === 'credit');

/**
 * @param {string} month month in the YYYY-MM form
 * @param {number} day requested day of the month
 * @returns {string} the date with the day clamped to the month length
 */
function dateInMonth(month, day) {
  const [year, monthNumber] = month.split('-').map(Number);
  const clamped = Math.min(
    Math.max(1, Number(day) || 1),
    daysInMonth(year, monthNumber),
  );
  return `${month}-${String(clamped).padStart(2, '0')}`;
}

/**
 * Next statement date from today (day clamped to the month length) and the
 * payment due date, which wraps into the next month when it falls before the
 * statement day.
 *
 * @type {import('vue').ComputedRef<{ statement: string, due: string }|null>}
 */
const statementPreview = computed(() => {
  if (!isCredit.value) {
    return null;
  }
  const statementDay = Number(form.statementDay);
  const dueDay = Number(form.dueDay);
  const validDay = (value) =>
    Number.isInteger(value) && value >= 1 && value <= 28;
  if (!validDay(statementDay) || !validDay(dueDay)) {
    return null;
  }

  const current = today();
  let month = monthOf(current);
  let statement = dateInMonth(month, statementDay);
  if (statement < current) {
    month = monthOf(addMonths(`${month}-01`, 1));
    statement = dateInMonth(month, statementDay);
  }

  const dueMonth =
    dueDay < statementDay ? monthOf(addMonths(`${month}-01`, 1)) : month;
  return { statement, due: dateInMonth(dueMonth, dueDay) };
});

/**
 * Fills the form from the edited account, or with the create defaults.
 *
 * @returns {void}
 */
function reset() {
  const account = props.account;
  form.name = account?.name ?? '';
  form.type = account?.type ?? 'checking';
  form.currency = account?.currency ?? props.baseCurrency;
  form.initialBalance = account?.initialBalance ?? 0;
  form.color = account?.color ?? DEFAULT_COLOR;
  form.note = account?.note ?? '';
  form.creditLimit = account?.creditLimit ?? 0;
  form.statementDay = account?.statementDay ?? 5;
  form.dueDay = account?.dueDay ?? 25;
  form.minPaymentRate =
    Math.round(Number(account?.minPaymentRate ?? 0.02) * 10000) / 100;
  form.minPaymentFloor = account?.minPaymentFloor ?? 2500;
  fieldErrors.value = {};
  formError.value = '';
  currencyError.value = '';
}

watch(
  [() => props.open, () => props.account],
  ([open]) => {
    if (open) {
      reset();
    }
  },
  { immediate: true },
);

/**
 * Validates the form locally and sends the create or update request.
 *
 * @returns {Promise<void>}
 */
async function submit() {
  if (saving.value) {
    return;
  }
  fieldErrors.value = {};
  formError.value = '';
  currencyError.value = '';

  const name = form.name.trim();
  if (!name) {
    fieldErrors.value.name = 'Name is required.';
  }
  if (isCredit.value) {
    if (form.creditLimit === null || form.creditLimit === undefined) {
      fieldErrors.value.creditLimit = 'A credit limit is required.';
    }
    for (const [field, label] of [
      ['statementDay', 'statement day'],
      ['dueDay', 'due day'],
    ]) {
      const value = Number(form[field]);
      if (!(Number.isInteger(value) && value >= 1 && value <= 28)) {
        fieldErrors.value[field] = `Enter a ${label} between 1 and 28.`;
      }
    }
  }
  if (Object.keys(fieldErrors.value).length > 0) {
    return;
  }

  const body = {
    name,
    type: form.type,
    currency: form.currency,
    initialBalance: form.initialBalance ?? 0,
    color: form.color,
    note: form.note.trim() === '' ? null : form.note.trim(),
  };
  if (isCredit.value) {
    body.creditLimit = form.creditLimit ?? 0;
    body.statementDay = Number(form.statementDay);
    body.dueDay = Number(form.dueDay);
    body.minPaymentRate = Number(form.minPaymentRate) / 100;
    body.minPaymentFloor = form.minPaymentFloor ?? 0;
  }

  saving.value = true;
  try {
    const saved = props.account
      ? await api.accounts.update(props.account.id, body)
      : await api.accounts.create(body);
    emit('saved', { created: !props.account, account: saved });
  } catch (error) {
    if (error.status === 409) {
      currencyError.value = error.message;
    }
    const details = Array.isArray(error.details) ? error.details : [];
    for (const detail of details) {
      const field = String(detail.field ?? '');
      if (field && field !== 'currency') {
        fieldErrors.value[field] ??= detail.message;
      }
    }
    if (!currencyError.value && details.length === 0 && error.status !== 409) {
      formError.value = error.message;
    }
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <Modal
    :open="open"
    :title="account ? 'Edit account' : 'New account'"
    size="lg"
    @close="emit('close')"
  >
    <form class="account-form" data-form="account" @submit.prevent="submit">
      <div class="form-grid">
        <TextInput
          v-model="form.name"
          label="Name"
          placeholder="Everyday Checking"
          :error="fieldErrors.name ?? ''"
          required
        />
        <div class="field-block">
          <SelectInput
            v-model="form.type"
            :entries="TYPE_ENTRIES"
            label="Type"
          />
          <p v-if="fieldErrors.type" class="field-error" role="alert">
            {{ fieldErrors.type }}
          </p>
        </div>
        <div class="field-block">
          <SelectInput
            v-model="form.currency"
            :entries="CURRENCY_ENTRIES"
            label="Currency"
            :disabled="currencyLocked"
          />
          <p v-if="currencyLocked" class="field-hint">
            Currency is locked while the account is referenced.
          </p>
          <p v-if="fieldErrors.currency" class="field-error" role="alert">
            {{ fieldErrors.currency }}
          </p>
          <p v-if="currencyError" class="field-error" role="alert">
            {{ currencyError }}
          </p>
        </div>
        <div class="field-block">
          <AmountInput
            v-model="form.initialBalance"
            :currency="form.currency"
            label="Initial balance"
          />
          <p v-if="fieldErrors.initialBalance" class="field-error" role="alert">
            {{ fieldErrors.initialBalance }}
          </p>
        </div>
        <div class="field-block">
          <label class="field-label" for="account-color">Color</label>
          <div class="color-row">
            <input
              id="account-color"
              v-model="form.color"
              class="color-input"
              type="color"
            />
            <span class="color-value numeric">{{ form.color }}</span>
          </div>
          <p v-if="fieldErrors.color" class="field-error" role="alert">
            {{ fieldErrors.color }}
          </p>
        </div>
      </div>

      <div class="field-block">
        <label class="field-label" for="account-note">Note</label>
        <textarea
          id="account-note"
          v-model="form.note"
          class="note-input"
          rows="3"
          maxlength="500"
          placeholder="Optional note about this account"
        />
        <p v-if="fieldErrors.note" class="field-error" role="alert">
          {{ fieldErrors.note }}
        </p>
      </div>

      <fieldset v-if="isCredit" class="credit-fields">
        <legend>Credit terms</legend>
        <div class="form-grid">
          <div class="field-block">
            <AmountInput
              v-model="form.creditLimit"
              :currency="form.currency"
              label="Credit limit"
            />
            <p v-if="fieldErrors.creditLimit" class="field-error" role="alert">
              {{ fieldErrors.creditLimit }}
            </p>
          </div>
          <div class="field-block">
            <label class="field-label" for="account-statement-day">
              Statement day
            </label>
            <input
              id="account-statement-day"
              v-model.number="form.statementDay"
              type="number"
              min="1"
              max="28"
            />
            <p v-if="fieldErrors.statementDay" class="field-error" role="alert">
              {{ fieldErrors.statementDay }}
            </p>
          </div>
          <div class="field-block">
            <label class="field-label" for="account-due-day">Due day</label>
            <input
              id="account-due-day"
              v-model.number="form.dueDay"
              type="number"
              min="1"
              max="28"
            />
            <p v-if="fieldErrors.dueDay" class="field-error" role="alert">
              {{ fieldErrors.dueDay }}
            </p>
          </div>
          <div class="field-block">
            <label class="field-label" for="account-min-rate">
              Minimum payment rate (%)
            </label>
            <input
              id="account-min-rate"
              v-model.number="form.minPaymentRate"
              type="number"
              min="0"
              max="100"
              step="0.01"
            />
            <p
              v-if="fieldErrors.minPaymentRate"
              class="field-error"
              role="alert"
            >
              {{ fieldErrors.minPaymentRate }}
            </p>
          </div>
          <div class="field-block">
            <AmountInput
              v-model="form.minPaymentFloor"
              :currency="form.currency"
              label="Minimum payment floor"
            />
            <p
              v-if="fieldErrors.minPaymentFloor"
              class="field-error"
              role="alert"
            >
              {{ fieldErrors.minPaymentFloor }}
            </p>
          </div>
        </div>

        <p v-if="statementPreview" class="statement-preview">
          Next statement:
          <strong>{{ formatDate(statementPreview.statement) }}</strong>
          · Payment due:
          <strong>{{ formatDate(statementPreview.due) }}</strong>
        </p>
      </fieldset>

      <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
    </form>

    <template #footer>
      <Button variant="ghost" @click="emit('close')">Cancel</Button>
      <Button variant="primary" :disabled="saving" @click="submit">
        {{ saving ? 'Saving...' : account ? 'Save account' : 'Create account' }}
      </Button>
    </template>
  </Modal>
</template>

<style scoped>
.account-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.form-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr));
  gap: var(--space-3);
}

.field-block {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.field-label {
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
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

.color-row {
  display: flex;
  gap: var(--space-2);
  align-items: center;
}

.color-input {
  width: 44px;
  height: 32px;
  padding: 2px;
}

.color-value {
  color: var(--text-muted);
  font-size: 12px;
}

.note-input {
  width: 100%;
}

.credit-fields {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-4);
  background: var(--surface-2);
  border-radius: var(--radius-m);
}

.credit-fields legend {
  padding: 0 var(--space-1);
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.statement-preview {
  color: var(--text-muted);
  font-size: 12px;
}
</style>
