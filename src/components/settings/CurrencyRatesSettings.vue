<script setup>
import { computed, onMounted, ref } from 'vue';
import { api } from '../../api/index.js';
import { useAppStore } from '../../stores/app.js';
import { useMoney } from '../../composables/useMoney.js';
import { useToast } from '../../composables/useToast.js';
import Button from '../ui/Button.vue';
import Card from '../ui/Card.vue';
import SelectInput from '../ui/SelectInput.vue';
import DateInput from '../ui/DateInput.vue';
import Modal from '../ui/Modal.vue';
import TextInput from '../ui/TextInput.vue';

const RATE_SCALE_DIGITS = 6;
const RATE_SCALE = 1_000_000n;

const CURRENCY_ENTRIES = Object.freeze([
  { id: 'USD', label: 'USD ($)' },
  { id: 'BRL', label: 'BRL (R$)' },
  { id: 'JPY', label: 'JPY (¥)' },
]);

const app = useAppStore();
const { money } = useMoney();
const { toast } = useToast();

const rateDraft = ref(String(app.fxRates?.BRL ?? 5.4));
const yenRateDraft = ref(String(app.fxRates?.JPY ?? 150));
const rateError = ref('');
const yenRateError = ref('');
const savingCurrency = ref(false);
const savingRate = ref(false);
const observations = ref([]);
const fxFreshness = ref({});
const observationError = ref('');
const dialogOpen = ref(false);
const editingObservation = ref(null);
const pendingDeletion = ref(null);
const observationDraft = ref({
  baseCurrency: 'USD',
  currency: 'BRL',
  date: '',
  rate: '',
  source: 'manual',
});
const observationErrors = ref({});
const observationSaving = ref(false);
const previewDate = ref('');
const previewAmount = ref('100.00');
const datedPreview = ref(null);
const previewError = ref('');
const observationCurrencies = ['USD', 'BRL', 'JPY'].map((id) => ({
  id,
  label: id,
}));
const sourceEntries = ['manual', 'official', 'estimated'].map((id) => ({
  id,
  label: id,
}));

async function loadObservations() {
  try {
    const result = await api.reference.fxObservations();
    observations.value = result.items ?? [];
    fxFreshness.value = result.freshness ?? {};
  } catch (error) {
    observationError.value = error.message || 'Could not load FX observations.';
  }
}
onMounted(loadObservations);

function editObservation(item = null) {
  editingObservation.value = item;
  observationDraft.value = item
    ? {
        baseCurrency: item.baseCurrency ?? 'USD',
        currency: item.currency,
        date: item.date,
        rate: item.rate,
        source: item.source,
      }
    : {
        baseCurrency: 'USD',
        currency: 'BRL',
        date: '',
        rate: '',
        source: 'manual',
      };
  observationErrors.value = {};
  dialogOpen.value = true;
}
async function saveObservation() {
  const draft = observationDraft.value;
  observationErrors.value = {};
  if (draft.baseCurrency === draft.currency)
    observationErrors.value.currency = 'Choose two different currencies.';
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(draft.date) ||
    Number.isNaN(Date.parse(`${draft.date}T00:00:00Z`)) ||
    new Date(`${draft.date}T00:00:00Z`).toISOString().slice(0, 10) !==
      draft.date
  ) {
    observationErrors.value.date = 'Enter a valid date.';
  }
  if (!/^\d+\.\d{6}$/.test(draft.rate) || !(Number(draft.rate) > 0)) {
    observationErrors.value.rate =
      'Enter a positive rate with exactly 6 decimal places.';
  }
  if (Object.keys(observationErrors.value).length || observationSaving.value)
    return;
  observationSaving.value = true;
  try {
    const payload = { ...draft };
    if (
      payload.baseCurrency === 'USD' &&
      !editingObservation.value?.baseCurrency
    )
      delete payload.baseCurrency;
    if (editingObservation.value)
      await api.reference.updateFxObservation(
        editingObservation.value.id,
        payload,
      );
    else await api.reference.createFxObservation(payload);
    dialogOpen.value = false;
    await loadObservations();
  } catch (error) {
    for (const detail of error.details ?? [])
      observationErrors.value[detail.field] ??= detail.message;
    if (!error.details?.length) observationErrors.value.form = error.message;
  } finally {
    observationSaving.value = false;
  }
}
async function deleteObservation(item) {
  try {
    await api.reference.removeFxObservation(item.id);
    await loadObservations();
  } catch (error) {
    observationError.value = error.message || 'Could not delete observation.';
  }
}
async function runDatedPreview() {
  previewError.value = '';
  datedPreview.value = null;
  const amount = Number(previewAmount.value);
  if (
    !previewDate.value ||
    !Number.isFinite(amount) ||
    amount < 0 ||
    !/^\d+(?:\.\d{1,2})?$/.test(previewAmount.value)
  ) {
    previewError.value =
      'Enter a valid date and non-negative amount with at most 2 decimals.';
    return;
  }
  try {
    datedPreview.value = await api.reference.previewFxConversion({
      currency: 'BRL',
      date: previewDate.value,
      amountMinor: Math.round(amount * 100),
    });
  } catch (error) {
    previewError.value = error.message || 'Could not preview this conversion.';
  }
}

/**
 * Rounds a positive rational to the nearest integer, ties away from zero.
 *
 * @param {bigint} numerator
 * @param {bigint} denominator
 * @returns {number} the rounded quotient
 */
function roundHalfUp(numerator, denominator) {
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  return Number(remainder * 2n >= denominator ? quotient + 1n : quotient);
}

/**
 * @param {string} text decimal rate with at most 6 decimals
 * @returns {bigint} the rate scaled to 6 decimal digits
 */
function rateUnits(text) {
  const [whole, fraction = ''] = text.trim().split('.');
  return BigInt(`${whole}${fraction.padEnd(RATE_SCALE_DIGITS, '0')}`);
}

/**
 * Client-side validation shared by the save action and the preview.
 *
 * @param {string} text raw field value
 * @returns {string} the error message, empty when the rate is valid
 */
function validateRate(text) {
  const value = text.trim();
  if (!/^\d+(?:\.\d+)?$/.test(value)) {
    return 'Enter a positive number.';
  }
  const fraction = value.includes('.') ? value.split('.')[1] : '';
  if (fraction.length > RATE_SCALE_DIGITS) {
    return 'Use at most 6 decimal places.';
  }
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return 'Rate must be greater than 0.';
  }
  return '';
}

const units = computed(() => {
  if (validateRate(rateDraft.value) !== '') {
    return null;
  }
  return rateUnits(rateDraft.value);
});

/**
 * Both conversions of the live preview, in minor units: 1 USD to BRL and
 * R$ 100 to USD at the rate currently typed.
 */
const preview = computed(() => {
  if (units.value === null) {
    return null;
  }
  return {
    oneUsd: roundHalfUp(100n * units.value, RATE_SCALE),
    hundredBrl: roundHalfUp(10_000n * RATE_SCALE, units.value),
  };
});

/**
 * Changes the base currency and applies it to every aggregate immediately.
 *
 * @param {string} value USD or BRL
 * @returns {Promise<void>}
 */
async function changeCurrency(value) {
  if (!value || value === app.baseCurrency || savingCurrency.value) {
    return;
  }
  savingCurrency.value = true;
  try {
    await app.updateSettings({ currency: value });
    toast.success(`Base currency changed to ${value}.`);
  } catch (cause) {
    toast.error(cause.message);
  } finally {
    savingCurrency.value = false;
  }
}

/**
 * Validates the typed rate locally, then stores it through the API. The API
 * stays the final authority; its details are shown under the field.
 *
 * @returns {Promise<void>}
 */
async function saveRate(currency = 'BRL') {
  const setError = currency === 'JPY' ? yenRateError : rateError;
  rateError.value = validateRate(rateDraft.value);
  yenRateError.value = validateRate(yenRateDraft.value);
  if (rateError.value || yenRateError.value || savingRate.value) {
    return;
  }

  savingRate.value = true;
  try {
    await app.updateSettings({
      fxRates: {
        USD: 1,
        BRL: Number(rateDraft.value.trim()),
        JPY: Number(yenRateDraft.value.trim()),
      },
    });
    toast.success('Exchange rate saved.');
  } catch (cause) {
    toast.error(cause.message);
    const detail = (cause.details ?? []).find(
      (entry) => entry.field === 'fxRates',
    );
    setError.value = detail?.message ?? '';
  } finally {
    savingRate.value = false;
  }
}
</script>

<template>
  <section
    class="settings-section"
    data-settings-section="currency"
    :data-loading="savingCurrency || savingRate ? 'true' : undefined"
  >
    <Card
      title="Currency and rates"
      subtitle="Base currency of every total and the manual exchange rate"
    >
      <div class="section-form">
        <div class="field-block">
          <SelectInput
            :model-value="app.baseCurrency"
            :entries="CURRENCY_ENTRIES"
            label="Base currency"
            @update:model-value="changeCurrency"
          />
          <p class="field-hint">
            Every total, report and budget summary is shown in this currency.
          </p>
        </div>

        <div class="field-block">
          <label class="field-label" for="fx-brl-input">1 USD =</label>
          <div class="rate-control">
            <input
              id="fx-brl-input"
              v-model="rateDraft"
              class="rate-input numeric"
              type="text"
              inputmode="decimal"
              data-field="fx-brl"
              aria-describedby="fx-brl-hint"
              @keydown.enter.prevent="saveRate"
            />
            <span class="rate-suffix">BRL</span>
            <Button
              variant="primary"
              data-action="save-rate"
              :disabled="savingRate"
              @click="saveRate"
            >
              {{ savingRate ? 'Saving...' : 'Save rate' }}
            </Button>
          </div>
          <p id="fx-brl-hint" class="field-hint">
            Units of BRL per 1 USD, greater than 0 with at most 6 decimals.
          </p>
          <p v-if="rateError" class="field-error" role="alert">
            {{ rateError }}
          </p>
        </div>

        <div class="field-block">
          <label class="field-label" for="fx-jpy-input">1 USD =</label>
          <div class="rate-control">
            <input
              id="fx-jpy-input"
              v-model="yenRateDraft"
              class="rate-input numeric"
              type="text"
              inputmode="decimal"
              data-field="fx-jpy"
              aria-describedby="fx-jpy-hint"
              @keydown.enter.prevent="saveRate('JPY')"
            />
            <span class="rate-suffix">JPY</span>
            <Button
              variant="primary"
              data-action="save-jpy-rate"
              :disabled="savingRate"
              @click="saveRate('JPY')"
            >
              {{ savingRate ? 'Saving...' : 'Save rate' }}
            </Button>
          </div>
          <p id="fx-jpy-hint" class="field-hint">
            Units of JPY per 1 USD, greater than 0 with at most 6 decimals.
          </p>
          <p v-if="yenRateError" class="field-error" role="alert">
            {{ yenRateError }}
          </p>
        </div>

        <p class="rate-note">
          Gold never downloads exchange rates. Every aggregate is converted with
          the rate you enter here.
        </p>

        <div class="rate-preview" data-rate-preview>
          <span class="preview-label">Live preview</span>
          <template v-if="preview">
            <span data-preview="usd-to-brl" class="numeric">
              1 USD = {{ money(preview.oneUsd, 'BRL') }}
            </span>
            <span data-preview="brl-to-usd" class="numeric">
              R$ 100.00 = {{ money(preview.hundredBrl, 'USD') }}
            </span>
          </template>
          <span v-else class="muted">
            Enter a valid rate to preview the conversion.
          </span>
        </div>
      </div>
    </Card>
    <Card
      title="Dated FX observations"
      subtitle="Historical exchange rates and their freshness"
    >
      <div class="observation-toolbar">
        <div class="freshness" data-fx-freshness>
          Latest observation: {{ fxFreshness.latestObservationDate ?? 'None' }};
          as of {{ fxFreshness.asOf ?? 'unknown' }}.
          <strong :data-stale="fxFreshness.stale ? 'true' : 'false'">{{
            fxFreshness.stale ? 'Stale' : 'Fresh'
          }}</strong>
        </div>
        <Button
          variant="primary"
          data-action="add-fx-observation"
          @click="editObservation()"
        >
          Add observation
        </Button>
      </div>
      <p v-if="observationError" class="field-error" role="alert">
        {{ observationError }}
      </p>
      <p v-if="!observations.length && !observationError">
        No dated FX observations yet.
      </p>
      <table v-else class="observations">
        <thead>
          <tr>
            <th>Currency pair</th>
            <th>Date</th>
            <th>Rate</th>
            <th>Source</th>
            <th>Availability</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in observations" :key="item.id">
            <td>{{ item.baseCurrency ?? 'USD' }}/{{ item.currency }}</td>
            <td>{{ item.date }}</td>
            <td>{{ item.rate }}</td>
            <td>{{ item.source }}</td>
            <td>{{ fxFreshness.stale ? 'Stale' : 'Fresh' }}</td>
            <td>
              <Button
                size="sm"
                :data-edit-fx="item.id"
                @click="editObservation(item)"
              >
                Edit
              </Button>
              <Button
                size="sm"
                variant="danger"
                :data-delete-fx="item.id"
                @click="pendingDeletion = item"
              >
                Delete
              </Button>
            </td>
          </tr>
        </tbody>
      </table>
      <h3>Dated conversion preview</h3>
      <div class="preview-form">
        <DateInput v-model="previewDate" label="Observation date for preview" />
        <TextInput v-model="previewAmount" label="USD amount" />
        <Button data-action="dated-preview" @click="runDatedPreview">
          Preview conversion
        </Button>
      </div>
      <p v-if="previewError" class="field-error" role="alert">
        {{ previewError }}
      </p>
      <div v-if="datedPreview" class="rate-preview" data-dated-preview>
        <span>Converted: {{ money(datedPreview.convertedMinor, 'BRL') }}</span>
        <span
          >Rate: {{ datedPreview.rate }}; source:
          {{ datedPreview.source }}</span
        >
        <span
          >Observation date:
          {{ datedPreview.observationDate ?? 'Settings rate' }}</span
        >
        <strong>{{
          datedPreview.fallback
            ? 'Fallback to settings rate'
            : 'Historical observation'
        }}</strong>
        <span>Rounding: {{ datedPreview.rounding }}</span>
      </div>
    </Card>
    <Modal
      :open="Boolean(pendingDeletion)"
      title="Delete FX observation"
      @close="pendingDeletion = null"
    >
      <p>
        Deleting this observation can change historical reports and forecasts.
        Conversions will use an earlier observation or the current settings
        rate.
      </p>
      <template #footer>
        <Button @click="pendingDeletion = null">Cancel</Button>
        <Button
          variant="danger"
          data-confirm-delete-fx
          @click="
            deleteObservation(pendingDeletion);
            pendingDeletion = null;
          "
        >
          Delete observation
        </Button>
      </template>
    </Modal>
    <Modal
      :open="dialogOpen"
      :title="editingObservation ? 'Edit FX observation' : 'Add FX observation'"
      @close="dialogOpen = false"
    >
      <form
        id="fx-observation-form"
        class="observation-form"
        @submit.prevent="saveObservation"
      >
        <SelectInput
          v-model="observationDraft.baseCurrency"
          :entries="observationCurrencies"
          label="Base currency"
        />
        <SelectInput
          v-model="observationDraft.currency"
          :entries="observationCurrencies"
          label="Currency"
        />
        <DateInput v-model="observationDraft.date" label="Observation date" />
        <p v-if="observationErrors.date" class="field-error" role="alert">
          {{ observationErrors.date }}
        </p>
        <TextInput
          v-model="observationDraft.rate"
          :label="`Rate per 1 ${observationDraft.baseCurrency}`"
          :hint="`${observationDraft.currency} units per base currency, exactly 6 decimal places.`"
          :error="observationErrors.rate ?? ''"
        />
        <SelectInput
          v-model="observationDraft.source"
          :entries="sourceEntries"
          label="Source"
        />
        <p v-if="observationErrors.currency" class="field-error" role="alert">
          {{ observationErrors.currency }}
        </p>
        <p v-if="observationErrors.form" class="field-error" role="alert">
          {{ observationErrors.form }}
        </p>
      </form>
      <template #footer>
        <Button @click="dialogOpen = false">Cancel</Button>
        <Button
          type="submit"
          form="fx-observation-form"
          variant="primary"
          :disabled="observationSaving"
        >
          {{ observationSaving ? 'Saving...' : 'Save observation' }}
        </Button>
      </template>
    </Modal>
  </section>
</template>

<style scoped>
.section-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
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

.field-error {
  color: var(--danger);
  font-size: 12px;
}

.rate-control {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.rate-input {
  width: 140px;
}

.rate-suffix {
  color: var(--text-muted);
  font-weight: 600;
}

.rate-note {
  padding: var(--space-3);
  color: var(--text-muted);
  background: var(--surface-2);
  border-radius: var(--radius-s);
}

.rate-preview {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: var(--space-3);
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-s);
}

.preview-label {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.observation-toolbar,
.preview-form {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: end;
  margin-bottom: var(--space-3);
}
.freshness {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  margin-right: auto;
}
.observations {
  width: 100%;
  margin-bottom: var(--space-4);
  border-collapse: collapse;
  text-align: left;
}
.observations th,
.observations td {
  padding: var(--space-2);
  border-bottom: 1px solid var(--border);
}
.observation-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
</style>
