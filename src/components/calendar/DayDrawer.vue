<script setup>
import { computed } from 'vue';
import { useMoney } from '../../composables/useMoney.js';
import { useDate } from '../../composables/useDate.js';
import Drawer from '../ui/Drawer.vue';

const props = defineProps({
  open: { type: Boolean, default: false },
  day: { type: Object, default: null },
  currency: { type: String, default: 'USD' },
});

const emit = defineEmits(['close']);
const { money, signed } = useMoney();
const { formatDate } = useDate();
const title = computed(() =>
  props.day ? formatDate(props.day.date) : 'Day details',
);

function amountFor(item) {
  return signed(
    item.type === 'income' ? item.amount : -item.amount,
    item.currency,
  );
}
</script>

<template>
  <Drawer :open="open" :title="title" @close="emit('close')">
    <div v-if="day" class="day-details">
      <section class="balance-summary" aria-label="Expected balance">
        <span class="muted">Expected balance</span>
        <strong>{{ money(day.expectedBalance ?? 0, currency) }}</strong>
      </section>
      <p v-if="!day.items.length" class="muted empty-day">
        No expected occurrences on this day.
      </p>
      <ul v-else class="occurrence-list" aria-label="Occurrences">
        <li v-for="(item, index) in day.items" :key="`${item.ruleId}-${index}`">
          <div>
            <RouterLink
              v-if="item.goalId"
              :to="{ path: '/goals', query: { focus: item.goalId } }"
              @click="emit('close')"
              >{{ item.name }}</RouterLink
            >
            <RouterLink
              v-else-if="item.agreementId"
              :to="{ path: '/cards', query: { installment: item.agreementId } }"
              @click="emit('close')"
              >{{ item.name }}</RouterLink
            >
            <strong v-else>{{ item.name }}</strong>
            <span class="type-label"
              >{{ item.type }} {{ item.status ?? '' }}</span
            >
          </div>
          <span
            class="amount"
            :class="item.type === 'income' ? 'income' : 'outflow'"
          >
            {{ amountFor(item) }}
          </span>
        </li>
      </ul>
    </div>
  </Drawer>
</template>

<style scoped>
.day-details {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.balance-summary {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: var(--space-4);
  background: var(--surface-2);
  border-radius: var(--radius-m);
}

.balance-summary strong {
  font-size: 20px;
}

.muted,
.type-label {
  color: var(--text-muted);
  font-size: 12px;
}

.empty-day {
  margin: 0;
}

.occurrence-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: 0;
  margin: 0;
  list-style: none;
}

.occurrence-list li,
.occurrence-list li > div {
  display: flex;
}

.occurrence-list li {
  gap: var(--space-3);
  align-items: center;
  justify-content: space-between;
  padding: var(--space-3) 0;
  border-bottom: 1px solid var(--border);
}

.occurrence-list li > div {
  flex-direction: column;
  gap: var(--space-1);
}

.amount {
  font-weight: 700;
  white-space: nowrap;
}

.income {
  color: var(--success);
}

.outflow {
  color: var(--danger);
}
</style>
