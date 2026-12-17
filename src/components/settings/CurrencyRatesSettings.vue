<script setup>
import { computed, ref } from 'vue';
import { useAppStore } from '../../stores/app.js';
import { useMoney } from '../../composables/useMoney.js';
import { useToast } from '../../composables/useToast.js';
import Button from '../ui/Button.vue';
import Card from '../ui/Card.vue';
import SelectInput from '../ui/SelectInput.vue';

const RATE_SCALE_DIGITS = 6;
const RATE_SCALE = 1_000_000n;

const CURRENCY_ENTRIES = Object.freeze([
  { id: 'USD', label: 'USD ($)' },
  { id: 'BRL', label: 'BRL (R$)' },
]);

const app = useAppStore();
const { money } = useMoney();
const { toast } = useToast();

const rateDraft = ref(String(app.fxRates?.BRL ?? 5.4));
const rateError = ref('');
const savingCurrency = ref(false);
const savingRate = ref(false);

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
async function saveRate() {
  rateError.value = validateRate(rateDraft.value);
  if (rateError.value || savingRate.value) {
    return;
  }

  savingRate.value = true;
  try {
    await app.updateSettings({
      fxRates: { USD: 1, BRL: Number(rateDraft.value.trim()) },
    });
    toast.success('Exchange rate saved.');
  } catch (cause) {
    toast.error(cause.message);
    const detail = (cause.details ?? []).find(
      (entry) => entry.field === 'fxRates',
    );
    rateError.value = detail?.message ?? '';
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
</style>
