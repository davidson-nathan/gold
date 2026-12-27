<script setup>
defineProps({
  goals: { type: Array, default: () => [] },
  accounts: { type: Array, default: () => [] },
  fxRates: { type: Object, default: () => ({}) },
});
defineEmits(['changed']);
</script>

<template>
  <section aria-label="Monthly plan">
    <div class="plan-empty">
      <span class="plan-icon" aria-hidden="true">↗</span>
      <h3>Monthly plan is coming soon</h3>
      <p class="muted">
        A monthly view of your savings contributions and debt payments will be
        available here.
      </p>
    </div>
  </section>
</template>

<style scoped>
.plan-empty {
  padding: var(--space-5);
  text-align: center;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}

.plan-empty p {
  max-width: 32rem;
  margin: 0 auto;
}

.plan-icon {
  color: var(--accent);
  font-size: 24px;
}
</style>
