<script setup>
import Icon from './Icon.vue';

/**
 * EmptyState props.
 *
 * @typedef {Object} EmptyStateProps
 * @property {string} [title]
 * @property {string} [description]
 * @property {string} [icon]
 */

/** @type {EmptyStateProps} */
defineProps({
  title: { type: String, default: 'Nothing here yet' },
  description: { type: String, default: '' },
  icon: { type: String, default: '' },
});
</script>

<template>
  <section class="empty-state">
    <span v-if="icon" class="empty-icon">
      <Icon :name="icon" :size="24" />
    </span>
    <h3 class="empty-title">{{ title }}</h3>
    <p v-if="description" class="empty-description">{{ description }}</p>
    <div v-if="$slots.action" class="empty-action">
      <slot name="action" />
    </div>
    <slot />
  </section>
</template>

<style scoped>
.empty-state {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  align-items: center;
  justify-content: center;
  padding: var(--space-7) var(--space-5);
  text-align: center;
  background: var(--surface);
  border: 1px dashed var(--border);
  border-radius: var(--radius-m);
}

.empty-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--space-8);
  height: var(--space-8);
  color: var(--text-muted);
  background: var(--surface-2);
  border-radius: 50%;
}

.empty-title {
  margin: 0;
}

.empty-description {
  max-width: 42ch;
  color: var(--text-muted);
}

.empty-action {
  display: flex;
  gap: var(--space-2);
  margin-top: var(--space-2);
}
</style>
