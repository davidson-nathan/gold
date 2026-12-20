<script setup>
import { computed, reactive, ref, watch } from 'vue';
import api from '../../api/index.js';
import { PRESETS } from '../../lib/investment-presets.js';
import AmountInput from '../ui/AmountInput.vue';
import Button from '../ui/Button.vue';
import DateInput from '../ui/DateInput.vue';
import Modal from '../ui/Modal.vue';
import SelectInput from '../ui/SelectInput.vue';
import TextInput from '../ui/TextInput.vue';

const props = defineProps({
  open: { type: Boolean, default: false },
  accounts: { type: Array, default: () => [] },
});
const emit = defineEmits(['close', 'saved']);

const PRODUCT_TYPES = [
  ['cdb', 'CDB'],
  ['rdb', 'RDB'],
  ['lci', 'LCI'],
  ['lca', 'LCA'],
  ['tesouro-selic', 'Tesouro Selic'],
  ['tesouro-prefixado', 'Tesouro Prefixado'],
  ['tesouro-ipca', 'Tesouro IPCA+'],
  ['debenture', 'Debenture'],
  ['cri', 'CRI'],
  ['cra', 'CRA'],
  ['coe', 'COE'],
  ['stock', 'Stock'],
  ['fii', 'FII'],
  ['bdr', 'BDR'],
  ['etf', 'ETF'],
  ['fund', 'Fund'],
  ['international-stock', 'International stock'],
  ['reit', 'REIT'],
  ['bond', 'Bond'],
  ['us-treasury', 'US Treasury'],
  ['cd', 'CD'],
  ['time-deposit', 'Time deposit'],
  ['crypto', 'Crypto'],
  ['cash', 'Cash'],
  ['other', 'Other'],
  ['custom', 'Custom'],
].map(([id, label]) => ({ id, label }));
const VALUATION_OPTIONS = [
  { id: 'fixed-rate', label: 'Fixed rate' },
  { id: 'cdi', label: 'CDI' },
  { id: 'index-plus-spread', label: 'Index plus spread' },
  { id: 'selic', label: 'Selic' },
  { id: 'ipca', label: 'IPCA+' },
  { id: 'market-price', label: 'Market price' },
  { id: 'bond', label: 'Bond' },
  { id: 'coe', label: 'COE' },
  { id: 'manual', label: 'Manual valuation' },
];
const RATE_TYPES = [
  { id: 'simple', label: 'Simple' },
  { id: 'compound', label: 'Compound' },
];
const DAY_COUNTS = ['252', '365', '360', 'actual'].map((id) => ({
  id,
  label: id,
}));
const TAX_MODES = ['none', 'exempt', 'fixed-rate', 'rule', 'manual'].map(
  (id) => ({ id, label: id }),
);
const form = reactive({});
const step = ref(1);
const errors = ref({});
const formError = ref('');
const saving = ref(false);
const holdingId = ref('');
const createdHolding = ref(null);
const termsSaved = ref(false);
const presetError = ref('');
const accountOptions = computed(() =>
  props.accounts.map((a) => ({ id: a.id, label: `${a.name} (${a.currency})` })),
);
const account = computed(() =>
  props.accounts.find((a) => a.id === form.accountId),
);
const currency = computed(() => account.value?.currency ?? 'USD');
const isCoe = computed(() => form.productType === 'coe');
const isBond = computed(() =>
  ['bond', 'us-treasury'].includes(form.productType),
);
const isMarket = computed(() =>
  [
    'stock',
    'fii',
    'bdr',
    'etf',
    'fund',
    'international-stock',
    'reit',
    'crypto',
  ].includes(form.productType),
);
const valuationMode = computed(() =>
  isMarket.value
    ? 'market-price'
    : isCoe.value
      ? 'coe'
      : isBond.value
        ? 'bond'
        : form.valuationMode,
);
const detailsNeeded = computed(
  () =>
    valuationMode.value !== 'market-price' && valuationMode.value !== 'manual',
);
const principalRequired = computed(
  () => detailsNeeded.value || valuationMode.value === 'manual',
);

function reset() {
  Object.assign(form, {
    accountId: props.accounts[0]?.id ?? '',
    institution: '',
    productType: 'cdb',
    name: '',
    symbol: '',
    identifier: '',
    market: '',
    valuationMode: 'cdi',
    principal: null,
    applicationDate: '',
    maturityDate: '',
    openEnded: false,
    rateType: 'compound',
    annualRate: '',
    index: 'CDI',
    indexMultiplier: '100',
    spread: '',
    dayCount: '252',
    liquidity: '',
    fees: '',
    feeEntries: [],
    notes: '',
    redemptionTerms: '',
    taxMode: 'rule',
    quantity: '1',
    acquisitionDate: '',
    acquisitionCost: null,
    quoteCurrency: '',
    latestPrice: null,
    quoteDate: '',
    principalProtection: true,
    underlying: '',
    participation: '',
    barrier: '',
    cap: '',
    payoutDescription: '',
    earlyWithdrawalPenalty: '',
    couponRate: '',
    frequency: '',
    schedule: '',
    priceBasis: '',
  });
  step.value = 1;
  errors.value = {};
  formError.value = '';
  presetError.value = '';
  holdingId.value = '';
  createdHolding.value = null;
  termsSaved.value = false;
}
watch(
  () => props.open,
  (open) => {
    if (open) reset();
  },
);

function choosePreset(id) {
  const preset = PRESETS.find((item) => item.id === id);
  if (!preset) {
    presetError.value =
      'Preset unavailable. Choose another preset or continue without one.';
    return;
  }
  Object.assign(form, {
    institution: preset.institution,
    productType: preset.productType,
    assetClass: preset.assetClass,
    ...preset.fields,
    valuationMode: preset.fields.valuationMode,
    feeEntries: Array.isArray(preset.fields.fees) ? preset.fields.fees : [],
    notes: [preset.fields.notes, preset.description, ...(preset.notes ?? [])]
      .filter(Boolean)
      .join(' '),
  });
  presetError.value = '';
}

function validateStepOne() {
  errors.value = {};
  if (!form.accountId) errors.value.accountId = 'Choose an investment account.';
  if (!form.name?.trim()) errors.value.name = 'Enter an investment name.';
  if (!form.productType) errors.value.productType = 'Choose a product type.';
  if (!form.symbol?.trim())
    errors.value.symbol = 'Enter a symbol or identifier.';
  return Object.keys(errors.value).length === 0;
}
function validateTerms() {
  errors.value = {};
  if (
    principalRequired.value &&
    (!Number.isSafeInteger(form.principal) || form.principal <= 0)
  )
    errors.value.principal = 'Enter a positive principal amount.';
  if (detailsNeeded.value && !form.applicationDate && !isBond.value)
    errors.value.applicationDate = 'Choose an application date.';
  if (!form.openEnded && !isMarket.value && !form.maturityDate && !isCoe.value)
    errors.value.maturityDate =
      'Choose a maturity date or mark this investment open-ended.';
  if (
    ['fixed-rate', 'cdi', 'index-plus-spread', 'selic', 'ipca'].includes(
      valuationMode.value,
    ) &&
    (!form.annualRate || !/^\d+(?:\.\d+)?$/.test(form.annualRate))
  )
    errors.value.annualRate = 'Enter a valid non-negative annual rate.';
  if (
    valuationMode.value === 'cdi' &&
    !/^\d+(?:\.\d+)?$/.test(form.indexMultiplier)
  )
    errors.value.indexMultiplier = 'Enter a valid index multiplier.';
  if (
    valuationMode.value === 'index-plus-spread' &&
    !/^-?\d+(?:\.\d+)?$/.test(form.spread)
  )
    errors.value.spread = 'Enter a valid spread.';
  if (
    isMarket.value &&
    (!/^\d+(?:\.\d{1,8})?$/.test(form.quantity) || Number(form.quantity) <= 0)
  )
    errors.value.quantity = 'Enter a positive quantity with up to 8 decimals.';
  if (isMarket.value && form.acquisitionCost === null)
    errors.value.acquisitionCost = 'Enter the acquisition cost.';
  if (isCoe.value && !/^\d+(?:\.\d+)?$/.test(form.participation))
    errors.value.participation = 'Enter a valid participation rate.';
  if (
    isBond.value &&
    form.couponRate &&
    !/^\d+(?:\.\d+)?$/.test(form.couponRate)
  )
    errors.value.couponRate = 'Enter a valid non-negative coupon rate.';
  if (
    isBond.value &&
    form.schedule.trim() &&
    form.schedule.split(',').some((item) => {
      const [date, amount] = item.trim().split(':');
      return (
        !/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') || !/^\d+$/.test(amount ?? '')
      );
    })
  )
    errors.value.schedule =
      'Use comma-separated YYYY-MM-DD:minor-unit coupon entries.';
  return Object.keys(errors.value).length === 0;
}
function buildTerms() {
  const terms = { valuationMode: valuationMode.value };
  if (principalRequired.value) terms.principalMinor = form.principal;
  if (form.applicationDate) terms.applicationDate = form.applicationDate;
  terms.maturityDate = form.openEnded ? null : form.maturityDate || null;
  terms.openEnded = Boolean(form.openEnded);
  if (
    ['fixed-rate', 'cdi', 'index-plus-spread', 'selic', 'ipca'].includes(
      valuationMode.value,
    )
  ) {
    terms.rateType = form.rateType;
    terms.annualRate = form.annualRate || '0';
    terms.dayCount = form.dayCount;
    if (form.index) terms.index = form.index;
    if (valuationMode.value === 'cdi')
      terms.indexMultiplier = form.indexMultiplier || '100';
    if (valuationMode.value === 'index-plus-spread')
      terms.spread = form.spread || '0';
    if (form.liquidity) terms.liquidity = form.liquidity;
    terms.fees = form.feeEntries;
    terms.taxMode = form.taxMode;
    if (form.fees)
      terms.notes = [form.notes, form.fees].filter(Boolean).join(' ');
    else if (form.notes) terms.notes = form.notes;
    if (form.redemptionTerms) terms.redemptionTerms = form.redemptionTerms;
  }
  if (isCoe.value)
    Object.assign(terms, {
      principalProtection: Boolean(form.principalProtection),
      underlying: form.underlying || null,
      participation: form.participation || '0',
      barrier: form.barrier || null,
      cap: form.cap || null,
      payoutDescription: form.payoutDescription || null,
    });
  if (isBond.value)
    Object.assign(terms, {
      quantity: form.quantity || '1',
      annualRate: form.couponRate || '0',
      rateFrequency: form.frequency || null,
      couponSchedule: form.schedule
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
        .map((item) => {
          const [date, amount] = item.split(':');
          return { date, amountMinor: Number(amount) };
        }),
      dayCount: form.dayCount,
      priceBasis: form.priceBasis || 'dirty',
    });
  if (form.earlyWithdrawalPenalty)
    terms.redemptionTerms = form.earlyWithdrawalPenalty;
  return terms;
}
async function save() {
  if (saving.value) return;
  formError.value = '';
  errors.value = {};
  saving.value = true;
  try {
    if (!holdingId.value) {
      const result = await api.investments.createHolding({
        accountId: form.accountId,
        symbol: form.symbol.trim().toUpperCase(),
        name: form.name.trim(),
        assetClass: isMarket.value
          ? form.productType === 'crypto'
            ? 'crypto'
            : form.productType === 'etf'
              ? 'etf'
              : form.productType === 'fund'
                ? 'fund'
                : 'stock'
          : form.productType === 'coe'
            ? 'other'
            : form.productType === 'bond'
              ? 'bond'
              : 'fixed-income',
        productType: form.productType,
        quantity: isMarket.value ? form.quantity : '1',
        avgCost: isMarket.value ? form.acquisitionCost : form.principal,
        since:
          form.acquisitionDate ||
          form.applicationDate ||
          new Date().toISOString().slice(0, 10),
        institution: form.institution || null,
        identifier: form.identifier || null,
        market: form.market || null,
        quoteCurrency: form.quoteCurrency || currency.value,
      });
      holdingId.value = result.id;
      createdHolding.value = result;
    }
    if (!termsSaved.value) {
      createdHolding.value = await api.investments.updateTerms(
        holdingId.value,
        {
          ...buildTerms(),
          productType: form.productType,
          institution: form.institution || null,
          market: form.market || null,
          identifier: form.identifier || null,
          quoteCurrency: form.quoteCurrency || currency.value,
          expectedUpdatedAt: createdHolding.value.updatedAt,
        },
      );
      termsSaved.value = true;
    }
    if (isMarket.value && form.latestPrice !== null && form.quoteDate) {
      await api.investments.createValuation(holdingId.value, {
        date: form.quoteDate,
        valueMinor: form.latestPrice,
        currency: currency.value,
        source: 'quoted',
        note: 'Initial quote entered during registration.',
      });
    }
    emit('saved', { id: holdingId.value });
    emit('close');
  } catch (error) {
    const details = Array.isArray(error.details) ? error.details : [];
    details.forEach((item) => {
      const field = String(item.field ?? '').replace(/^terms\./, '');
      if (field) errors.value[field] = item.message;
    });
    formError.value = error.message || 'Unable to save investment. Retry.';
  } finally {
    saving.value = false;
  }
}
function next() {
  if (step.value === 1 && validateStepOne()) step.value = 2;
  else if (step.value === 2 && validateTerms()) step.value = 3;
}
const reviewTerms = computed(() =>
  Object.entries(buildTerms()).filter(
    ([key, value]) => key !== 'fees' && value !== null && value !== '',
  ),
);
</script>

<template>
  <Modal :open="open" title="Add investment" size="lg" @close="emit('close')">
    <form
      class="investment-form"
      @submit.prevent="step === 3 ? save() : next()"
    >
      <p class="step-label">Step {{ step }} of 3</p>
      <template v-if="step === 1">
        <p v-if="accounts.length === 0" class="form-error" role="alert">
          No investment account is available.
          <RouterLink to="/accounts">Create an investment account</RouterLink>
          to continue.
        </p>
        <SelectInput
          v-else
          v-model="form.accountId"
          :entries="accountOptions"
          label="Investment account"
          data-field="account"
        />
        <p v-if="errors.accountId" class="field-error" role="alert">
          {{ errors.accountId }}
        </p>
        <TextInput
          v-model="form.institution"
          label="Institution"
          data-field="institution"
        />
        <SelectInput
          v-model="form.productType"
          :entries="PRODUCT_TYPES"
          label="Product type"
          data-field="product-type"
        />
        <p class="currency-note">
          Currency: {{ currency }}, from the selected account.
        </p>
        <TextInput
          v-model="form.name"
          label="Investment name"
          :error="errors.name"
          required
          data-field="name"
        />
        <TextInput
          v-model="form.symbol"
          label="Symbol"
          hint="A short uppercase symbol used to identify this holding."
          :error="errors.symbol"
          required
          data-field="symbol"
        />
        <TextInput
          v-model="form.identifier"
          label="Identifier"
          data-field="identifier"
        />
        <TextInput v-model="form.market" label="Market" data-field="market" />
        <SelectInput
          :model-value="''"
          :entries="
            PRESETS.map((item) => ({
              id: item.id,
              label: item.label,
            }))
          "
          label="Preset"
          placeholder="Choose Nubank or Inter"
          data-field="preset"
          @update:model-value="choosePreset"
        />
        <p v-if="presetError" role="alert" class="field-error">
          {{ presetError }}
        </p>
      </template>
      <template v-else-if="step === 2">
        <SelectInput
          v-if="!isMarket && !isCoe && !isBond"
          v-model="form.valuationMode"
          :entries="VALUATION_OPTIONS"
          label="Valuation mode"
          data-field="valuation-mode"
        />
        <template v-if="principalRequired">
          <AmountInput
            v-model="form.principal"
            :currency="currency"
            label="Principal"
            data-field="principal"
          />
          <p v-if="errors.principal" class="field-error" role="alert">
            {{ errors.principal }}
          </p>
        </template>
        <template v-if="isMarket">
          <TextInput
            v-model="form.quantity"
            label="Quantity"
            data-field="quantity"
          />
          <p v-if="errors.quantity" class="field-error" role="alert">
            {{ errors.quantity }}
          </p>
          <DateInput
            v-model="form.acquisitionDate"
            label="Acquisition date"
            data-field="acquisition-date"
          />
          <AmountInput
            v-model="form.acquisitionCost"
            :currency="currency"
            label="Acquisition cost per unit"
            data-field="acquisition-cost"
          />
          <p v-if="errors.acquisitionCost" class="field-error" role="alert">
            {{ errors.acquisitionCost }}
          </p>
          <TextInput
            v-model="form.quoteCurrency"
            label="Quote currency"
            data-field="quote-currency"
          />
          <AmountInput
            v-model="form.latestPrice"
            :currency="currency"
            label="Latest price (optional)"
            data-field="latest-price"
          />
          <DateInput
            v-model="form.quoteDate"
            label="Quote date (optional)"
            data-field="quote-date"
          />
        </template>
        <template v-else-if="isCoe">
          <label class="check-field"
            ><input
              v-model="form.principalProtection"
              type="checkbox"
              data-field="principal-protection"
            />
            Principal protection</label
          >
          <TextInput
            v-model="form.underlying"
            label="Underlying"
            data-field="underlying"
          />
          <TextInput
            v-model="form.participation"
            label="Participation (%)"
            :error="errors.participation"
            data-field="participation"
          />
          <TextInput
            v-model="form.barrier"
            label="Barrier"
            data-field="barrier"
          />
          <TextInput v-model="form.cap" label="Cap" data-field="cap" />
          <DateInput
            v-model="form.maturityDate"
            label="Maturity date"
            data-field="maturity-date"
          />
          <TextInput
            v-model="form.payoutDescription"
            label="Payout description"
            data-field="payout-description"
          />
        </template>
        <template v-else>
          <DateInput
            v-model="form.applicationDate"
            label="Application date"
            data-field="application-date"
          />
          <p v-if="errors.applicationDate" role="alert" class="field-error">
            {{ errors.applicationDate }}
          </p>
          <label class="check-field"
            ><input v-model="form.openEnded" type="checkbox" />
            Open-ended</label
          >
          <DateInput
            v-if="!form.openEnded"
            v-model="form.maturityDate"
            label="Maturity date"
            data-field="maturity-date"
          />
          <p v-if="errors.maturityDate" role="alert" class="field-error">
            {{ errors.maturityDate }}
          </p>
          <template v-if="!isBond">
            <SelectInput
              v-model="form.rateType"
              :entries="RATE_TYPES"
              label="Rate type"
              data-field="rate-type"
            />
            <TextInput
              v-model="form.annualRate"
              label="Annual rate (%)"
              :error="errors.annualRate"
              data-field="annual-rate"
            />
            <TextInput
              v-if="
                ['cdi', 'ipca', 'selic', 'index-plus-spread'].includes(
                  valuationMode,
                )
              "
              v-model="form.index"
              label="Index"
              data-field="index"
            />
            <TextInput
              v-if="valuationMode === 'cdi'"
              v-model="form.indexMultiplier"
              label="Index multiplier (%)"
              :error="errors.indexMultiplier"
              data-field="index-multiplier"
            />
            <TextInput
              v-if="valuationMode === 'index-plus-spread'"
              v-model="form.spread"
              label="Spread (%)"
              :error="errors.spread"
              data-field="spread"
            />
          </template>
          <TextInput
            v-model="form.liquidity"
            label="Liquidity"
            data-field="liquidity"
          />
          <SelectInput
            v-model="form.dayCount"
            :entries="DAY_COUNTS"
            label="Day count"
            data-field="day-count"
          />
          <TextInput
            v-model="form.fees"
            label="Fees description"
            data-field="fees"
          />
          <SelectInput
            v-model="form.taxMode"
            :entries="TAX_MODES"
            label="Tax mode"
            data-field="tax-mode"
          />
          <template v-if="isBond">
            <TextInput
              v-model="form.quantity"
              label="Quantity"
              data-field="quantity"
            />
            <TextInput
              v-model="form.couponRate"
              label="Coupon rate (%)"
              data-field="coupon-rate"
            />
            <p v-if="errors.couponRate" role="alert" class="field-error">
              {{ errors.couponRate }}
            </p>
            <TextInput
              v-model="form.frequency"
              label="Coupon frequency"
              data-field="coupon-frequency"
            />
            <TextInput
              v-model="form.schedule"
              label="Coupon schedule"
              hint="Enter schedule details in review notes."
              data-field="coupon-schedule"
            />
            <p v-if="errors.schedule" role="alert" class="field-error">
              {{ errors.schedule }}
            </p>
            <TextInput
              v-model="form.priceBasis"
              label="Price basis"
              data-field="price-basis"
            />
          </template>
          <TextInput
            v-if="['cd', 'time-deposit'].includes(form.productType)"
            v-model="form.earlyWithdrawalPenalty"
            label="Early-withdrawal penalty"
            data-field="early-withdrawal-penalty"
          />
        </template>
      </template>
      <template v-else>
        <h3>Review investment</h3>
        <p>
          <strong>{{
            PRODUCT_TYPES.find((item) => item.id === form.productType)?.label
          }}</strong>: {{ form.name }}
        </p>
        <p>
          {{ form.institution || 'Institution not specified' }} ·
          {{ currency }} · {{ form.symbol }}
        </p>
        <dl>
          <template v-for="[key, value] in reviewTerms" :key="key">
            <dt>{{ key }}</dt>
            <dd>{{ value }}</dd>
          </template>
        </dl>
        <section class="assumptions">
          <h4>Assumptions</h4>
          <ul>
            <li>Currency is inherited from the selected investment account.</li>
            <li>
              Creating the holding records its initial position and does not
              move account cash.
            </li>
            <li v-if="valuationMode === 'market-price'">
              Market value is estimated until an actual quote is recorded.
            </li>
            <li v-else-if="valuationMode !== 'manual'">
              Calculated value depends on available index observations and the
              entered terms.
            </li>
            <li v-else>
              Valuation remains unavailable until a dated manual valuation is
              added.
            </li>
          </ul>
        </section>
      </template>
      <p v-if="holdingId && !termsSaved" class="form-error" role="alert">
        Holding {{ holdingId }} was created, but its terms were not saved. Retry
        to save the terms without creating another holding.
      </p>
      <p
        v-else-if="holdingId && termsSaved && formError"
        class="form-error"
        role="alert"
      >
        Holding {{ holdingId }} and its terms were saved, but an additional
        quote could not be recorded. Retry to complete registration.
      </p>
      <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
    </form>
    <template #footer>
      <Button variant="ghost" @click="step > 1 ? step-- : emit('close')">
        {{ step > 1 ? 'Back' : 'Cancel' }}
      </Button>
      <Button
        v-if="step < 3"
        variant="primary"
        :disabled="accounts.length === 0"
        @click="next"
      >
        Continue
      </Button>
      <Button v-else variant="primary" :disabled="saving" @click="save">
        {{
          saving
            ? 'Saving...'
            : holdingId
              ? termsSaved
                ? 'Retry quote'
                : 'Retry terms'
              : 'Save investment'
        }}
      </Button>
    </template>
  </Modal>
</template>

<style scoped>
.investment-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.step-label,
.currency-note {
  color: var(--text-muted);
  font-size: 12px;
}
.field-error,
.form-error {
  color: var(--danger);
  font-size: 12px;
}
.check-field {
  display: flex;
  gap: var(--space-2);
  align-items: center;
}
.assumptions {
  padding: var(--space-3);
  background: var(--surface-2);
  border-radius: var(--radius-s);
}
dl {
  display: grid;
  grid-template-columns: minmax(120px, 1fr) 2fr;
  gap: var(--space-1) var(--space-3);
}
dd {
  margin: 0;
}
</style>
