<script setup>
import { computed, reactive, ref, watch } from 'vue';
import api from '../../api/index.js';
import { useDate } from '../../composables/useDate.js';
import { useToast } from '../../composables/useToast.js';
import AmountInput from '../ui/AmountInput.vue';
import Button from '../ui/Button.vue';
import DateInput from '../ui/DateInput.vue';
import Drawer from '../ui/Drawer.vue';
import SelectInput from '../ui/SelectInput.vue';
import SegmentedControl from '../ui/SegmentedControl.vue';
import TextInput from '../ui/TextInput.vue';

/**
 * ActivityDrawer props.
 *
 * @typedef {Object} ActivityDrawerProps
 * @property {boolean} [open] renders the panel only while true
 * @property {Array<object>} [holdings] holdings available for a trade
 * @property {Array<object>} [accounts] investment accounts of the dataset
 * @property {'existing'|'new'} [defaultMode] form mode used when it opens
 */

/** @type {ActivityDrawerProps} */
const props = defineProps({
  open: { type: Boolean, default: false },
  holdings: { type: Array, default: () => [] },
  accounts: { type: Array, default: () => [] },
  defaultMode: {
    type: String,
    default: 'existing',
    validator: (value) => ['existing', 'new'].includes(value),
  },
});

/**
 * Emits close when the panel is dismissed and saved after a committed
 * holding or activity mutation.
 *
 * @type {(event: 'close', payload?: void) => void
 *   | (event: 'saved', payload: object) => void}
 */
const emit = defineEmits(['close', 'saved']);

const ASSET_CLASS_ENTRIES = Object.freeze([
  { id: 'stock', label: 'Stock' },
  { id: 'etf', label: 'ETF' },
  { id: 'fund', label: 'Fund' },
  { id: 'bond', label: 'Bond' },
  { id: 'crypto', label: 'Crypto' },
  { id: 'cash', label: 'Cash' },
  { id: 'other', label: 'Other' },
]);

const MODE_OPTIONS = Object.freeze([
  { value: 'existing', label: 'Existing holding' },
  { value: 'new', label: 'New holding' },
]);

const QUANTITY_PATTERN = /^\d+(?:\.\d{1,8})?$/;

const { today } = useDate();
const { toast } = useToast();

const form = reactive({
  mode: 'existing',
  side: 'buy',
  holdingId: '',
  accountId: '',
  symbol: '',
  name: '',
  assetClass: 'stock',
  quantity: '',
  price: null,
  fee: null,
  date: today(),
  note: '',
});

const errors = ref({});
const formError = ref('');
const tradeError = ref(null);
const saving = ref(false);

const holdingEntries = computed(() =>
  props.holdings.map((holding) => ({
    id: holding.id,
    label: `${holding.symbol} - ${holding.name} (${holding.currency})`,
  })),
);

const accountEntries = computed(() =>
  props.accounts.map((account) => ({
    id: account.id,
    label: `${account.name} (${account.currency})`,
  })),
);

const selectedHolding = computed(
  () => props.holdings.find((holding) => holding.id === form.holdingId) ?? null,
);

const selectedAccount = computed(() => {
  if (form.mode === 'existing') {
    return (
      props.accounts.find(
        (account) => account.id === selectedHolding.value?.accountId,
      ) ?? null
    );
  }
  return (
    props.accounts.find((account) => account.id === form.accountId) ?? null
  );
});

const currency = computed(() => {
  if (form.mode === 'existing') {
    return selectedHolding.value?.currency ?? 'USD';
  }
  return selectedAccount.value?.currency ?? 'USD';
});

const sideOptions = computed(() => [
  { value: 'buy', label: 'Buy' },
  { value: 'sell', label: 'Sell', disabled: form.mode === 'new' },
]);

const transferAccountId = computed(() => selectedAccount.value?.id ?? '');

const submitLabel = computed(() => {
  if (form.mode === 'new') {
    return saving.value ? 'Adding...' : 'Add holding';
  }
  if (form.side === 'sell') {
    return saving.value ? 'Recording...' : 'Record sell';
  }
  return saving.value ? 'Recording...' : 'Record buy';
});

watch(
  [() => props.open, () => props.defaultMode],
  ([open]) => {
    if (!open) {
      return;
    }
    form.mode = props.holdings.length === 0 ? 'new' : props.defaultMode;
    form.side = 'buy';
    form.holdingId = props.holdings[0]?.id ?? '';
    form.accountId = props.accounts[0]?.id ?? '';
    form.symbol = '';
    form.name = '';
    form.assetClass = 'stock';
    form.quantity = '';
    form.price = null;
    form.fee = null;
    form.date = today();
    form.note = '';
    errors.value = {};
    formError.value = '';
    tradeError.value = null;
    saving.value = false;
  },
  { immediate: true },
);

watch(
  () => props.holdings,
  (holdings) => {
    if (props.open && !form.holdingId && holdings.length > 0) {
      form.holdingId = holdings[0].id;
    }
  },
);

watch(
  () => props.accounts,
  (accounts) => {
    if (props.open && !form.accountId && accounts.length > 0) {
      form.accountId = accounts[0].id;
    }
  },
);

watch(
  () => form.mode,
  (mode) => {
    if (mode === 'new') {
      form.side = 'buy';
    }
    errors.value = {};
    tradeError.value = null;
    formError.value = '';
  },
);

watch(
  () => form.side,
  () => {
    tradeError.value = null;
  },
);

/**
 * Validates the form and sends the activity, or the opening holding, to the
 * API.
 *
 * @returns {Promise<void>}
 */
async function submit() {
  if (saving.value) {
    return;
  }
  errors.value = {};
  formError.value = '';
  tradeError.value = null;

  const quantity = form.quantity.trim();
  if (!QUANTITY_PATTERN.test(quantity) || Number(quantity) <= 0) {
    errors.value.quantity = 'Enter a positive quantity with up to 8 decimals.';
  }
  if (form.price === null || form.price === undefined || form.price < 1) {
    errors.value.price = 'Enter a price greater than zero.';
  }
  if (!form.date) {
    errors.value.date = 'Choose a date.';
  }
  if (form.mode === 'existing' && !form.holdingId) {
    errors.value.holdingId = 'Choose a holding.';
  }
  if (form.mode === 'new') {
    if (!form.symbol.trim()) {
      errors.value.symbol = 'Enter a symbol.';
    }
    if (!form.name.trim()) {
      errors.value.name = 'Enter a name.';
    }
    if (!form.accountId) {
      errors.value.accountId =
        'Choose a brokerage account, or add an investment account first.';
    }
  }
  if (Object.keys(errors.value).length > 0) {
    return;
  }

  const fee = form.fee ?? 0;
  const note = form.note.trim() === '' ? null : form.note.trim();
  saving.value = true;
  try {
    let saved;
    if (form.mode === 'existing') {
      saved = await api.investments.addActivity(form.holdingId, {
        type: form.side,
        quantity,
        price: form.price,
        fee,
        date: form.date,
        note,
      });
      toast.success(
        form.side === 'sell' ? 'Sale recorded.' : 'Purchase recorded.',
      );
    } else {
      const units = Number(quantity);
      const totalCost = Math.round(units * form.price) + fee;
      const avgCost = Math.max(1, Math.round(totalCost / units));
      saved = await api.investments.createHolding({
        accountId: form.accountId,
        symbol: form.symbol.trim().toUpperCase(),
        name: form.name.trim(),
        assetClass: form.assetClass,
        quantity,
        avgCost,
        since: form.date,
        note,
      });
      toast.success('Holding added.');
    }
    emit('saved', saved);
  } catch (error) {
    const details = Array.isArray(error.details) ? error.details : [];
    for (const detail of details) {
      const message = String(detail.message ?? '');
      const code = message.startsWith('INSUFFICIENT_CASH')
        ? 'INSUFFICIENT_CASH'
        : message.startsWith('INSUFFICIENT_QUANTITY')
          ? 'INSUFFICIENT_QUANTITY'
          : '';
      if (code) {
        tradeError.value = {
          code,
          message:
            code === 'INSUFFICIENT_CASH'
              ? 'Not enough cash in the brokerage account for this purchase.'
              : 'Not enough units in this holding for this sale.',
        };
        continue;
      }
      const field = String(detail.field ?? '');
      if (field) {
        errors.value[field] ??= message;
      } else {
        formError.value ||= message;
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
</script>

<template>
  <Drawer :open="open" title="Record activity" @close="emit('close')">
    <form
      class="activity-form"
      data-activity-form
      :data-loading="saving ? 'true' : undefined"
      @submit.prevent="submit"
    >
      <SegmentedControl
        v-model="form.mode"
        :options="MODE_OPTIONS"
        label="Holding source"
      />

      <SegmentedControl
        v-model="form.side"
        :options="sideOptions"
        label="Trade side"
      />

      <template v-if="form.mode === 'existing'">
        <div class="field-block">
          <SelectInput
            v-model="form.holdingId"
            :entries="holdingEntries"
            label="Holding"
            placeholder="Choose a holding"
          />
          <p v-if="errors.holdingId" class="field-error" role="alert">
            {{ errors.holdingId }}
          </p>
        </div>
      </template>

      <template v-else>
        <div class="field-block">
          <TextInput v-model="form.symbol" label="Symbol" placeholder="AAPL" />
          <p v-if="errors.symbol" class="field-error" role="alert">
            {{ errors.symbol }}
          </p>
        </div>

        <div class="field-block">
          <TextInput
            v-model="form.name"
            label="Name"
            placeholder="Apple Inc."
          />
          <p v-if="errors.name" class="field-error" role="alert">
            {{ errors.name }}
          </p>
        </div>

        <div class="field-block">
          <SelectInput
            v-model="form.assetClass"
            :entries="ASSET_CLASS_ENTRIES"
            label="Asset class"
          />
        </div>

        <div class="field-block">
          <SelectInput
            v-model="form.accountId"
            :entries="accountEntries"
            label="Brokerage account"
            placeholder="Choose an account"
          />
          <p v-if="errors.accountId" class="field-error" role="alert">
            {{ errors.accountId }}
          </p>
        </div>
      </template>

      <div class="field-block">
        <TextInput
          v-model="form.quantity"
          label="Quantity"
          hint="Up to 8 decimals, for example 10 or 0.5"
        />
        <p v-if="errors.quantity" class="field-error" role="alert">
          {{ errors.quantity }}
        </p>
      </div>

      <AmountInput
        v-model="form.price"
        :currency="currency"
        label="Price per unit"
      />
      <p v-if="errors.price" class="field-error" role="alert">
        {{ errors.price }}
      </p>

      <AmountInput v-model="form.fee" :currency="currency" label="Fee" />

      <div class="field-block">
        <DateInput v-model="form.date" label="Date" />
        <p v-if="errors.date" class="field-error" role="alert">
          {{ errors.date }}
        </p>
      </div>

      <TextInput v-model="form.note" label="Note" placeholder="Optional note" />

      <div
        v-if="tradeError"
        class="trade-error"
        role="alert"
        :data-inline-error="tradeError.code"
      >
        <p>{{ tradeError.message }}</p>
        <RouterLink
          v-if="transferAccountId"
          class="trade-link"
          data-record-transfer
          :to="{
            path: '/transactions/new',
            query: { kind: 'transfer', toAccountId: transferAccountId },
          }"
        >
          Record transfer
        </RouterLink>
      </div>

      <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>

      <Button
        type="submit"
        variant="primary"
        :disabled="saving"
        class="activity-submit"
      >
        {{ submitLabel }}
      </Button>
    </form>
  </Drawer>
</template>

<style scoped>
.activity-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.field-block {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.field-error,
.form-error {
  color: var(--danger);
  font-size: 12px;
}

.trade-error {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3);
  color: var(--danger);
  font-size: 12px;
  background: color-mix(in srgb, var(--danger) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--danger) 35%, transparent);
  border-radius: var(--radius-s);
}

.trade-link {
  align-self: flex-start;
  font-weight: 600;
}

.activity-submit {
  align-self: flex-start;
  margin-top: var(--space-2);
}
</style>
