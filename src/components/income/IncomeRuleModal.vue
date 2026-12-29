<script setup>
import { computed, reactive, ref, watch } from 'vue';
import api from '../../api/index.js';
import {
  addDays,
  addMonths,
  daysInMonth,
  diffDays,
  monthOf,
  today,
} from '../../lib/date.js';
import { useDate } from '../../composables/useDate.js';
import { useToast } from '../../composables/useToast.js';
import AmountInput from '../ui/AmountInput.vue';
import Button from '../ui/Button.vue';
import DateInput from '../ui/DateInput.vue';
import Modal from '../ui/Modal.vue';
import SelectInput from '../ui/SelectInput.vue';
import SearchableSelect from '../ui/SearchableSelect.vue';
import TextInput from '../ui/TextInput.vue';
import Toggle from '../ui/Toggle.vue';

/**
 * IncomeRuleModal props.
 *
 * @typedef {Object} IncomeRuleModalProps
 * @property {boolean} [open] renders the dialog only while true
 * @property {object|null} [rule] recurring income rule to edit, null to create
 * @property {Array<object>} [accounts] accounts available for the rule
 * @property {Array<object>} [categories] income categories of the store
 */

/** @type {IncomeRuleModalProps} */
const props = defineProps({
  open: { type: Boolean, default: false },
  rule: { type: Object, default: null },
  accounts: { type: Array, default: () => [] },
  categories: { type: Array, default: () => [] },
});

/**
 * Emits close when the dialog is dismissed and saved after a committed
 * mutation.
 *
 * @type {(event: 'close', payload?: void) => void
 *   | (event: 'saved', payload: { created: boolean, rule: object }) => void}
 */
const emit = defineEmits(['close', 'saved']);

const FREQUENCY_ENTRIES = Object.freeze([
  { id: 'once', label: 'One time' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'biweekly', label: 'Every two weeks' },
  { id: 'monthly', label: 'Monthly' },
  { id: 'semimonthly', label: 'Twice a month' },
  { id: 'quarterly', label: 'Quarterly' },
  { id: 'yearly', label: 'Yearly' },
]);

const WEEKDAY_ENTRIES = Object.freeze(
  [
    'Sunday',
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday',
  ].map((label, index) => ({ id: String(index), label })),
);

const MONTHLY_FREQUENCIES = Object.freeze(['monthly', 'quarterly', 'yearly']);

const { formatDate } = useDate();
const { toast } = useToast();

const form = reactive({
  name: '',
  payee: '',
  amount: null,
  accountId: '',
  categoryId: '',
  frequency: 'monthly',
  startDate: today(),
  dayOfMonth: Number(today().slice(8, 10)),
  secondDayOfMonth: 1,
  autoPost: true,
});

const errors = ref({});
const formError = ref('');
const saving = ref(false);

const selectedAccount = computed(
  () => props.accounts.find((account) => account.id === form.accountId) ?? null,
);

const amountCurrency = computed(
  () => selectedAccount.value?.currency ?? props.rule?.currency ?? 'USD',
);

const accountEntries = computed(() =>
  props.accounts.map((account) => ({
    id: account.id,
    label: `${account.name} (${account.currency})`,
  })),
);

const categoryEntries = computed(() =>
  props.categories.map((category) => ({
    id: category.id,
    label: category.name,
  })),
);

const usesMonthDay = computed(() =>
  MONTHLY_FREQUENCIES.includes(form.frequency),
);

const usesWeekday = computed(
  () => form.frequency === 'weekly' || form.frequency === 'biweekly',
);

const weekday = computed(() => String(weekdayIndex(form.startDate)));

/**
 * @param {string} date calendar date in the YYYY-MM-DD form
 * @returns {number} weekday index, 0 for Sunday, 0 for an invalid date
 */
function weekdayIndex(date) {
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? 0 : parsed.getUTCDay();
}

/**
 * Moves the start date to the next date with the chosen weekday.
 *
 * @param {string} value weekday index as text
 * @returns {void}
 */
function setWeekday(value) {
  const target = Number(value);
  const current = weekdayIndex(form.startDate || today());
  form.startDate = addDays(
    form.startDate || today(),
    (target - current + 7) % 7,
  );
}

/**
 * @param {string} month YYYY-MM month
 * @param {number} day requested day
 * @returns {string} the day clamped to the month length
 */
function clampedDate(month, day) {
  const length = daysInMonth(month);
  return `${month}-${String(Math.min(day, length)).padStart(2, '0')}`;
}

/**
 * First candidate at or after the start date and strictly after `after`,
 * generated month by month so a monthly rule never drifts.
 *
 * @param {string} startDate first occurrence
 * @param {string} after exclusive lower bound
 * @param {Function} candidatesForMonth month to candidate dates
 * @param {number} [stepMonths] month step
 * @returns {string} next occurrence
 */
function firstMatching(startDate, after, candidatesForMonth, stepMonths = 1) {
  const startMonth = monthOf(startDate);
  const startYear = Number(startMonth.slice(0, 4));
  const startMonthNumber = Number(startMonth.slice(5, 7));
  const monthsApart =
    (Number(after.slice(0, 4)) - startYear) * 12 +
    (Number(after.slice(5, 7)) - startMonthNumber);
  let index =
    monthsApart > 0 ? Math.max(0, Math.floor(monthsApart / stepMonths) - 1) : 0;

  for (let guard = 0; guard < 600; guard += 1) {
    const month = monthOf(addMonths(`${startMonth}-01`, index * stepMonths));
    for (const candidate of candidatesForMonth(month)) {
      if (candidate >= startDate && candidate > after) {
        return candidate;
      }
    }
    index += 1;
  }
  return '';
}

/**
 * Mirrors the recurring engine's next occurrence for the preview, using the
 * renderer calendar helpers.
 *
 * @param {{ frequency: string, startDate: string, dayOfMonth: number, secondDayOfMonth: number|null }} rule schedule
 * @param {string} after exclusive lower bound
 * @returns {string} next occurrence, empty when none
 */
function computeNext(rule, after) {
  if (!rule.startDate) {
    return '';
  }
  if (rule.frequency === 'once') {
    return rule.startDate;
  }
  if (rule.frequency === 'weekly' || rule.frequency === 'biweekly') {
    const step = rule.frequency === 'weekly' ? 7 : 14;
    if (after < rule.startDate) {
      return rule.startDate;
    }
    const steps = Math.floor(diffDays(after, rule.startDate) / step) + 1;
    return addDays(rule.startDate, steps * step);
  }
  if (rule.frequency === 'semimonthly') {
    const days = [
      ...new Set([rule.dayOfMonth, rule.secondDayOfMonth].filter(Boolean)),
    ].sort((left, right) => left - right);
    return firstMatching(rule.startDate, after, (month) =>
      days.map((day) => clampedDate(month, day)),
    );
  }
  const stepMonths =
    { monthly: 1, quarterly: 3, yearly: 12 }[rule.frequency] ?? 1;
  return firstMatching(
    rule.startDate,
    after,
    (month) => [clampedDate(month, rule.dayOfMonth)],
    stepMonths,
  );
}

/**
 * Next three pay dates from today for the schedule currently in the form.
 */
const previewDates = computed(() => {
  if (!form.startDate) {
    return [];
  }
  const schedule = {
    frequency: form.frequency,
    startDate: form.startDate,
    dayOfMonth: form.dayOfMonth,
    secondDayOfMonth:
      form.frequency === 'semimonthly' ? form.secondDayOfMonth : null,
  };
  if (form.frequency === 'once') {
    return [form.startDate];
  }

  const dates = [];
  let after = today();
  for (let index = 0; index < 3; index += 1) {
    const next = computeNext(schedule, after);
    if (!next) {
      break;
    }
    dates.push(next);
    after = next;
  }
  return dates;
});

/**
 * @param {number} value positive day of month
 * @returns {string} the day with its English ordinal suffix
 */
function ordinal(value) {
  const day = Number(value);
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) {
    return `${day}th`;
  }
  if (day % 10 === 1) {
    return `${day}st`;
  }
  if (day % 10 === 2) {
    return `${day}nd`;
  }
  if (day % 10 === 3) {
    return `${day}rd`;
  }
  return `${day}th`;
}

/**
 * Plain-language summary of the payday schedule in the form.
 */
const previewSummary = computed(() => {
  const day = form.dayOfMonth;
  switch (form.frequency) {
    case 'once':
      return 'One time';
    case 'weekly':
      return 'Every week';
    case 'biweekly':
      return 'Every two weeks';
    case 'semimonthly':
      return `Twice a month on the ${ordinal(day)} and ${ordinal(form.secondDayOfMonth)}`;
    case 'quarterly':
      return `Every 3 months on the ${ordinal(day)}`;
    case 'yearly':
      return `Once a year on the ${ordinal(day)}`;
    case 'monthly':
    default:
      return `Every month on the ${ordinal(day)}`;
  }
});

/**
 * Resets the form from the edited rule, or with the create defaults.
 *
 * @returns {void}
 */
function reset() {
  const rule = props.rule;
  const startDate = rule?.startDate ?? today();
  form.name = rule?.name ?? '';
  form.payee = rule?.payee ?? '';
  form.amount = rule?.amount ?? null;
  form.accountId = rule?.accountId ?? props.accounts[0]?.id ?? '';
  form.categoryId = rule?.categoryId ?? props.categories[0]?.id ?? '';
  form.frequency = rule?.frequency ?? 'monthly';
  form.startDate = startDate;
  form.dayOfMonth = rule?.dayOfMonth ?? Number(startDate.slice(8, 10));
  form.secondDayOfMonth = rule?.secondDayOfMonth ?? 1;
  form.autoPost = rule?.autoPost ?? true;
  errors.value = {};
  formError.value = '';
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

/**
 * Keeps the monthly day in sync when the frequency needs one.
 *
 * @param {string} value selected frequency
 * @returns {void}
 */
function setFrequency(value) {
  form.frequency = value;
  if (MONTHLY_FREQUENCIES.includes(value) && !form.dayOfMonth) {
    form.dayOfMonth = Number((form.startDate || today()).slice(8, 10));
  }
}

/**
 * Validates the form and sends the create or update request. Validation
 * details of the response are shown under the field they name.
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
  if (!form.accountId) {
    errors.value.accountId = 'Choose an account.';
  }
  if (!form.categoryId) {
    errors.value.categoryId = 'Choose an income category.';
  }
  if (!form.startDate) {
    errors.value.startDate = 'Choose a start date.';
  }
  if (form.frequency === 'semimonthly' && !form.secondDayOfMonth) {
    errors.value.secondDayOfMonth = 'Choose the second payday.';
  }
  if (Object.keys(errors.value).length > 0) {
    return;
  }

  const payload = {
    name,
    payee: form.payee.trim() || name,
    amount: form.amount,
    accountId: form.accountId,
    categoryId: form.categoryId,
    frequency: form.frequency,
    startDate: form.startDate,
    dayOfMonth: form.dayOfMonth,
    secondDayOfMonth:
      form.frequency === 'semimonthly' ? form.secondDayOfMonth : null,
    autoPost: form.autoPost,
  };

  saving.value = true;
  try {
    const saved = props.rule
      ? await api.recurring.update(props.rule.id, payload)
      : await api.recurring.create({ ...payload, type: 'income' });
    emit('saved', { created: !props.rule, rule: saved });
  } catch (error) {
    const details = Array.isArray(error.details) ? error.details : [];
    for (const detail of details) {
      const field = String(detail.field ?? '');
      if (field && field !== 'id' && field !== 'allocations') {
        errors.value[field] ??= detail.message;
      } else {
        formError.value ||= detail.message;
      }
    }
    if (details.length === 0) {
      formError.value = error.message;
      toast.error(error.message);
    }
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <Modal
    :open="open"
    :title="rule ? 'Edit income rule' : 'New income rule'"
    size="lg"
    @close="emit('close')"
  >
    <form
      class="income-form"
      data-form="income-rule"
      :data-loading="saving ? 'true' : undefined"
      @submit.prevent="submit"
    >
      <div class="form-grid">
        <TextInput
          v-model="form.name"
          label="Name"
          placeholder="Salary"
          :error="errors.name ?? ''"
          required
        />

        <TextInput
          v-model="form.payee"
          label="Employer or payer"
          placeholder="Acme Corp"
          :error="errors.payee ?? ''"
          hint="Stored as the rule payee; the name is used when empty."
        />

        <div class="field-block">
          <AmountInput
            v-model="form.amount"
            :currency="amountCurrency"
            label="Amount"
          />
          <p v-if="errors.amount" class="field-error" role="alert">
            {{ errors.amount }}
          </p>
        </div>

        <div class="field-block">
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

        <div class="field-block">
          <SearchableSelect
            v-model="form.categoryId"
            :entries="categoryEntries"
            label="Category"
            placeholder="Search or choose an income category"
          />
          <p v-if="errors.categoryId" class="field-error" role="alert">
            {{ errors.categoryId }}
          </p>
        </div>

        <div class="field-block">
          <SelectInput
            :model-value="form.frequency"
            :entries="FREQUENCY_ENTRIES"
            label="Frequency"
            @update:model-value="setFrequency"
          />
          <p v-if="errors.frequency" class="field-error" role="alert">
            {{ errors.frequency }}
          </p>
        </div>

        <div class="field-block">
          <DateInput v-model="form.startDate" label="Start date" />
          <p v-if="errors.startDate" class="field-error" role="alert">
            {{ errors.startDate }}
          </p>
        </div>

        <div
          v-if="usesMonthDay || form.frequency === 'semimonthly'"
          class="field-block"
        >
          <TextInput
            :model-value="String(form.dayOfMonth)"
            type="number"
            label="Day of month"
            :error="errors.dayOfMonth ?? ''"
            @update:model-value="form.dayOfMonth = Number($event)"
          />
        </div>

        <div v-if="form.frequency === 'semimonthly'" class="field-block">
          <TextInput
            :model-value="String(form.secondDayOfMonth)"
            type="number"
            label="Second day of month"
            :error="errors.secondDayOfMonth ?? ''"
            @update:model-value="form.secondDayOfMonth = Number($event)"
          />
        </div>

        <div v-if="usesWeekday" class="field-block">
          <SelectInput
            :model-value="weekday"
            :entries="WEEKDAY_ENTRIES"
            label="Weekday"
            @update:model-value="setWeekday"
          />
        </div>

        <div class="field-block toggle-block">
          <Toggle v-model="form.autoPost" label="Auto-post paychecks" />
          <p class="field-hint">When on, due paychecks post automatically.</p>
        </div>
      </div>

      <section class="schedule-preview" data-schedule-preview>
        <h3 class="preview-title">Next pay dates</h3>
        <p class="preview-summary">{{ previewSummary }}</p>
        <ol v-if="previewDates.length" class="preview-list">
          <li v-for="date in previewDates" :key="date" class="numeric">
            {{ formatDate(date) }}
          </li>
        </ol>
        <p v-else class="muted">
          Enter a start date to preview the next paydays.
        </p>
      </section>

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
.income-form {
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

.toggle-block {
  justify-content: center;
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

.schedule-preview {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  background: var(--surface-2);
  border-radius: var(--radius-s);
}

.preview-title {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.preview-summary {
  font-weight: 600;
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
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-s);
}
</style>
