<script setup>
import Icon from './Icon.vue';

/**
 * StatCard props.
 *
 * @typedef {Object} StatCardProps
 * @property {string} [label]
 * @property {string|number} [value]
 * @property {string} [hint]
 * @property {'neutral'|'up'|'down'|'warning'} [tone]
 * @property {string} [icon]
 */

/** @type {StatCardProps} */
defineProps({
  label: { type: String, default: '' },
  value: { type: [String, Number], default: '' },
  hint: { type: String, default: '' },
  tone: {
    type: String,
    default: 'neutral',
    validator: (value) => ['neutral', 'up', 'down', 'warning'].includes(value),
  },
  icon: { type: String, default: '' },
});
</script>

<template>
  <article class="stat-card" :class="`stat-card-${tone}`">
    <div class="stat-heading">
      <Icon v-if="icon" :name="icon" :size="16" />
      <span class="stat-label">{{ label }}</span>
    </div>
    <p class="stat-value numeric">{{ value }}</p>
    <p v-if="hint" class="stat-hint">{{ hint }}</p>
    <slot name="footer" />
  </article>
</template>

<style scoped>
.stat-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
  overflow-wrap: anywhere;
  padding: var(--space-4);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}

.stat-heading {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  color: var(--text-muted);
}

.stat-label {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.stat-value {
  font-size: var(--font-size-stat);
  font-weight: 600;
  line-height: 1.2;
}

.stat-hint {
  color: var(--text-muted);
  font-size: 12px;
}

.stat-card-up .stat-hint {
  color: var(--income);
}

.stat-card-down .stat-hint {
  color: var(--expense);
}

.stat-card-warning .stat-hint {
  color: var(--warning);
}
</style>
