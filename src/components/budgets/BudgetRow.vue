<script setup>
import { computed, ref, watch } from 'vue';
import { useMoney } from '../../composables/useMoney.js';
import AmountInput from '../ui/AmountInput.vue';
import Badge from '../ui/Badge.vue';
import Button from '../ui/Button.vue';
import Icon from '../ui/Icon.vue';
import ProgressBar from '../ui/ProgressBar.vue';

/**
 * BudgetRow props.
 *
 * @typedef {Object} BudgetRowProps
 * @property {object} item evaluated budget returned by the budgets API
 * @property {string} [baseCurrency] base currency of the application
 * @property {string} [color] swatch color of the budget scope
 * @property {number} [elapsedFraction] elapsed share of the month, from 0 to 1
 */

/** @type {BudgetRowProps} */
const props = defineProps({
  item: { type: Object, required: true },
  baseCurrency: { type: String, default: 'USD' },
  color: { type: String, default: '' },
  elapsedFraction: { type: Number, default: 0 },
});

/**
 * Emits the new limit after Enter or blur, and row-level remove and move requests.
 *
 * @type {(event: 'save', payload: { id: string, amount: number }) => void
 *   | (event: 'remove'|'move', payload: string) => void}
 */
const emit = defineEmits(['save', 'remove', 'move']);

const STATUS = Object.freeze({
  ok: { label: 'Ok', tone: 'success', progress: 'accent' },
  warning: { label: 'Warning', tone: 'warning', progress: 'warning' },
  over: { label: 'Over', tone: 'danger', progress: 'danger' },
});

const { money } = useMoney();

const limit = ref(props.item.amount);
const lastRequested = ref(null);

watch(
  () => props.item.amount,
  (amount) => {
    limit.value = amount;
    lastRequested.value = null;
  },
);

const status = computed(() => STATUS[props.item.status] ?? STATUS.ok);

const showBase = computed(() => props.item.currency !== props.baseCurrency);

const progressPercent = computed(() =>
  Math.min(100, Math.max(0, Number(props.item.progress ?? 0) * 100)),
);

const markerPercent = computed(() =>
  Math.min(100, Math.max(0, Number(props.elapsedFraction ?? 0) * 100)),
);

/**
 * Emits the limit once per distinct value, when it is valid and changed.
 *
 * @returns {void}
 */
function requestSave() {
  const amount = limit.value;
  if (amount === null || amount === undefined || amount < 1) {
    return;
  }
  if (amount === props.item.amount || amount === lastRequested.value) {
    return;
  }
  lastRequested.value = amount;
  emit('save', { id: props.item.id, amount });
}

/**
 * Saves when the amount field itself loses focus; focus moves inside the row
 * (for example onto a row action) without committing.
 *
 * @param {FocusEvent} event native focusout event
 * @returns {void}
 */
function onFocusOut(event) {
  if (!event.target?.classList?.contains('amount-input')) {
    return;
  }
  const next = event.relatedTarget;
  if (next?.closest?.('.row-actions')) {
    return;
  }
  requestSave();
}
</script>

<template>
  <article
    class="budget-row"
    :data-scope="item.scopeType"
    :data-status="item.status"
  >
    <header class="row-header">
      <span class="row-name-wrap">
        <span
          v-if="color"
          class="row-dot"
          :style="{ backgroundColor: color }"
          aria-hidden="true"
        />
        <span class="row-name">{{ item.scopeName }}</span>
      </span>
      <Badge :tone="status.tone">{{ status.label }}</Badge>
    </header>

    <div class="row-body">
      <div
        class="row-limit"
        @keydown.enter="requestSave"
        @focusout="onFocusOut"
      >
        <AmountInput
          v-model="limit"
          :currency="item.currency"
          :label="`Limit for ${item.scopeName}`"
        />
        <span
          v-if="showBase"
          class="row-base muted numeric"
          :data-base-value="money(item.amountBase, baseCurrency)"
        >
          {{ money(item.amountBase, baseCurrency) }}
        </span>
      </div>

      <dl class="row-figures">
        <div class="figure">
          <dt>Spent</dt>
          <dd class="numeric">{{ money(item.spent, item.currency) }}</dd>
        </div>
        <div class="figure">
          <dt>Remaining</dt>
          <dd class="numeric">{{ money(item.remaining, item.currency) }}</dd>
        </div>
        <div class="figure">
          <dt>Daily</dt>
          <dd class="numeric">
            {{ money(item.dailyRemaining, item.currency) }}
          </dd>
        </div>
        <div class="figure">
          <dt>Last month</dt>
          <dd class="numeric muted">
            {{ money(item.previousSpent, item.currency) }}
          </dd>
        </div>
      </dl>

      <div class="row-actions">
        <Button
          variant="ghost"
          size="sm"
          :aria-label="`Move money from ${item.scopeName}`"
          @click="emit('move', item.id)"
        >
          Move
        </Button>
        <Button
          variant="ghost"
          size="sm"
          class="row-remove"
          :aria-label="`Remove budget for ${item.scopeName}`"
          @click="emit('remove', item.id)"
        >
          <Icon name="trash-2" :size="16" />
        </Button>
      </div>
    </div>

    <ProgressBar
      :value="progressPercent"
      :marker="markerPercent"
      :label="`${item.scopeName} progress`"
      :tone="status.progress"
    />
  </article>
</template>

<style scoped>
.budget-row {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3);
  border-radius: var(--radius-s);
}

.budget-row:hover {
  background: var(--surface-2);
}

.row-header {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;
}

.row-name-wrap {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
}

.row-dot {
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 50%;
}

.row-name {
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row-body {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: flex-start;
}

.row-limit {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  width: 160px;
}

.row-base {
  font-size: 12px;
}

.row-figures {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  gap: var(--space-3);
  margin: 0;
}

.figure {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 90px;
}

.figure dt {
  color: var(--text-muted);
  font-size: 12px;
}

.figure dd {
  margin: 0;
  font-weight: 600;
  white-space: nowrap;
}

.row-actions {
  display: flex;
  gap: var(--space-1);
  margin-left: auto;
}
</style>
