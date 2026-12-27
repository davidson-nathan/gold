<script setup>
import { computed, reactive, ref, watch } from 'vue';
import api from '../../api/index.js';
import AmountInput from '../ui/AmountInput.vue';
import Button from '../ui/Button.vue';
import DateInput from '../ui/DateInput.vue';
import Icon from '../ui/Icon.vue';
import Modal from '../ui/Modal.vue';
import SelectInput from '../ui/SelectInput.vue';
import TextInput from '../ui/TextInput.vue';

/**
 * GoalFormModal props.
 *
 * @typedef {Object} GoalFormModalProps
 * @property {boolean} [open] renders the dialog only while true
 * @property {object|null} [goal] goal to edit, null to create
 * @property {string} [baseCurrency] base currency used as the create default
 * @property {Array<object>} [accounts] accounts available for a link
 */

/** @type {GoalFormModalProps} */
const props = defineProps({
  open: { type: Boolean, default: false },
  createReserve: { type: Boolean, default: false },
  goal: { type: Object, default: null },
  baseCurrency: { type: String, default: 'USD' },
  accounts: { type: Array, default: () => [] },
});

/**
 * Emits close when the dialog is dismissed and saved after a committed
 * mutation.
 *
 * @type {(event: 'close', payload?: void) => void
 *   | (event: 'saved', payload: { created: boolean, goal: object }) => void}
 */
const emit = defineEmits(['close', 'saved']);

const CURRENCY_ENTRIES = Object.freeze([
  { id: 'USD', label: 'USD ($)' },
  { id: 'BRL', label: 'BRL (R$)' },
]);

const GOAL_ICONS = Object.freeze([
  'target',
  'piggy-bank',
  'gift',
  'graduation-cap',
  'plane',
  'house',
  'heart-pulse',
  'shield-check',
  'hand-coins',
  'sparkles',
  'font-awesome:solid:seedling',
  'font-awesome:solid:baby',
  'font-awesome:solid:car',
  'font-awesome:solid:shield-halved',
]);

const DEFAULT_COLOR = '#c9951b';
const DEFAULT_ICON = 'target';

const form = reactive({
  reserveEnabled: false,
  reserveAnchor: '',
  reserveInterval: '12',
  recurringRuleId: '',
  name: '',
  targetAmount: null,
  currency: props.baseCurrency,
  targetDate: '',
  linkedAccountId: '',
  roundUpStep: null,
  roundUpAccountId: '',
  challengeKind: '',
  challengeStartDate: '',
  challengeAmount: null,
  color: DEFAULT_COLOR,
  icon: DEFAULT_ICON,
});

const recurringBills = ref([]);
watch(
  () => props.open && form.reserveEnabled,
  async (enabled) => {
    if (!enabled) return;
    try {
      recurringBills.value = (
        await api.recurring.list({ limit: 200 })
      ).items.filter((r) => ['bill', 'subscription'].includes(r.type));
    } catch {
      recurringBills.value = [];
    }
  },
);
const template = ref('');
const errors = ref({});
const formError = ref('');
const saving = ref(false);

const accountEntries = computed(() =>
  props.accounts
    .filter((account) => account.currency === form.currency)
    .map((account) => ({ id: account.id, label: account.name })),
);

const accountPlaceholder = computed(() =>
  accountEntries.value.length > 0
    ? 'None'
    : `No ${form.currency} accounts available`,
);

/**
 * @param {string} id icon name or full id
 * @returns {string} readable label of the icon
 */
function iconLabel(id) {
  const name = id.includes(':') ? id.split(':').at(-1) : id;
  const words = name.replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Fills the form from the edited goal, or with the create defaults.
 *
 * @returns {void}
 */
function reset() {
  const goal = props.goal;
  form.reserveEnabled = Boolean(goal?.reserve || props.createReserve);
  form.reserveAnchor =
    goal?.reserveSummary?.nextDueDate ?? goal?.targetDate ?? '';
  form.reserveInterval = String(goal?.reserve?.intervalMonths ?? 12);
  form.recurringRuleId = goal?.reserve?.recurringRuleId ?? '';
  form.name = goal?.name ?? '';
  form.targetAmount = goal?.targetAmount ?? null;
  form.currency = goal?.currency ?? props.baseCurrency;
  form.targetDate = goal?.targetDate ?? '';
  form.linkedAccountId = goal?.linkedAccountId ?? '';
  form.roundUpStep = goal?.roundUpStep ?? null;
  form.roundUpAccountId = goal?.roundUpAccountId ?? '';
  form.challengeKind = goal?.challenge?.kind ?? '';
  form.challengeStartDate = goal?.challenge?.startDate ?? '';
  form.challengeAmount = goal?.challenge?.amount ?? null;
  form.color = goal?.color ?? DEFAULT_COLOR;
  form.icon = goal?.icon ?? DEFAULT_ICON;
  template.value = '';
  errors.value = {};
  formError.value = '';
}

function applyTemplate(value) {
  template.value = value;
  if (value === 'emergency') {
    form.name = 'Emergency fund';
    form.icon = 'shield-check';
  } else if (value === 'purchase') {
    form.name = 'Planned purchase';
    form.icon = 'gift';
  } else {
    form.name = '';
    form.icon = DEFAULT_ICON;
  }
}

watch(
  [() => props.open, () => props.goal],
  ([open]) => {
    if (open) {
      reset();
    }
  },
  { immediate: true },
);

/**
 * Switches the goal currency and drops a linked account that no longer
 * matches it.
 *
 * @param {string} value new currency
 * @returns {void}
 */
function setCurrency(value) {
  form.currency = value;
  if (form.linkedAccountId) {
    const account = props.accounts.find(
      (item) => item.id === form.linkedAccountId,
    );
    if (!account || account.currency !== value) {
      form.linkedAccountId = '';
    }
  }
  if (form.roundUpAccountId) {
    const account = props.accounts.find(
      (item) => item.id === form.roundUpAccountId,
    );
    if (!account || account.currency !== value) {
      form.roundUpAccountId = '';
    }
  }
  errors.value.currency = '';
  errors.value.linkedAccountId = '';
  errors.value.roundUpAccountId = '';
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
  if (
    form.targetAmount === null ||
    form.targetAmount === undefined ||
    form.targetAmount < 1
  ) {
    errors.value.targetAmount = 'Enter a target greater than zero.';
  }
  if (form.roundUpStep !== null && form.roundUpStep !== undefined) {
    if (form.roundUpStep < 1) {
      errors.value.roundUpStep = 'Enter a round-up step greater than zero.';
    }
    if (!form.roundUpAccountId) {
      errors.value.roundUpAccountId = 'Choose an account for round-ups.';
    }
  }
  if (form.challengeKind && !form.challengeStartDate) {
    errors.value.challengeStartDate = 'Choose a challenge start date.';
  }
  if (
    form.challengeKind === 'fixed-weekly' &&
    (form.challengeAmount === null ||
      form.challengeAmount === undefined ||
      form.challengeAmount < 1)
  ) {
    errors.value.challengeAmount = 'Enter a weekly amount greater than zero.';
  }
  if (Object.keys(errors.value).length > 0) {
    return;
  }

  if (form.reserveEnabled && !form.reserveAnchor)
    errors.value.reserveAnchor = 'Choose a due date.';
  if (
    form.reserveEnabled &&
    (!Number.isInteger(Number(form.reserveInterval)) ||
      Number(form.reserveInterval) < 1 ||
      Number(form.reserveInterval) > 120)
  )
    errors.value.reserveInterval = 'Enter 1 to 120 months.';
  if (Object.keys(errors.value).length) return;
  const old = props.goal?.reserve;
  const reserveChanged =
    !old ||
    form.reserveAnchor !== props.goal?.reserveSummary?.nextDueDate ||
    Number(form.reserveInterval) !== old.intervalMonths ||
    form.recurringRuleId !== (old.recurringRuleId ?? '');
  const body = {
    ...(form.reserveEnabled && reserveChanged
      ? {
          reserve: {
            anchor: form.reserveAnchor,
            intervalMonths: Number(form.reserveInterval),
            recurringRuleId: form.recurringRuleId || null,
          },
        }
      : {}),
    name,
    targetAmount: form.targetAmount,
    currency: form.currency,
    targetDate: form.targetDate || null,
    linkedAccountId: form.linkedAccountId || null,
    roundUpStep: form.roundUpStep ?? null,
    roundUpAccountId: form.roundUpAccountId || null,
    challenge: form.challengeKind
      ? {
          kind: form.challengeKind,
          startDate: form.challengeStartDate,
          amount:
            form.challengeKind === 'fixed-weekly' ? form.challengeAmount : null,
        }
      : null,
    color: form.color,
    icon: form.icon,
  };

  saving.value = true;
  try {
    const saved = props.goal
      ? await api.goals.update(props.goal.id, body)
      : await api.goals.create(body);
    emit('saved', { created: !props.goal, goal: saved });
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
    :title="goal ? 'Edit goal' : createReserve ? 'Create reserve' : 'New goal'"
    size="lg"
    @close="emit('close')"
  >
    <form class="goal-form" data-form="goal" @submit.prevent="submit">
      <SelectInput
        v-if="!goal"
        :model-value="template"
        :entries="[
          { id: 'emergency', label: 'Emergency fund' },
          { id: 'purchase', label: 'Planned purchase' },
          { id: 'custom', label: 'Custom goal' },
        ]"
        label="Template"
        placeholder="Choose a template"
        @update:model-value="applyTemplate"
      />
      <div class="form-grid">
        <div class="field-block">
          <TextInput
            v-model="form.name"
            label="Name"
            placeholder="Emergency fund"
            :error="errors.name ?? ''"
            required
          />
        </div>

        <div class="field-block">
          <AmountInput
            v-model="form.targetAmount"
            :currency="form.currency"
            label="Target amount"
          />
          <p v-if="errors.targetAmount" class="field-error" role="alert">
            {{ errors.targetAmount }}
          </p>
        </div>

        <div class="field-block">
          <SelectInput
            :model-value="form.currency"
            :entries="CURRENCY_ENTRIES"
            label="Currency"
            @update:model-value="setCurrency"
          />
          <p v-if="errors.currency" class="field-error" role="alert">
            {{ errors.currency }}
          </p>
        </div>

        <div class="field-block">
          <DateInput v-model="form.targetDate" label="Target date" />
          <p v-if="errors.targetDate" class="field-error" role="alert">
            {{ errors.targetDate }}
          </p>
        </div>

        <div class="field-block">
          <SelectInput
            v-model="form.linkedAccountId"
            :entries="accountEntries"
            label="Linked account"
            :placeholder="accountPlaceholder"
          />
          <p class="field-hint">
            Contributions can transfer into the linked account.
          </p>
          <p v-if="errors.linkedAccountId" class="field-error" role="alert">
            {{ errors.linkedAccountId }}
          </p>
        </div>

        <div class="field-block">
          <label class="field-label" for="goal-color">Color</label>
          <div class="color-row">
            <input
              id="goal-color"
              v-model="form.color"
              class="color-input"
              type="color"
            />
            <span class="color-value numeric">{{ form.color }}</span>
          </div>
          <p v-if="errors.color" class="field-error" role="alert">
            {{ errors.color }}
          </p>
        </div>
      </div>

      <fieldset class="field-block">
        <legend class="field-label">Reserve schedule</legend>
        <label
          ><input
            v-model="form.reserveEnabled"
            type="checkbox"
            :disabled="!!goal?.reserve"
          />
          Recurring expense reserve</label
        >
        <div v-if="form.reserveEnabled" class="form-grid">
          <DateInput
            v-model="form.reserveAnchor"
            :label="goal?.reserve ? 'Next cycle due date' : 'First due date'"
            :error="errors.reserveAnchor ?? ''"
          />
          <label
            >Repeat every
            <input
              v-model="form.reserveInterval"
              type="number"
              min="1"
              max="120"
            />
            months</label
          >
          <SelectInput
            v-model="form.recurringRuleId"
            label="Matching recurring bill"
            placeholder="None"
            :entries="
              recurringBills
                .filter((r) => r.currency === form.currency)
                .map((r) => ({ id: r.id, label: r.name }))
            "
          />
          <p class="field-hint">
            The target amount applies to future cycles. Existing cycles retain
            their targets.
          </p>
        </div>
      </fieldset>

      <fieldset class="field-block">
        <legend class="field-label">Round-ups</legend>
        <div class="form-grid">
          <div class="field-block">
            <AmountInput
              v-model="form.roundUpStep"
              :currency="form.currency"
              label="Round-up step"
            />
            <p v-if="errors.roundUpStep" class="field-error" role="alert">
              {{ errors.roundUpStep }}
            </p>
          </div>
          <div class="field-block">
            <SelectInput
              v-model="form.roundUpAccountId"
              :entries="accountEntries"
              label="Round-up account"
              :placeholder="accountPlaceholder"
            />
            <p v-if="errors.roundUpAccountId" class="field-error" role="alert">
              {{ errors.roundUpAccountId }}
            </p>
          </div>
        </div>
      </fieldset>

      <fieldset class="field-block">
        <legend class="field-label">Challenge</legend>
        <div class="form-grid">
          <div class="field-block">
            <SelectInput
              v-model="form.challengeKind"
              :entries="[
                { id: 'weekly-52', label: '52-week challenge' },
                { id: 'envelope-100', label: '100-envelope challenge' },
                { id: 'fixed-weekly', label: 'Fixed weekly amount' },
              ]"
              label="Challenge type"
              placeholder="No challenge"
            />
          </div>
          <div v-if="form.challengeKind" class="field-block">
            <DateInput
              v-model="form.challengeStartDate"
              label="Challenge start date"
            />
            <p
              v-if="errors.challengeStartDate"
              class="field-error"
              role="alert"
            >
              {{ errors.challengeStartDate }}
            </p>
          </div>
          <div v-if="form.challengeKind === 'fixed-weekly'" class="field-block">
            <AmountInput
              v-model="form.challengeAmount"
              :currency="form.currency"
              label="Weekly challenge amount"
            />
            <p v-if="errors.challengeAmount" class="field-error" role="alert">
              {{ errors.challengeAmount }}
            </p>
          </div>
        </div>
      </fieldset>

      <fieldset class="field-block">
        <legend class="field-label">Icon</legend>
        <div class="icon-picker" role="radiogroup" aria-label="Goal icon">
          <button
            v-for="entry in GOAL_ICONS"
            :key="entry"
            type="button"
            class="icon-option"
            :class="{ 'is-selected': form.icon === entry }"
            role="radio"
            :aria-checked="form.icon === entry"
            :aria-label="iconLabel(entry)"
            @click="form.icon = entry"
          >
            <Icon :name="entry" :size="20" />
          </button>
        </div>
        <p v-if="errors.icon" class="field-error" role="alert">
          {{ errors.icon }}
        </p>
      </fieldset>

      <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
    </form>

    <template #footer>
      <Button variant="ghost" @click="emit('close')">Cancel</Button>
      <Button variant="primary" :disabled="saving" @click="submit">
        {{ saving ? 'Saving...' : goal ? 'Save goal' : 'Create goal' }}
      </Button>
    </template>
  </Modal>
</template>

<style scoped>
.goal-form {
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

.icon-picker {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.icon-option {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  color: var(--text-muted);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-s);
  transition:
    color var(--transition-fast),
    border-color var(--transition-fast),
    background-color var(--transition-fast);
}

.icon-option:hover {
  color: var(--text);
  background: var(--surface-2);
}

.icon-option.is-selected {
  color: var(--accent);
  background: var(--accent-soft);
  border-color: var(--accent);
}

.icon-option:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
</style>
