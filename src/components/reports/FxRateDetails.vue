<script setup>
import { computed } from 'vue';

const props = defineProps({ values: { type: Array, default: () => [] } });
const rates = computed(() => {
  const unique = new Map();
  for (const value of props.values) {
    for (const rate of value?.fx?.rates ?? [])
      unique.set(JSON.stringify(rate), rate);
  }
  return [...unique.values()];
});
const fallback = computed(() => rates.value.some((rate) => rate.fallback));
</script>

<template>
  <details v-if="rates.length" class="fx-details">
    <summary>
      Exchange rates used
      <strong v-if="fallback">
        · Current settings used where history is missing</strong
      >
    </summary>
    <ul>
      <li v-for="(rate, index) in rates" :key="index">
        {{ rate.date }} · 1 {{ rate.from }} = {{ rate.value }} {{ rate.to }} ·
        {{ rate.source }}
        <span v-for="leg in rate.observations" :key="leg.currency">
          · {{ leg.currency }}: {{ leg.rate }} per
          {{ leg.baseCurrency ?? 'USD' }} ({{ leg.date ?? 'current settings' }})
        </span>
      </li>
    </ul>
  </details>
</template>

<style scoped>
.fx-details {
  margin-block: 0.75rem;
  color: var(--text-muted, inherit);
}
.fx-details summary {
  cursor: pointer;
}
.fx-details ul {
  max-height: 16rem;
  overflow: auto;
}
</style>
