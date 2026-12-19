<script setup>
import { computed } from 'vue';
import { useAppStore } from '../../stores/app.js';
import { useMoney } from '../../composables/useMoney.js';
import { daysInMonth } from '../../lib/date.js';

const props = defineProps({
  month: { type: String, required: true },
  days: { type: Array, default: () => [] },
  currency: { type: String, default: 'USD' },
  firstDayOfWeek: { type: Number, default: 0 },
});

const emit = defineEmits(['select-day']);
const app = useAppStore();
const { money, signed } = useMoney();

const dayCount = computed(() => daysInMonth(props.month));
const leadingBlanks = computed(() => {
  const [year, month] = props.month.split('-').map(Number);
  return (
    (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() -
      props.firstDayOfWeek +
      7) %
    7
  );
});
const weekDays = computed(() => {
  const locale = app.locale || 'en-US';
  return Array.from({ length: 7 }, (_, index) => {
    const weekday = (props.firstDayOfWeek + index) % 7;
    const date = new Date(Date.UTC(2023, 0, 1 + weekday));
    return new Intl.DateTimeFormat(locale, {
      weekday: 'short',
      timeZone: 'UTC',
    }).format(date);
  });
});
const dayMap = computed(
  () => new Map(props.days.map((day) => [Number(day.date.slice(-2)), day])),
);

function signedAmount(item) {
  // Transfer amounts represent the source debit; the API supplies net balance separately.
  const amount = item.type === 'income' ? item.amount : -item.amount;
  return signed(amount, item.currency);
}

function netAmount(items) {
  return items.reduce(
    (total, item) =>
      total + (item.type === 'income' ? item.amount : -item.amount),
    0,
  );
}
</script>

<template>
  <div class="month-grid" role="grid" :aria-label="`Calendar for ${month}`">
    <div class="weekdays" role="row">
      <div
        v-for="weekday in weekDays"
        :key="weekday"
        class="weekday"
        role="columnheader"
      >
        {{ weekday }}
      </div>
    </div>
    <div class="days" role="rowgroup">
      <span
        v-for="blank in leadingBlanks"
        :key="`blank-${blank}`"
        class="day-blank"
        aria-hidden="true"
      />
      <button
        v-for="number in dayCount"
        :key="number"
        type="button"
        class="day-cell"
        :class="{ 'has-items': (dayMap.get(number)?.items.length ?? 0) > 0 }"
        :data-calendar-day="number"
        :aria-label="`${month}-${String(number).padStart(2, '0')}, ${dayMap.get(number)?.items.length ?? 0} occurrences`"
        @click="
          emit(
            'select-day',
            dayMap.get(number) ?? {
              date: `${month}-${String(number).padStart(2, '0')}`,
              items: [],
              expectedBalance: null,
            },
          )
        "
      >
        <span class="day-number">{{ number }}</span>
        <template v-if="dayMap.has(number)">
          <span class="occurrence-count">
            {{ dayMap.get(number).items.length }}
            {{ dayMap.get(number).items.length === 1 ? 'item' : 'items' }}
          </span>
          <span
            v-if="dayMap.get(number).items.length"
            class="net-amount"
            :class="{
              positive: netAmount(dayMap.get(number).items) > 0,
              negative: netAmount(dayMap.get(number).items) < 0,
            }"
          >
            {{ signed(netAmount(dayMap.get(number).items), currency) }}
          </span>
          <span
            v-if="dayMap.get(number).expectedBalance !== null"
            class="balance"
          >
            {{ money(dayMap.get(number).expectedBalance, currency) }}
          </span>
        </template>
      </button>
    </div>
  </div>
</template>

<style scoped>
.month-grid {
  overflow: hidden;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}

.weekdays,
.days {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
}

.weekdays {
  background: var(--surface-2);
  border-bottom: 1px solid var(--border);
}

.weekday {
  padding: var(--space-2);
  color: var(--text-muted);
  font-size: 11px;
  font-weight: 700;
  text-align: center;
  text-transform: uppercase;
  letter-spacing: 0.06em;
}

.days {
  grid-auto-rows: minmax(112px, auto);
}

.day-blank,
.day-cell {
  min-width: 0;
  border-right: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
}

.day-cell {
  display: flex;
  flex-direction: column;
  gap: 5px;
  align-items: flex-start;
  padding: var(--space-2);
  color: var(--text);
  text-align: left;
  background: var(--surface);
  transition: background-color var(--transition-fast);
}

.day-cell:hover,
.day-cell:focus-visible {
  background: var(--surface-2);
}

.day-cell:focus-visible {
  position: relative;
  z-index: 1;
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}

.day-number {
  font-size: 13px;
  font-weight: 700;
}

.occurrence-count,
.balance {
  color: var(--text-muted);
  font-size: 11px;
}

.net-amount {
  font-size: 12px;
  font-weight: 700;
}

.positive {
  color: var(--success);
}

.negative {
  color: var(--danger);
}

@media (max-width: 720px) {
  .days {
    grid-auto-rows: minmax(78px, auto);
  }

  .day-cell {
    gap: 3px;
    padding: 5px 3px;
  }

  .occurrence-count,
  .balance {
    font-size: 9px;
  }

  .net-amount {
    font-size: 10px;
  }
}
</style>
