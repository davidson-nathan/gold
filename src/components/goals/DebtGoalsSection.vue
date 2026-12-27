<script setup>
import { watch } from 'vue';
import EmptyState from '../ui/EmptyState.vue';

const props = defineProps({
  accounts: { type: Array, default: () => [] },
  fxRates: { type: Object, default: () => ({}) },
  focusId: { type: String, default: null },
});
defineEmits(['changed']);

watch(
  () => props.focusId,
  (id) => {
    if (id) {
      [...document.querySelectorAll('[data-debt-goal-id]')]
        .find((element) => element.dataset.debtGoalId === id)
        ?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    }
  },
  { immediate: true },
);
</script>

<template>
  <section :data-debt-goal-id="focusId || undefined" aria-label="Debt goals">
    <EmptyState
      icon="credit-card"
      :title="focusId ? 'Debt goal selected' : 'Debt goals are coming soon'"
      :description="
        focusId
          ? `Debt goal ${focusId} will open here when debt goal tracking is available.`
          : 'Debt payoff tracking will be available here.'
      "
    />
  </section>
</template>
