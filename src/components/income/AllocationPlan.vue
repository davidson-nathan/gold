<script setup>
import { computed, ref, watch } from 'vue';
import api from '../../api/index.js';
import { useAppStore } from '../../stores/app.js';
import { useMoney } from '../../composables/useMoney.js';
import { useToast } from '../../composables/useToast.js';
import BarChart from '../charts/BarChart.vue';
import AmountInput from '../ui/AmountInput.vue';
import Button from '../ui/Button.vue';
import Icon from '../ui/Icon.vue';
import Modal from '../ui/Modal.vue';
import SelectInput from '../ui/SelectInput.vue';
import TextInput from '../ui/TextInput.vue';

/**
 * AllocationPlan props.
 *
 * @typedef {Object} AllocationPlanProps
 * @property {boolean} [open] renders the dialog only while true
 * @property {object|null} [rule] income rule whose buckets are edited
 * @property {string} [paycheckDate] date of the latest paycheck, used by
 *   Apply allocation
 */

/** @type {AllocationPlanProps} */
const props = defineProps({
  open: { type: Boolean, default: false },
  rule: { type: Object, default: null },
  paycheckDate: { type: String, default: '' },
});

/**
 * Emits close when dismissed, saved after the plan was stored, and applied
 * after the server funded the goal buckets.
 *
 * @type {(event: 'close', payload?: void) => void
 *   | (event: 'saved', payload: object) => void
 *   | (event: 'applied', payload: object) => void}
 */
const emit = defineEmits(['close', 'saved', 'applied']);

const MODE_ENTRIES = Object.freeze([
  { id: 'percent', label: 'Percent' },
  { id: 'fixed', label: 'Fixed' },
]);

const SWATCHES = Object.freeze([
  'var(--accent)',
  'var(--income)',
  'var(--expense)',
  'var(--transfer)',
]);

const app = useAppStore();
const { money } = useMoney();
const { toast } = useToast();

const buckets = ref([]);
const goals = ref([]);
const goalsLoading = ref(false);
const saving = ref(false);
const applying = ref(false);
const errors = ref({ percent: '', exceeds: '', general: '' });

const amount = computed(() => props.rule?.amount ?? 0);
const currency = computed(() => props.rule?.currency ?? 'USD');

const goalEntries = computed(() =>
  goals.value
    .filter((goal) => !goal.archived)
    .map((goal) => ({
      id: goal.id,
      label: `${goal.name} (${goal.currency})`,
    })),
);

const split = computed(() => splitAllocations(buckets.value, amount.value));

const previewById = computed(() => {
  const map = new Map();
  for (const bucket of split.value.buckets) {
    map.set(bucket.id, bucket.amount);
  }
  return map;
});

const chartSeries = computed(() =>
  split.value.buckets
    .filter((bucket) => bucket.amount > 0)
    .map((bucket) => {
      const goal = goalById(bucket.goalId);
      return {
        name: bucket.label || 'Bucket',
        values: [bucket.amount],
        ...(goal?.color ? { color: goal.color } : {}),
      };
    }),
);

const percentTotal = computed(() =>
  buckets.value
    .filter((bucket) => bucket.mode === 'percent')
    .reduce((sum, bucket) => sum + (Number(bucket.value) || 0), 0),
);

const percentError = computed(() =>
  percentTotal.value > 100
    ? `Percent buckets must sum to at most 100 (currently ${percentTotal.value}).`
    : '',
);

const busy = computed(
  () => goalsLoading.value || saving.value || applying.value,
);

/**
 * @returns {string} a UUID v4 for a new allocation bucket
 */
function newId() {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const random = Math.floor(Math.random() * 16);
    const value = char === 'x' ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });
}

/**
 * @param {string|null} goalId goal id of a bucket
 * @returns {object|null} the matching goal
 */
function goalById(goalId) {
  if (!goalId) {
    return null;
  }
  return goals.value.find((goal) => goal.id === goalId) ?? null;
}

/**
 * Exact non-negative decimal fraction as BigInt parts, mirroring the server
 * split so percent shares never drift with binary floating point.
 *
 * @param {number|string} value allocation value
 * @returns {{ numerator: bigint, denominator: bigint }} scaled fraction
 */
function decimalFraction(value) {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(String(value));
  if (!match) {
    return { numerator: 0n, denominator: 1n };
  }
  const fraction = match[2] ?? '';
  return {
    numerator: BigInt(`${match[1]}${fraction}`),
    denominator: 10n ** BigInt(fraction.length),
  };
}

/**
 * Resolves buckets against an amount: percent buckets first with the largest
 * remainder rounding, then fixed buckets, every part capped by what is still
 * unallocated.
 *
 * @param {Array<object>} allocations buckets with mode and value
 * @param {number} totalAmount paycheck in minor units
 * @returns {{ total: number, buckets: Array<object> }} resolved buckets
 */
function splitAllocations(allocations, totalAmount) {
  const percents = allocations.filter((bucket) => bucket.mode === 'percent');
  const fixed = allocations.filter((bucket) => bucket.mode !== 'percent');
  const total = BigInt(Math.max(0, Math.trunc(totalAmount) || 0));

  const fractions = percents.map((bucket) => decimalFraction(bucket.value));
  const scale = fractions.reduce(
    (max, fraction) =>
      fraction.denominator > max ? fraction.denominator : max,
    1n,
  );
  const numerators = fractions.map(
    (fraction) => fraction.numerator * (scale / fraction.denominator),
  );
  const denominator = scale * 100n;

  const exact = numerators.map((numerator) => {
    const product = total * numerator;
    return { floor: product / denominator, remainder: product % denominator };
  });
  const shares = exact.map((item) => item.floor);
  const percentTotalNumerator = numerators.reduce(
    (sum, numerator) => sum + numerator,
    0n,
  );
  const target = (total * percentTotalNumerator) / denominator;
  const leftover = Number(
    target - shares.reduce((sum, share) => sum + share, 0n),
  );

  const order = exact
    .map((item, index) => ({ index, remainder: item.remainder }))
    .sort((left, right) => {
      if (left.remainder !== right.remainder) {
        return left.remainder > right.remainder ? -1 : 1;
      }
      return left.index - right.index;
    });

  for (let index = 0; index < leftover; index += 1) {
    shares[order[index % order.length].index] += 1n;
  }

  const parts = [
    ...percents.map((bucket, index) => ({
      bucket,
      amount: Number(shares[index]),
    })),
    ...fixed.map((bucket) => ({
      bucket,
      amount: Math.max(0, Math.round(Number(bucket.value) || 0)),
    })),
  ];

  let remaining = total;
  const resolved = parts.map(({ bucket, amount: part }) => {
    const requested = BigInt(Math.max(0, part));
    const value = requested < remaining ? requested : remaining;
    remaining -= value;
    return {
      id: bucket.id,
      label: bucket.label,
      mode: bucket.mode,
      value: bucket.value,
      goalId: bucket.goalId || null,
      amount: Number(value),
    };
  });

  return {
    total: resolved.reduce((sum, bucket) => sum + bucket.amount, 0),
    buckets: resolved,
  };
}

/**
 * @param {number} index bucket index
 * @param {string|null} goalId linked goal
 * @returns {string} swatch color
 */
function swatch(index, goalId) {
  return goalById(goalId)?.color ?? SWATCHES[index % SWATCHES.length];
}

async function loadGoals() {
  goalsLoading.value = true;
  try {
    const response = await api.goals.list();
    goals.value = response?.items ?? [];
  } catch (cause) {
    toast.error(cause.message);
  } finally {
    goalsLoading.value = false;
  }
}

/**
 * Copies the edited rule's buckets and loads the active goals.
 *
 * @returns {void}
 */
function reset() {
  const rule = props.rule;
  buckets.value = (rule?.allocations ?? []).map((bucket) => ({
    id: bucket.id ?? newId(),
    label: bucket.label ?? 'Bucket',
    mode: bucket.mode === 'fixed' ? 'fixed' : 'percent',
    value: Number(bucket.value) || 0,
    goalId: bucket.goalId ?? '',
  }));
  errors.value = { percent: '', exceeds: '', general: '' };
  loadGoals();
}

watch(
  [() => props.open, () => props.rule],
  ([open]) => {
    if (open && props.rule) {
      reset();
    }
  },
  { immediate: true },
);

/**
 * Adds one empty percent bucket.
 *
 * @returns {void}
 */
function addBucket() {
  const index = buckets.value.length + 1;
  buckets.value.push({
    id: newId(),
    label: `Bucket ${index}`,
    mode: 'percent',
    value: 0,
    goalId: '',
  });
}

/**
 * @param {number} index bucket index
 * @returns {void}
 */
function removeBucket(index) {
  buckets.value.splice(index, 1);
}

/**
 * @returns {Array<{ id: string, label: string, mode: string, value: number, goalId: string|null }>} request buckets
 */
function cleanBuckets() {
  return buckets.value.map((bucket, index) => ({
    id: bucket.id,
    label: (bucket.label || '').trim() || `Bucket ${index + 1}`,
    mode: bucket.mode,
    value: Number(bucket.value) || 0,
    goalId: bucket.goalId || null,
  }));
}

/**
 * Reads the allocation error details of an API failure into the inline
 * messages.
 *
 * @param {object} cause thrown API error
 * @returns {boolean} whether the error was handled inline
 */
function handleError(cause) {
  const details = Array.isArray(cause.details) ? cause.details : [];
  const messages = details.map((detail) => String(detail.message ?? ''));
  if (
    messages.some((message) => message.startsWith('ALLOCATION_EXCEEDS_AMOUNT'))
  ) {
    errors.value.exceeds =
      'The allocation exceeds the paycheck amount. Lower a bucket or the paycheck.';
    return true;
  }
  const percentMessage = messages.find((message) =>
    message.toLowerCase().includes('percent'),
  );
  if (percentMessage) {
    errors.value.percent = percentMessage;
    return true;
  }
  const generalMessage = messages.find((message) => message.length > 0);
  if (generalMessage) {
    errors.value.general = generalMessage;
    return true;
  }
  return false;
}

/**
 * Stores the edited buckets through the recurring update endpoint.
 *
 * @returns {Promise<void>}
 */
async function save() {
  if (saving.value || !props.rule) {
    return;
  }
  errors.value = { percent: '', exceeds: '', general: '' };
  if (percentError.value) {
    errors.value.percent = percentError.value;
    return;
  }

  saving.value = true;
  try {
    const updated = await api.recurring.update(props.rule.id, {
      allocations: cleanBuckets(),
    });
    toast.success('Allocation plan saved.');
    emit('saved', updated);
  } catch (cause) {
    if (!handleError(cause)) {
      toast.error(cause.message);
    }
  } finally {
    saving.value = false;
  }
}

/**
 * Posts the latest paycheck and funds the goal buckets.
 *
 * @returns {Promise<void>}
 */
async function apply() {
  if (applying.value || !props.rule || !props.paycheckDate) {
    return;
  }
  errors.value = { percent: '', exceeds: '', general: '' };
  if (percentError.value) {
    errors.value.percent = percentError.value;
    return;
  }

  applying.value = true;
  try {
    const result = await api.recurring.applyAllocations(props.rule.id, {
      date: props.paycheckDate,
    });
    const count = result?.contributionIds?.length ?? 0;
    toast.success(
      count === 1
        ? 'Allocation applied: 1 goal contribution funded.'
        : `Allocation applied: ${count} goal contributions funded.`,
    );
    emit('applied', result);
  } catch (cause) {
    if (!handleError(cause)) {
      toast.error(cause.message);
    }
  } finally {
    applying.value = false;
  }
}
</script>

<template>
  <Modal :open="open" title="Allocation plan" size="lg" @close="emit('close')">
    <div
      class="allocation-plan"
      :data-loading="busy ? 'true' : undefined"
      data-allocation-plan
    >
      <p class="plan-summary muted">
        Paycheck
        <span class="numeric">{{ money(amount, currency) }}</span>
        on
        <span class="numeric">{{ paycheckDate || 'no date' }}</span>
      </p>

      <section class="preview" data-allocation-preview>
        <div class="preview-head">
          <h3 class="preview-title">Split preview</h3>
          <span class="muted numeric">
            {{ money(split.total, currency) }} of
            {{ money(amount, currency) }}
          </span>
        </div>
        <BarChart
          v-if="chartSeries.length"
          :categories="['Paycheck']"
          :series="chartSeries"
          stacked
          height="160px"
          :currency="currency"
          :locale="app.locale"
          label="Allocation split preview"
        />
        <p v-else class="muted">
          Add a bucket to preview how the paycheck splits.
        </p>
        <ul v-if="split.buckets.length" class="preview-legend">
          <li
            v-for="(bucket, index) in split.buckets"
            :key="bucket.id"
            :data-preview-bucket="bucket.id"
          >
            <span
              class="swatch"
              :style="{ background: swatch(index, bucket.goalId) }"
              aria-hidden="true"
            />
            <span class="legend-label">{{ bucket.label || 'Bucket' }}</span>
            <span class="numeric">{{ money(bucket.amount, currency) }}</span>
          </li>
        </ul>
      </section>

      <div class="bucket-list">
        <fieldset
          v-for="(bucket, index) in buckets"
          :key="bucket.id"
          class="bucket"
        >
          <legend class="sr-only">Bucket {{ index + 1 }}</legend>
          <div class="bucket-grid">
            <TextInput
              :model-value="bucket.label"
              :label="`Bucket ${index + 1} label`"
              @update:model-value="bucket.label = $event"
            />
            <SelectInput
              :model-value="bucket.mode"
              :entries="MODE_ENTRIES"
              :label="`Bucket ${index + 1} mode`"
              @update:model-value="bucket.mode = $event"
            />
            <AmountInput
              v-if="bucket.mode === 'fixed'"
              :model-value="bucket.value || null"
              :currency="currency"
              :label="`Bucket ${index + 1} amount`"
              @update:model-value="bucket.value = $event ?? 0"
            />
            <TextInput
              v-else
              :model-value="String(bucket.value)"
              type="number"
              :label="`Bucket ${index + 1} percent`"
              @update:model-value="bucket.value = Number($event)"
            />
            <SelectInput
              :model-value="bucket.goalId"
              :entries="goalEntries"
              :label="`Bucket ${index + 1} goal`"
              placeholder="No goal"
              :disabled="goalsLoading"
              @update:model-value="bucket.goalId = $event"
            />
            <Button
              variant="ghost"
              size="sm"
              :aria-label="`Remove bucket ${index + 1}`"
              @click="removeBucket(index)"
            >
              <Icon name="trash-2" :size="16" />
            </Button>
          </div>
          <p class="bucket-share muted numeric">
            Preview:
            {{ money(previewById.get(bucket.id) ?? 0, currency) }}
          </p>
        </fieldset>
        <p v-if="buckets.length === 0" class="muted">
          No buckets yet. Add one to plan the paycheck.
        </p>
      </div>

      <Button variant="secondary" size="sm" @click="addBucket">
        <Icon name="plus" :size="16" />
        Add bucket
      </Button>

      <p v-if="percentError" class="field-error" role="alert">
        {{ percentError }}
      </p>
      <p v-else-if="errors.percent" class="field-error" role="alert">
        {{ errors.percent }}
      </p>
      <p v-if="errors.exceeds" class="field-error" role="alert">
        {{ errors.exceeds }}
      </p>
      <p v-if="errors.general" class="field-error" role="alert">
        {{ errors.general }}
      </p>
    </div>

    <template #footer>
      <Button variant="ghost" @click="emit('close')">Close</Button>
      <Button variant="secondary" :disabled="busy" @click="save">
        {{ saving ? 'Saving...' : 'Save plan' }}
      </Button>
      <Button
        variant="primary"
        :disabled="busy || !paycheckDate"
        @click="apply"
      >
        {{ applying ? 'Applying...' : 'Apply allocation' }}
      </Button>
    </template>
  </Modal>
</template>

<style scoped>
.allocation-plan {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.plan-summary {
  font-size: 12px;
}

.preview {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  background: var(--surface-2);
  border-radius: var(--radius-s);
}

.preview-head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: baseline;
  justify-content: space-between;
}

.preview-title {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.preview-legend {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  padding: 0;
  margin: 0;
  font-size: 12px;
  list-style: none;
}

.preview-legend li {
  display: inline-flex;
  gap: var(--space-2);
  align-items: center;
}

.swatch {
  width: 10px;
  height: 10px;
  border-radius: 50%;
}

.legend-label {
  color: var(--text-muted);
}

.bucket-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.bucket {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: var(--space-3);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-s);
}

.bucket-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr));
  gap: var(--space-2);
  align-items: end;
}

.bucket-share {
  font-size: 12px;
}

.field-error {
  color: var(--danger);
  font-size: 12px;
}
</style>
