<script setup>
import { computed, reactive, ref, watch } from 'vue';
import api from '../../api/index.js';
import { ApiError } from '../../api/client.js';
import { today } from '../../lib/date.js';
import { useAppStore } from '../../stores/app.js';
import { useMoney } from '../../composables/useMoney.js';
import AmountInput from '../ui/AmountInput.vue';
import Button from '../ui/Button.vue';
import DateInput from '../ui/DateInput.vue';
import Drawer from '../ui/Drawer.vue';
import SearchableSelect from '../ui/SearchableSelect.vue';
import SegmentedControl from '../ui/SegmentedControl.vue';
import SelectInput from '../ui/SelectInput.vue';
import TextInput from '../ui/TextInput.vue';
import Toggle from '../ui/Toggle.vue';

/**
 * TransactionDrawer props.
 *
 * @typedef {Object} TransactionDrawerProps
 * @property {boolean} [open] renders the drawer only while true
 * @property {object|null} [transaction] transaction to edit; null creates one
 * @property {object} [prefill] query values applied to a new transaction
 *   (`kind`, `accountId`, `toAccountId`, `categoryId`, `amount`, `toAmount`,
 *   `payee`, `note`, `status`, `tags`)
 * @property {Record<string, Array<object>>} [accountsByType] accounts grouped
 *   by type, as exposed by the reference store
 * @property {Array<object>} [categories] all categories
 */

/** @type {TransactionDrawerProps} */
const props = defineProps({
  open: { type: Boolean, default: false },
  transaction: { type: Object, default: null },
  prefill: { type: Object, default: () => ({}) },
  accountsByType: { type: Object, default: () => ({}) },
  categories: { type: Array, default: () => [] },
});

/**
 * Emits close when the drawer is dismissed and saved after a successful API
 * write.
 *
 * @type {(event: 'close', payload: void) => void | (event: 'saved', payload: { transaction: object, created: boolean }) => void}
 */
const emit = defineEmits(['close', 'saved']);

const KINDS = Object.freeze([
  { value: 'expense', label: 'Expense', icon: 'arrow-up' },
  { value: 'income', label: 'Income', icon: 'arrow-down' },
  { value: 'transfer', label: 'Transfer', icon: 'transfer' },
]);

const STATUS_ENTRIES = Object.freeze([
  { id: 'cleared', label: 'Cleared' },
  { id: 'pending', label: 'Pending' },
]);

const PAYMENT_METHOD_ENTRIES = Object.freeze([
  { id: 'debit', label: 'Debit card' },
  { id: 'direct_debit', label: 'Direct debit' },
  { id: 'cash', label: 'Cash' },
  { id: 'credit', label: 'Credit' },
  { id: 'other', label: 'Other' },
]);

const app = useAppStore();
const { money } = useMoney();
const form = reactive({
  kind: 'expense',
  date: today(),
  accountId: '',
  toAccountId: '',
  categoryId: '',
  amount: null,
  toAmount: null,
  payee: '',
  note: '',
  tags: '',
  status: 'cleared',
  paymentMethod: '',
  useFxOverride: false,
  fxTo: '',
  fxFrom: '',
  fxRate: '',
});

const errors = ref({});
const split = ref(false);
const parts = ref([]);
const remaining = computed(
  () =>
    (form.amount ?? 0) -
    parts.value.reduce((sum, part) => sum + (part.amount ?? 0), 0),
);
function toggleSplit() {
  if (split.value) {
    parts.value = [
      { categoryId: form.categoryId, amount: form.amount ?? null },
      { categoryId: '', amount: null },
    ];
  } else {
    form.categoryId = parts.value[0]?.categoryId ?? '';
    parts.value = [];
  }
}
const saving = ref(false);
const payees = ref([]);
const categoryTouched = ref(false);
const suggestedCategory = ref('');
const latestSuggestion = ref(null);
const pinning = ref(false);
let suggestionTimer = null;
let suggestionRequest = 0;
let previousCrossCurrency = null;

const accountList = computed(() =>
  Object.values(props.accountsByType ?? {})
    .flat()
    .filter((account) => !account.archived),
);

const accountEntries = computed(() =>
  accountList.value.map((account) => ({
    id: account.id,
    label: `${account.name} (${account.currency})`,
  })),
);

const sourceAccount = computed(
  () =>
    accountList.value.find((account) => account.id === form.accountId) ?? null,
);

const targetAccount = computed(
  () =>
    accountList.value.find((account) => account.id === form.toAccountId) ??
    null,
);

const sourceCurrency = computed(() => sourceAccount.value?.currency ?? 'USD');
const targetCurrency = computed(() => targetAccount.value?.currency ?? 'USD');
const fxTargets = computed(() =>
  ['USD', 'BRL', 'JPY']
    .filter((currency) => currency !== sourceCurrency.value)
    .map((currency) => ({ id: currency, label: currency })),
);
const fxPreview = ref(null);
const fxPreviewError = ref('');
const isTransfer = computed(() => form.kind === 'transfer');
const crossCurrency = computed(
  () =>
    isTransfer.value &&
    sourceAccount.value !== null &&
    targetAccount.value !== null &&
    sourceCurrency.value !== targetCurrency.value,
);

/**
 * The category stored on the edited transaction while it is archived. It
 * stays selectable so the record keeps showing its own category; every other
 * archived category is left out of the picker.
 */
const retainedCategory = computed(() => {
  const id = props.transaction?.categoryId;
  if (!id) {
    return null;
  }
  const category = props.categories.find((entry) => entry.id === id);
  return category?.archived ? category : null;
});

const categoryEntries = computed(() => {
  const kind = form.kind;
  const matchesKind = (category) =>
    kind === 'income'
      ? category.kind === 'income'
      : category.kind === 'expense';
  const retained = retainedCategory.value;
  const offered = [
    ...props.categories.filter(
      (category) => !category.archived && matchesKind(category),
    ),
    ...(retained && matchesKind(retained) ? [retained] : []),
  ];
  return offered.map((category) => ({ id: category.id, label: category.name }));
});

const payeeSuggestions = computed(() => {
  const needle = form.payee.trim().toLowerCase();
  return payees.value
    .filter(
      (payee) =>
        payee.toLowerCase() !== needle &&
        (!needle || payee.toLowerCase().includes(needle)),
    )
    .slice(0, 6);
});

const title = computed(
  () => `${props.transaction ? 'Edit' : 'New'} ${form.kind}`,
);
const canSuggestCategory = computed(
  () =>
    !split.value &&
    ['income', 'expense'].includes(form.kind) &&
    form.payee.trim().length > 0,
);
const pinLabel = computed(
  () => `Always use this category for ${form.payee.trim()}`,
);
const rulePinned = computed(
  () =>
    Boolean(form.categoryId) &&
    latestSuggestion.value?.rule?.categoryId === form.categoryId,
);

/**
 * Reads a positive integer from a query value.
 *
 * @param {unknown} value raw query value
 * @returns {number|null} the minor-unit amount, or null
 */
function parseAmount(value) {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Reads a non-empty string from a query value.
 *
 * @param {unknown} value raw query value
 * @returns {string} the text, or an empty string
 */
function parseText(value) {
  return typeof value === 'string' ? value : '';
}

/**
 * Fills the form from the edited transaction or from the prefill query.
 *
 * @returns {void}
 */
function init() {
  split.value = Boolean(props.transaction?.categoryAllocations?.length);
  parts.value = (props.transaction?.categoryAllocations ?? []).map((part) => ({
    ...part,
  }));
  errors.value = {};
  categoryTouched.value = false;
  suggestedCategory.value = '';
  latestSuggestion.value = null;

  form.useFxOverride = Boolean(props.transaction?.fxOverride);
  form.fxTo = props.transaction?.fxOverride?.to ?? '';
  form.fxRate = props.transaction?.fxOverride?.rate ?? '';

  if (props.transaction) {
    const item = props.transaction;
    form.kind = item.kind;
    form.date = item.date;
    form.accountId = item.accountId;
    form.toAccountId = item.toAccountId ?? '';
    form.categoryId = item.categoryId ?? '';
    form.amount = item.amount;
    form.toAmount = item.toAmount ?? null;
    form.payee = item.payee ?? '';
    form.note = item.note ?? '';
    form.tags = Array.isArray(item.tags) ? item.tags.join(', ') : '';
    form.status = item.status ?? 'cleared';
    form.paymentMethod =
      item.kind === 'transfer' ? '' : (item.paymentMethod ?? '');
  } else {
    const query = props.prefill ?? {};
    if (typeof query.categoryAllocations === 'string') {
      try {
        const allocations = JSON.parse(query.categoryAllocations);
        if (
          Array.isArray(allocations) &&
          allocations.length >= 2 &&
          allocations.length <= 20 &&
          allocations.every(
            (part) =>
              typeof part?.categoryId === 'string' &&
              Number.isSafeInteger(part.amount) &&
              part.amount > 0,
          ) &&
          ['income', 'expense'].includes(query.kind)
        ) {
          split.value = true;
          parts.value = allocations.map(({ categoryId, amount }) => ({
            categoryId,
            amount,
          }));
        }
      } catch {
        // Ignore invalid URL prefill values.
      }
    }
    const firstAccount = accountList.value[0]?.id ?? '';
    const requestedAccount = parseText(query.accountId);
    const requestedTarget = parseText(query.toAccountId);
    const targetIsValid =
      requestedTarget !== '' &&
      accountList.value.some((account) => account.id === requestedTarget);
    form.kind = ['income', 'expense', 'transfer'].includes(query.kind)
      ? query.kind
      : 'expense';
    form.date = /^\d{4}-\d{2}-\d{2}$/.test(query.date ?? '')
      ? query.date
      : today();
    if (
      requestedAccount !== '' &&
      accountList.value.some((account) => account.id === requestedAccount)
    ) {
      form.accountId = requestedAccount;
    } else if (form.kind === 'transfer' && targetIsValid) {
      form.accountId =
        accountList.value.find((account) => account.id !== requestedTarget)
          ?.id ?? firstAccount;
    } else {
      form.accountId = firstAccount;
    }
    form.toAccountId = '';
    form.categoryId = parseText(query.categoryId);
    const sourceAmount = parseAmount(query.amount);
    const destinationAmount = parseAmount(query.toAmount);
    form.amount = sourceAmount;
    form.toAmount = null;
    form.payee = parseText(query.payee);
    form.note = parseText(query.note);
    form.tags = parseText(query.tags);
    form.status = query.status === 'pending' ? 'pending' : 'cleared';
    form.paymentMethod = '';

    if (
      form.kind === 'transfer' &&
      targetIsValid &&
      requestedTarget !== form.accountId
    ) {
      form.toAccountId = requestedTarget;
      if (destinationAmount !== null) {
        form.toAmount = destinationAmount;
        // A destination amount only doubles as the source amount when both
        // legs share a currency; otherwise the source leg stays empty.
        form.amount =
          sourceCurrency.value === targetCurrency.value
            ? destinationAmount
            : null;
      }
    }
  }

  form.fxFrom = sourceCurrency.value;
  if (!fxTargets.value.some((entry) => entry.id === form.fxTo)) {
    form.fxTo =
      fxTargets.value.find((entry) => entry.id === app.baseCurrency)?.id ??
      fxTargets.value[0]?.id ??
      '';
  }
  previousCrossCurrency = crossCurrency.value;
  loadPayees();
  scheduleSuggestion();
}

/**
 * Debounces category lookup and discards responses superseded by later form
 * changes or drawer sessions.
 *
 * @returns {void}
 */
function scheduleSuggestion() {
  clearTimeout(suggestionTimer);
  const request = ++suggestionRequest;
  latestSuggestion.value = null;
  if (!canSuggestCategory.value) {
    return;
  }
  const payee = form.payee.trim();
  const kind = form.kind;
  suggestionTimer = setTimeout(async () => {
    try {
      const response = await api.categorization.suggest(payee, kind);
      if (request !== suggestionRequest || !props.open) {
        return;
      }
      latestSuggestion.value = response;
      const categoryId = response?.categoryId;
      const offered = categoryEntries.value.some(
        (entry) => entry.id === categoryId,
      );
      if (
        offered &&
        !categoryTouched.value &&
        (!form.categoryId || form.categoryId === suggestedCategory.value)
      ) {
        form.categoryId = categoryId;
        suggestedCategory.value = categoryId;
      } else if (
        !categoryId &&
        !categoryTouched.value &&
        form.categoryId === suggestedCategory.value
      ) {
        form.categoryId = '';
        suggestedCategory.value = '';
      }
    } catch {
      if (request === suggestionRequest && !props.open) {
        latestSuggestion.value = null;
      }
    }
  }, 150);
}

/**
 * Persists the selected payee rule or removes the currently matching rule.
 *
 * @param {boolean} enabled requested pin state
 * @returns {Promise<void>}
 */
async function setPinned(enabled) {
  if (!canSuggestCategory.value || !form.categoryId || pinning.value) {
    return;
  }
  pinning.value = true;
  errors.value = {};
  try {
    if (enabled) {
      const result = await api.categorization.saveRule({
        payee: form.payee.trim(),
        kind: form.kind,
        categoryId: form.categoryId,
      });
      if (
        props.open &&
        result?.payee?.trim().toLowerCase() ===
          form.payee.trim().toLowerCase() &&
        result?.kind === form.kind
      ) {
        latestSuggestion.value = {
          ...(latestSuggestion.value ?? {}),
          rule: result,
        };
      }
    } else {
      const rule = latestSuggestion.value?.rule;
      if (rule?.id) {
        await api.categorization.removeRule(rule.id);
        latestSuggestion.value = {
          ...(latestSuggestion.value ?? {}),
          rule: null,
        };
      }
    }
  } catch (error) {
    applyError(error);
  } finally {
    pinning.value = false;
  }
}

/**
 * Loads the distinct payees used as suggestions; a failure leaves the list
 * empty without blocking the form.
 *
 * @returns {Promise<void>}
 */
async function loadPayees() {
  try {
    const response = await api.transactions.payees();
    payees.value = Array.isArray(response?.items) ? response.items : [];
  } catch {
    payees.value = [];
  }
}

/**
 * @param {string} payee chosen suggestion
 * @returns {void}
 */
function choosePayee(payee) {
  form.payee = payee;
}

/**
 * Records an explicit category choice so later suggestions cannot replace it.
 *
 * @param {string} categoryId selected category
 * @returns {void}
 */
function chooseCategory(categoryId) {
  categoryTouched.value = true;
  form.categoryId = categoryId;
}

/**
 * Builds the create or update body from the form. Currency and destination
 * currency are server managed and never sent.
 *
 * @returns {object} API request body
 */
function buildBody() {
  const tags = form.tags
    .split(',')
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0)
    .slice(0, 8);

  const body = {
    date: form.date,
    kind: form.kind,
    amount: form.amount,
    accountId: form.accountId,
    payee: form.payee,
    note: form.note || null,
    status: form.status,
    paymentMethod: isTransfer.value ? null : form.paymentMethod || null,
    tags,
    fxOverride: form.useFxOverride
      ? { from: sourceCurrency.value, to: form.fxTo, rate: form.fxRate.trim() }
      : null,
  };

  if (isTransfer.value) {
    body.toAccountId = form.toAccountId;
    if (crossCurrency.value) {
      body.toAmount = form.toAmount;
    }
  } else {
    body.categoryId = split.value ? null : form.categoryId || null;
    body.categoryAllocations = split.value
      ? parts.value.map((part) => ({ ...part }))
      : null;
  }

  return body;
}

/**
 * Maps API validation details onto their fields; a failure without details
 * is shown above the form.
 *
 * @param {unknown} error rejection of the API call
 * @returns {void}
 */
function applyError(error) {
  const next = {};
  if (error instanceof ApiError && Array.isArray(error.details)) {
    for (const detail of error.details) {
      const field = String(detail?.field ?? '')
        .split('.')
        .pop();
      if (field && next[field] === undefined) {
        next[field] = String(detail?.message ?? 'This value is not valid.');
      }
    }
  }
  if (Object.keys(next).length === 0) {
    next._form =
      error instanceof Error
        ? error.message
        : 'The transaction could not be saved.';
  }
  errors.value = next;
}

/**
 * Submits the form and emits the saved transaction.
 *
 * @returns {Promise<void>}
 */
async function save() {
  if (saving.value) {
    return;
  }
  if (
    !isTransfer.value &&
    split.value &&
    (parts.value.length < 2 ||
      remaining.value !== 0 ||
      parts.value.some(
        (part) =>
          !part.categoryId ||
          !Number.isSafeInteger(part.amount) ||
          part.amount <= 0,
      ) ||
      new Set(parts.value.map((part) => part.categoryId)).size !==
        parts.value.length)
  ) {
    errors.value = {
      categoryAllocations:
        'Choose distinct categories and positive amounts that equal the transaction total.',
    };
    return;
  }
  if (
    form.useFxOverride &&
    (!form.fxTo ||
      !/^\d+(?:\.\d{1,8})?$/.test(form.fxRate.trim()) ||
      !(Number(form.fxRate) > 0))
  ) {
    errors.value = {
      fxOverride: 'Enter a positive rate with up to 8 decimal places.',
    };
    return;
  }
  if (crossCurrency.value && !(form.toAmount > 0)) {
    errors.value = { toAmount: 'Enter the destination amount.' };
    return;
  }
  saving.value = true;
  errors.value = {};
  try {
    const body = buildBody();
    const result = props.transaction
      ? await api.transactions.update(props.transaction.id, body)
      : props.prefill.installmentAgreement && props.prefill.installmentRefund
        ? await api.installments.recordRefund(
            props.prefill.installmentAgreement,
            {
              revision: Number(props.prefill.installmentRevision),
              originalTransactionId: props.prefill.installmentRefund,
              confirm: true,
              transaction: body,
            },
          )
        : props.prefill.installmentAgreement && props.prefill.installmentItem
          ? await api.installments.record(
              props.prefill.installmentAgreement,
              props.prefill.installmentItem,
              {
                revision: Number(props.prefill.installmentRevision),
                transaction: body,
              },
            )
          : await api.transactions.create(body);
    emit('saved', { transaction: result, created: !props.transaction });
  } catch (error) {
    applyError(error);
  } finally {
    saving.value = false;
  }
}

watch(
  () => props.open,
  (open) => {
    if (open) {
      init();
    } else {
      clearTimeout(suggestionTimer);
      suggestionRequest += 1;
      latestSuggestion.value = null;
    }
  },
  { immediate: true },
);

watch(
  () => props.transaction,
  () => {
    if (props.open) {
      init();
    }
  },
);

watch(
  () => form.kind,
  (kind) => {
    if (kind === 'transfer') {
      split.value = false;
      parts.value = [];
      form.categoryId = '';
      form.paymentMethod = '';
    } else {
      form.toAccountId = '';
      form.toAmount = null;
      if (split.value) {
        for (const part of parts.value) {
          if (
            props.categories.find((category) => category.id === part.categoryId)
              ?.kind !== kind
          ) {
            part.categoryId = '';
          }
        }
      }
      if (
        form.categoryId &&
        !categoryEntries.value.some((entry) => entry.id === form.categoryId)
      ) {
        form.categoryId = '';
      }
    }
    scheduleSuggestion();
  },
);

watch(
  () => form.payee,
  () => scheduleSuggestion(),
);

watch(
  () => form.accountId,
  () => {
    if (form.kind === 'transfer' && form.toAccountId === form.accountId) {
      form.toAccountId = '';
    }
  },
);

watch(
  sourceCurrency,
  (currency) => {
    if (form.fxFrom && form.fxFrom !== currency) form.fxRate = '';
    form.fxFrom = currency;
    if (!fxTargets.value.some((entry) => entry.id === form.fxTo)) {
      form.fxTo =
        fxTargets.value.find((entry) => entry.id === app.baseCurrency)?.id ??
        fxTargets.value[0]?.id ??
        '';
      form.fxRate = '';
    }
  },
  { immediate: true },
);

watch(
  [
    () => props.open,
    () => form.date,
    () => form.amount,
    sourceCurrency,
    () => form.useFxOverride,
    () => form.fxTo,
    () => form.fxRate,
    () => app.baseCurrency,
  ],
  (
    [
      open,
      date,
      amountMinor,
      from,
      useOverride,
      overrideTo,
      overrideRate,
      base,
    ],
    _old,
    onCleanup,
  ) => {
    fxPreview.value = null;
    fxPreviewError.value = '';
    const to = useOverride ? overrideTo : base;
    if (
      !open ||
      !date ||
      !Number.isSafeInteger(amountMinor) ||
      amountMinor <= 0 ||
      !to ||
      from === to
    )
      return;
    if (
      useOverride &&
      (!/^\d+(?:\.\d{1,8})?$/.test(overrideRate.trim()) ||
        !(Number(overrideRate) > 0))
    )
      return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const result = await api.reference.previewTransactionFx({
          from,
          to,
          date,
          amountMinor,
          ...(useOverride ? { rate: overrideRate.trim() } : {}),
        });
        if (active) fxPreview.value = result;
      } catch {
        if (active) fxPreviewError.value = 'Exchange rate preview unavailable.';
      }
    }, 200);
    onCleanup(() => {
      active = false;
      clearTimeout(timer);
    });
  },
);

// The destination amount follows the source amount only while both accounts
// share a currency. On the transition to a cross-currency transfer the copied
// value belongs to the wrong currency, so it is dropped and must be entered
// again. The hydration run is skipped so an edited cross-currency transfer
// keeps its stored destination amount.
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
</script>

<template>
  <Drawer :open="open" :title="title" @close="emit('close')">
    <form
      id="transaction-form"
      data-form="transaction"
      novalidate
      @submit.prevent="save"
    >
      <p v-if="errors._form" class="form-error" role="alert">
        {{ errors._form }}
      </p>

      <div class="kind-row">
        <SegmentedControl
          :model-value="form.kind"
          :options="KINDS"
          label="Transaction kind"
          @update:model-value="form.kind = $event"
        />
      </div>

      <div class="field-block" data-field="date">
        <DateInput
          v-model="form.date"
          label="Date"
          :error="errors.date"
          required
        />
      </div>

      <div class="field-block" data-field="accountId">
        <SelectInput
          v-model="form.accountId"
          :entries="accountEntries"
          label="Account"
          :error="errors.accountId"
          required
          placeholder="Choose an account"
        />
      </div>

      <div v-if="isTransfer" class="field-block" data-field="toAccountId">
        <SelectInput
          v-model="form.toAccountId"
          :entries="accountEntries"
          label="Destination account"
          :error="errors.toAccountId"
          required
          placeholder="Choose a destination"
        />
      </div>

      <div class="field-block" data-field="amount">
        <AmountInput
          v-model="form.amount"
          :currency="sourceCurrency"
          label="Amount"
          :error="errors.amount"
          required
        />
      </div>

      <div class="field-block" data-field="payee">
        <TextInput
          v-model="form.payee"
          label="Payee"
          :error="errors.payee"
          required
          :placeholder="
            form.kind === 'income'
              ? 'Who paid you?'
              : form.kind === 'transfer'
                ? 'Transfer description'
                : 'Who was paid?'
          "
        />
        <div
          v-if="payeeSuggestions.length > 0"
          class="payee-suggestions"
          aria-label="Payee suggestions"
        >
          <button
            v-for="payee in payeeSuggestions"
            :key="payee"
            type="button"
            class="payee-chip"
            @click="choosePayee(payee)"
          >
            {{ payee }}
          </button>
        </div>
      </div>

      <div
        v-if="!isTransfer && !split"
        class="field-block"
        data-field="categoryId"
      >
        <SearchableSelect
          :model-value="form.categoryId"
          :entries="categoryEntries"
          label="Category"
          :error="errors.categoryId"
          required
          placeholder="Search or choose a category"
          @update:model-value="chooseCategory"
        />
        <Toggle
          v-if="canSuggestCategory"
          :model-value="rulePinned"
          :label="pinLabel"
          :disabled="!form.categoryId || pinning"
          @update:model-value="setPinned"
        />
      </div>

      <label v-if="!isTransfer" class="split-choice">
        <input v-model="split" type="checkbox" @change="toggleSplit" />
        <span>
          Split across categories
          <small>Allocate this amount to more than one category.</small>
        </span>
      </label>
      <fieldset v-if="!isTransfer && split" class="field-block">
        <legend>Category allocations</legend>
        <div v-for="(part, index) in parts" :key="index" class="field-block">
          <SearchableSelect
            v-model="part.categoryId"
            :entries="categoryEntries"
            :label="'Category ' + (index + 1)"
            placeholder="Choose a category"
          />
          <AmountInput
            v-model="part.amount"
            :currency="sourceCurrency"
            :label="'Amount ' + (index + 1)"
          />
          <button
            type="button"
            :disabled="parts.length <= 2"
            @click="parts.splice(index, 1)"
          >
            Remove allocation {{ index + 1 }}
          </button>
        </div>
        <button
          type="button"
          :disabled="parts.length >= 20"
          @click="parts.push({ categoryId: '', amount: null })"
        >
          Add allocation
        </button>
        <p aria-live="polite">
          Remaining {{ money(remaining, sourceCurrency) }}
        </p>
        <p v-if="errors.categoryAllocations" role="alert">
          {{ errors.categoryAllocations }}
        </p>
      </fieldset>
      <div v-if="!isTransfer" class="field-block" data-field="paymentMethod">
        <SelectInput
          v-model="form.paymentMethod"
          :entries="PAYMENT_METHOD_ENTRIES"
          label="Payment method"
          :error="errors.paymentMethod"
          placeholder="Not specified"
        />
      </div>

      <div class="field-block" data-field="fxOverride">
        <Toggle
          v-model="form.useFxOverride"
          label="Use an explicit exchange rate"
        />
        <template v-if="form.useFxOverride">
          <SelectInput
            v-model="form.fxTo"
            :entries="fxTargets"
            label="Target currency"
          />
          <TextInput
            v-model="form.fxRate"
            :label="`Rate (1 ${sourceCurrency} in ${form.fxTo || 'target currency'})`"
            hint="Target currency units per one source currency unit."
          />
        </template>
        <p
          v-if="errors.fxOverride || errors.rate || errors.from || errors.to"
          class="field-error"
          role="alert"
        >
          {{ errors.fxOverride || errors.rate || errors.from || errors.to }}
        </p>
        <p v-if="fxPreview" class="muted" data-transaction-fx-preview>
          {{ money(fxPreview.convertedMinor, fxPreview.rate.to) }}
          · 1 {{ fxPreview.rate.from }} = {{ fxPreview.rate.value }}
          {{ fxPreview.rate.to }} · {{ fxPreview.rate.source }}
          <span v-for="leg in fxPreview.rate.observations" :key="leg.currency">
            · {{ leg.currency }} {{ leg.date ?? 'current settings' }}
          </span>
        </p>
        <p v-else-if="fxPreviewError" class="muted">{{ fxPreviewError }}</p>
      </div>

      <div v-if="crossCurrency" class="field-block" data-field="toAmount">
        <AmountInput
          v-model="form.toAmount"
          :currency="targetCurrency"
          label="Destination amount"
          :error="errors.toAmount"
          required
        />
      </div>

      <div class="field-block" data-field="note">
        <TextInput
          v-model="form.note"
          label="Note"
          :error="errors.note"
          placeholder="Optional note"
        />
      </div>

      <div class="field-block" data-field="tags">
        <TextInput
          v-model="form.tags"
          label="Tags"
          :error="errors.tags"
          placeholder="rent, monthly"
          hint="Comma separated, up to 8 tags."
        />
      </div>

      <div class="field-block" data-field="status">
        <SelectInput
          v-model="form.status"
          :entries="STATUS_ENTRIES"
          label="Status"
          :error="errors.status"
        />
      </div>
    </form>

    <template #footer>
      <Button variant="secondary" @click="emit('close')">Cancel</Button>
      <Button variant="primary" type="button" :disabled="saving" @click="save">
        {{ saving ? 'Saving' : 'Save transaction' }}
      </Button>
    </template>
  </Drawer>
</template>

<style scoped>
.form-error {
  padding: var(--space-3);
  margin-bottom: var(--space-3);
  color: var(--danger);
  font-size: 12px;
  background: color-mix(in srgb, var(--danger) 12%, transparent);
  border-radius: var(--radius-s);
}

.kind-row {
  margin-bottom: var(--space-4);
}

.split-choice {
  display: flex;
  gap: var(--space-2);
  align-items: flex-start;
  margin-bottom: var(--space-4);
  cursor: pointer;
}

.split-choice small {
  display: block;
  color: var(--text-muted);
  font-size: 12px;
}

.field-block {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin-bottom: var(--space-4);
}

.field-error {
  color: var(--danger);
  font-size: 12px;
}

.payee-suggestions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}

.payee-chip {
  padding: 2px var(--space-2);
  color: var(--text-muted);
  font-size: 12px;
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 999px;
  transition:
    color var(--transition-fast),
    border-color var(--transition-fast);
}

.payee-chip:hover {
  color: var(--text);
  border-color: var(--text-muted);
}
</style>
