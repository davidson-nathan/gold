<script setup>
/**
 * Badge props.
 *
 * @typedef {Object} BadgeProps
 * @property {'neutral'|'success'|'warning'|'danger'|'info'} [tone]
 */

/** @type {BadgeProps} */
defineProps({
  tone: {
    type: String,
    default: 'neutral',
    validator: (value) =>
      ['neutral', 'success', 'warning', 'danger', 'info'].includes(value),
  },
});
</script>

<template>
  <span class="badge" :class="`badge-${tone}`">
    <slot />
  </span>
</template>

<style scoped>
.badge {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  padding: 2px var(--space-2);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
  border-radius: 999px;
}

.badge-neutral {
  color: var(--text-muted);
  background: var(--surface-2);
}

.badge-success {
  color: var(--income);
  background: color-mix(in srgb, var(--income) 14%, transparent);
}

.badge-warning {
  color: var(--warning);
  background: color-mix(in srgb, var(--warning) 14%, transparent);
}

.badge-danger {
  color: var(--danger);
  background: color-mix(in srgb, var(--danger) 14%, transparent);
}

.badge-info {
  color: var(--transfer);
  background: color-mix(in srgb, var(--transfer) 14%, transparent);
}
</style>
