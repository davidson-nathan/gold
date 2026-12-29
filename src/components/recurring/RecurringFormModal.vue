<script setup>
import { computed, reactive, ref, watch } from 'vue';
import api from '../../api/index.js';
import { useDate } from '../../composables/useDate.js';
import AmountInput from '../ui/AmountInput.vue';
import Button from '../ui/Button.vue';
import DateInput from '../ui/DateInput.vue';
import Modal from '../ui/Modal.vue';
import SelectInput from '../ui/SelectInput.vue';
import SearchableSelect from '../ui/SearchableSelect.vue';
import TextInput from '../ui/TextInput.vue';
import Toggle from '../ui/Toggle.vue';

/**
 * RecurringFormModal props.
 *
 * @typedef {Object} RecurringFormModalProps
 * @property {boolean} [open] renders the dialog only while true
 * @property {object|null} [rule] rule to edit, null to create
 * @property {string} [defaultType] type preselected when creating
 * @property {Array<object>} [accounts] accounts available for the rule
 * @property {Array<object>} [expenseCategories] categories for bills and
 *   subscriptions
 * @property {Array<object>} [incomeCategories] categories for income rules
 * @property {string} [baseCurrency] fallback currency before an account is
 *   selected
 */

/** @type {RecurringFormModalProps} */
const props = defineProps({
  open: { type: Boolean, default: false },
  rule: { type: Object, default: null },
  defaultType: { type: String, default: 'bill' },
  accounts: { type: Array, default: () => [] },
  expenseCategories: { type: Array, default: () => [] },
  incomeCategories: { type: Array, default: () => [] },
  baseCurrency: { type: String, default: 'USD' },
});

/**
 * Emits close when the dialog is dismissed and saved after a committed
 * mutation.
 *
 * @type {(event: 'close', payload?: void) => void
 *   | (event: 'saved', payload: { created: boolean, rule: object }) => void}
 */
const emit = defineEmits(['close', 'saved']);

const TYPE_ENTRIES = Object.freeze([
  { id: 'bill', label: 'Bill' },
  { id: 'subscription', label: 'Subscription' },
  { id: 'income', label: 'Income' },
  { id: 'transfer', label: 'Transfer' },
]);

const FREQUENCY_ENTRIES = Object.freeze([
  { id: 'once', label: 'One time' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'biweekly', label: 'Every 2 weeks' },
  { id: 'monthly', label: 'Monthly' },
  { id: 'semimonthly', label: 'Twice a month' },
  { id: 'quarterly', label: 'Every 3 months' },
  { id: 'yearly', label: 'Yearly' },
]);

const DAY_BASED = Object.freeze([
  'monthly',
  'semimonthly',
  'quarterly',
  'yearly',
]);

const {
  addDays,
  addMonths,
  daysInMonth,
  diffDays,
  formatDate,
  monthOf,
  today,
} = useDate();

const form = reactive({
  type: 'bill',
  name: '',
  amount: null,
  variable: false,
  frequency: 'monthly',
  startDate: '',
  dayOfMonth: 1,
  secondDayOfMonth: 15,
  endDate: '',
  accountId: '',
  toAccountId: '',
  toAmount: null,
  categoryId: '',
  autoPost: true,
  notifyDaysBefore: 3,
  url: '',
});

const errors = ref({});
const formError = ref('');
const saving = ref(false);
let previousCrossCurrency = null;

const isTransfer = computed(() => form.type === 'transfer');
const isSubscription = computed(() => form.type === 'subscription');
const dayBased = computed(() => DAY_BASED.includes(form.frequency));
const semimonthly = computed(() => form.frequency === 'semimonthly');

/**
 * @param {string} id account id
 * @returns {object|null} the matching account
 */
function findAccount(id) {
  return props.accounts.find((account) => account.id === id) ?? null;
}

const accountCurrency = computed(
  () => findAccount(form.accountId)?.currency ?? props.baseCurrency,
);

const destinationAccount = computed(() => findAccount(form.toAccountId));

const destinationCurrency = computed(
  () => destinationAccount.value?.currency ?? props.baseCurrency,
);

/**
 * Whether the two legs of a transfer use different currencies; only then is
 * an explicit destination amount required.
 */
const crossCurrency = computed(
  () =>
    isTransfer.value &&
    form.toAccountId !== '' &&
    accountCurrency.value !== destinationCurrency.value,
);

const accountEntries = computed(() =>
  props.accounts.map((account) => ({
    id: account.id,
    label: `${account.name} (${account.currency})`,
  })),
);

const categoryEntries = computed(() =>
  (form.type === 'income'
    ? props.incomeCategories
    : props.expenseCategories
  ).map((category) => ({ id: category.id, label: category.name })),
);

/**
 * @param {number} value day of month
 * @returns {string} two digit day
 */
function pad(value) {
  return String(value).padStart(2, '0');
}

/**
 * @param {string} month month in the YYYY-MM form
 * @param {number} day requested day of month
 * @returns {string} the day clamped to the month length
 */
function clampedDate(month, day) {
  return `${month}-${pad(Math.min(day, daysInMonth(month)))}`;
}

/**
 * First occurrence strictly after a date, mirroring the schedule rules of
 * the recurring engine so the preview matches what the server will store.
 *
 * @param {{ frequency: string, startDate: string, dayOfMonth?: number,
 *   secondDayOfMonth?: number|null }} rule schedule fields
 * @param {string} after calendar date
 * @returns {string|null} the next occurrence, or null when none follows
 */
function nextOccurrence(rule, after) {
  const { frequency, startDate } = rule;

  if (!startDate) {
    return null;
  }
  if (frequency === 'once') {
    return startDate > after ? startDate : null;
  }

  if (frequency === 'weekly' || frequency === 'biweekly') {
    const step = frequency === 'weekly' ? 7 : 14;
    if (after < startDate) {
      return startDate;
    }
    const steps = Math.floor(diffDays(after, startDate) / step) + 1;
    return addDays(startDate, steps * step);
  }

  if (frequency === 'semimonthly') {
    const days = [
      ...new Set(
        [rule.dayOfMonth, rule.secondDayOfMonth].filter(
          (day) => Number.isInteger(day) && day > 0,
        ),
      ),
    ].sort((left, right) => left - right);
    let month = monthOf(after);
    for (let index = 0; index < 24; index += 1) {
      const candidate = days
        .map((day) => clampedDate(month, day))
        .filter((date) => date >= startDate && date > after)
        .sort()[0];
      if (candidate) {
        return candidate;
      }
      month = monthOf(addMonths(`${month}-01`, 1));
    }
    return null;
  }

  const stepMonths =
    frequency === 'quarterly' ? 3 : frequency === 'yearly' ? 12 : 1;
  let month = monthOf(after);
  for (let index = 0; index < 60; index += 1) {
    const monthsApart =
      (Number(month.slice(0, 4)) - Number(startDate.slice(0, 4))) * 12 +
      (Number(month.slice(5, 7)) - Number(startDate.slice(5, 7)));
    const candidate = clampedDate(month, rule.dayOfMonth ?? 1);
    if (
      monthsApart >= 0 &&
      monthsApart % stepMonths === 0 &&
      candidate >= startDate &&
      candidate > after
    ) {
      return candidate;
    }
    month = monthOf(addMonths(`${month}-01`, 1));
  }
  return null;
}

/** The next three occurrence dates of the schedule being edited. */
const previewDates = computed(() => {
  if (!form.startDate) {
    return [];
  }
  const schedule = {
    frequency: form.frequency,
    startDate: form.startDate,
    dayOfMonth: Number(form.dayOfMonth) || Number(form.startDate.slice(8)),
    secondDayOfMonth: semimonthly.value
      ? Number(form.secondDayOfMonth) || null
      : null,
  };
  const dates = [];
  let after = addDays(form.startDate, -1);
  for (let index = 0; index < 3; index += 1) {
    const date = nextOccurrence(schedule, after);
    if (!date) {
      break;
    }
    dates.push(date);
    after = date;
  }
  return dates;
});

/**
 * Fills the form from the edited rule, or with the create defaults.
 *
 * @returns {void}
 */
function reset() {
  const rule = props.rule;
  form.type = rule?.type ?? props.defaultType;
  form.name = rule?.name ?? '';
  form.amount = rule?.amount ?? null;
  form.variable = rule?.variable ?? false;
  form.frequency = rule?.frequency ?? 'monthly';
  form.startDate = rule?.startDate ?? today();
  form.dayOfMonth = rule?.dayOfMonth ?? Number(form.startDate.slice(8));
  form.secondDayOfMonth = rule?.secondDayOfMonth ?? 15;
  form.endDate = rule?.endDate ?? '';
  form.accountId = rule?.accountId ?? props.accounts[0]?.id ?? '';
  form.toAccountId = rule?.toAccountId ?? '';
  form.toAmount = rule?.toAmount ?? null;
  form.categoryId = rule?.categoryId ?? '';
  form.autoPost = rule?.autoPost ?? true;
  form.notifyDaysBefore = rule?.notifyDaysBefore ?? 3;
  form.url = rule?.url ?? '';
  errors.value = {};
  formError.value = '';
  previousCrossCurrency = crossCurrency.value;
}

watch(
  [() => props.open, () => props.rule],
  ([open]) => {
    if (open) {
      reset();
    }
  },
  { immediate: true },
);

// The destination amount follows the source amount only while both accounts
// share a currency. On the transition to a cross-currency transfer the copied
// value belongs to the wrong currency, so it is dropped and must be entered
// again. The hydration run is skipped so an edited cross-currency rule keeps
// its stored destination amount.
watch([() => form.amount, crossCurrency], ([amount, cross]) => {
  const wasCross = previousCrossCurrency;
  previousCrossCurrency = cross;
  if (cross) {
    if (wasCross === false) {
      form.toAmount = null;
    }
    return;
  }
  form.toAmount = amount;
});

/**
 * Changes the rule type and clears the errors of the previous one.
 *
 * @param {string} value new type
 * @returns {void}
 */
function setType(value) {
  form.type = value;
  form.categoryId = '';
  errors.value = {};
}

/**
 * Validates the form locally and sends the create or update request.
 * Validation details of the response are shown under the field they name.
 *
 * @returns {Promise<void>}
 */
async function submit() {
  if (saving.value) {
    return;
  }
  errors.value = {};
  formError.value = '';

  const name = form.name.trim();
  if (!name) {
    errors.value.name = 'Name is required.';
  }
  if (form.amount === null || form.amount === undefined || form.amount < 1) {
    errors.value.amount = 'Enter an amount greater than zero.';
  }
  if (!form.startDate) {
    errors.value.startDate = 'Pick a start date.';
  }
  if (!form.accountId) {
    errors.value.accountId = 'Pick an account.';
  }
  if (isTransfer.value) {
    if (!form.toAccountId) {
      errors.value.toAccountId = 'Pick a destination account.';
    } else if (form.toAccountId === form.accountId) {
      errors.value.toAccountId = 'Pick a different destination account.';
    }
    if (
      crossCurrency.value &&
      (form.toAmount === null ||
        form.toAmount === undefined ||
        form.toAmount < 1)
    ) {
      errors.value.toAmount = 'Enter the destination amount.';
    }
  } else if (!form.categoryId) {
    errors.value.categoryId = 'Pick a category.';
  }
  if (
    !Number.isInteger(form.notifyDaysBefore) ||
    form.notifyDaysBefore < 1 ||
    form.notifyDaysBefore > 14
  ) {
    errors.value.notifyDaysBefore = 'Use 1 to 14 days.';
  }
  if (Object.keys(errors.value).length > 0) {
    return;
  }

  const body = {
    type: form.type,
    name,
    amount: form.amount,
    variable: form.variable,
    autoPost: form.autoPost,
    notifyDaysBefore: form.notifyDaysBefore,
    accountId: form.accountId,
  };

  const rule = props.rule;
  if (!rule) {
    body.frequency = form.frequency;
    body.startDate = form.startDate;
    body.endDate = form.endDate || null;
    if (dayBased.value) {
      body.dayOfMonth =
        Number(form.dayOfMonth) || Number(form.startDate.slice(8));
    }
    if (semimonthly.value) {
      body.secondDayOfMonth = Number(form.secondDayOfMonth) || null;
    }
  } else {
    if (form.frequency !== rule.frequency) {
      body.frequency = form.frequency;
    }
    if (form.startDate !== rule.startDate) {
      body.startDate = form.startDate;
    }
    if ((form.endDate || null) !== (rule.endDate ?? null)) {
      body.endDate = form.endDate || null;
    }
    if (dayBased.value && Number(form.dayOfMonth) !== rule.dayOfMonth) {
      body.dayOfMonth = Number(form.dayOfMonth);
    }
    if (
      semimonthly.value &&
      Number(form.secondDayOfMonth) !== rule.secondDayOfMonth
    ) {
      body.secondDayOfMonth = Number(form.secondDayOfMonth);
    }
  }

  if (isTransfer.value) {
    body.toAccountId = form.toAccountId;
    body.toAmount = crossCurrency.value ? form.toAmount : form.amount;
  } else {
    body.categoryId = form.categoryId;
    if (isSubscription.value) {
      body.url = form.url.trim() || null;
    }
    if (!props.rule) {
      body.payee = name;
    } else if ((props.rule.payee ?? '') === props.rule.name) {
      body.payee = name;
    }
  }

  saving.value = true;
  try {
    const saved = props.rule
      ? await api.recurring.update(props.rule.id, body)
      : await api.recurring.create(body);
    emit('saved', { created: !props.rule, rule: saved });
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
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <Modal
    :open="open"
    :title="rule ? 'Edit recurring rule' : 'New recurring rule'"
    size="lg"
    @close="emit('close')"
  >
    <form class="rule-form" data-form="recurring" @submit.prevent="submit">
      <div class="form-grid">
        <div class="field-block" data-field="type">
          <SelectInput
            :model-value="form.type"
            :entries="TYPE_ENTRIES"
            label="Type"
            @update:model-value="setType"
          />
          <p v-if="errors.type" class="field-error" role="alert">
            {{ errors.type }}
          </p>
        </div>

        <div class="field-block" data-field="name">
          <TextInput
            v-model="form.name"
            label="Name"
            placeholder="Rent"
            :error="errors.name ?? ''"
            required
          />
        </div>

        <div class="field-block" data-field="account">
          <SelectInput
            v-model="form.accountId"
            :entries="accountEntries"
            label="Account"
            placeholder="Select an account"
          />
          <p v-if="errors.accountId" class="field-error" role="alert">
            {{ errors.accountId }}
          </p>
        </div>

        <div class="field-block" data-field="amount">
          <AmountInput
            v-model="form.amount"
            :currency="accountCurrency"
            label="Amount"
          />
          <p v-if="errors.amount" class="field-error" role="alert">
            {{ errors.amount }}
          </p>
        </div>
      </div>

      <Toggle v-model="form.variable" label="Amount varies each time" />
      <p v-if="errors.variable" class="field-error" role="alert">
        {{ errors.variable }}
      </p>

      <fieldset class="schedule">
        <legend class="field-label">Schedule</legend>
        <div class="form-grid">
          <div class="field-block" data-field="frequency">
            <SelectInput
              v-model="form.frequency"
              :entries="FREQUENCY_ENTRIES"
              label="Frequency"
            />
            <p v-if="errors.frequency" class="field-error" role="alert">
              {{ errors.frequency }}
            </p>
          </div>

          <div class="field-block" data-field="start-date">
            <DateInput v-model="form.startDate" label="Start date" />
            <p v-if="errors.startDate" class="field-error" role="alert">
              {{ errors.startDate }}
            </p>
          </div>

          <div v-if="dayBased" class="field-block" data-field="day-of-month">
            <label class="field-label" for="recurring-day">Day of month</label>
            <input
              id="recurring-day"
              v-model.number="form.dayOfMonth"
              type="number"
              min="1"
              max="31"
            />
            <p class="field-hint">31 means the last day of shorter months.</p>
            <p v-if="errors.dayOfMonth" class="field-error" role="alert">
              {{ errors.dayOfMonth }}
            </p>
          </div>

          <div v-if="semimonthly" class="field-block" data-field="second-day">
            <label class="field-label" for="recurring-second-day">
              Second day of month
            </label>
            <input
              id="recurring-second-day"
              v-model.number="form.secondDayOfMonth"
              type="number"
              min="1"
              max="31"
            />
            <p v-if="errors.secondDayOfMonth" class="field-error" role="alert">
              {{ errors.secondDayOfMonth }}
            </p>
          </div>

          <div class="field-block" data-field="end-date">
            <DateInput v-model="form.endDate" label="End date (optional)" />
            <p v-if="errors.endDate" class="field-error" role="alert">
              {{ errors.endDate }}
            </p>
          </div>
        </div>

        <div class="schedule-preview" data-schedule-preview>
          <span class="field-label">Next dates</span>
          <p v-if="previewDates.length === 0" class="muted">
            Pick a start date to preview the schedule.
          </p>
          <ol v-else class="preview-list">
            <li v-for="date in previewDates" :key="date">
              {{ formatDate(date) }}
            </li>
          </ol>
        </div>
      </fieldset>

      <template v-if="isTransfer">
        <div class="form-grid">
          <div class="field-block" data-field="to-account">
            <SelectInput
              v-model="form.toAccountId"
              :entries="accountEntries"
              label="Destination account"
              placeholder="Select an account"
            />
            <p v-if="errors.toAccountId" class="field-error" role="alert">
              {{ errors.toAccountId }}
            </p>
          </div>

          <div v-if="crossCurrency" class="field-block" data-field="to-amount">
            <AmountInput
              v-model="form.toAmount"
              :currency="destinationCurrency"
              label="Destination amount"
            />
            <p class="field-hint">
              The account currencies differ, so the destination amount is
              entered explicitly.
            </p>
            <p v-if="errors.toAmount" class="field-error" role="alert">
              {{ errors.toAmount }}
            </p>
          </div>
        </div>
      </template>

      <div v-else class="form-grid">
        <div class="field-block" data-field="category">
          <SearchableSelect
            v-model="form.categoryId"
            :entries="categoryEntries"
            :label="form.type === 'income' ? 'Income category' : 'Category'"
            placeholder="Search or choose a category"
          />
          <p v-if="errors.categoryId" class="field-error" role="alert">
            {{ errors.categoryId }}
          </p>
        </div>

        <div v-if="isSubscription" class="field-block" data-field="url">
          <TextInput
            v-model="form.url"
            label="Service URL"
            placeholder="https://example.com/account"
            hint="Plain text, stored with the subscription."
          />
          <p v-if="errors.url" class="field-error" role="alert">
            {{ errors.url }}
          </p>
        </div>
      </div>

      <div class="form-grid">
        <div class="field-block">
          <Toggle v-model="form.autoPost" label="Post automatically when due" />
          <p v-if="errors.autoPost" class="field-error" role="alert">
            {{ errors.autoPost }}
          </p>
        </div>

        <div class="field-block" data-field="notify-days">
          <label class="field-label" for="recurring-reminder">
            Reminder days before
          </label>
          <input
            id="recurring-reminder"
            v-model.number="form.notifyDaysBefore"
            type="number"
            min="1"
            max="14"
          />
          <p v-if="errors.notifyDaysBefore" class="field-error" role="alert">
            {{ errors.notifyDaysBefore }}
          </p>
        </div>
      </div>

      <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
    </form>

    <template #footer>
      <Button variant="ghost" @click="emit('close')">Cancel</Button>
      <Button variant="primary" :disabled="saving" @click="submit">
        {{ saving ? 'Saving...' : rule ? 'Save rule' : 'Create rule' }}
      </Button>
    </template>
  </Modal>
</template>

<style scoped>
.rule-form {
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

.schedule {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}

.schedule-preview {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.preview-list {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  padding: 0;
  margin: 0;
  list-style: none;
}

.preview-list li {
  padding: var(--space-1) var(--space-2);
  color: var(--text-muted);
  font-size: 12px;
  background: var(--surface-2);
  border-radius: var(--radius-s);
}
</style>
