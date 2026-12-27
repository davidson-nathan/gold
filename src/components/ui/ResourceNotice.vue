<script setup>
import Button from './Button.vue';
import Icon from './Icon.vue';

/**
 * Presents the loading or failure state of a local data request.
 *
 * @property {string} subject human-readable name of the resource
 * @property {boolean} loading whether a request is in progress
 * @property {Object|string|null} error request failure, if any
 * @property {boolean} hasData whether previously loaded data is available
 */
defineProps({
  subject: { type: String, required: true },
  loading: { type: Boolean, default: false },
  error: { type: [Object, String], default: null },
  hasData: { type: Boolean, default: false },
});
/** @type {(event: 'retry') => void} */
defineEmits(['retry']);
</script>

<template>
  <div v-if="error" class="resource-notice" role="alert" data-resource-error>
    <Icon name="circle-alert" :size="20" />
    <div>
      <strong>{{
        hasData ? `Could not refresh ${subject}` : `Unable to load ${subject}`
      }}</strong>
      <p>
        {{
          hasData
            ? 'Previously loaded data is shown. Try again to update it.'
            : 'The local data could not be retrieved. Try again.'
        }}
      </p>
    </div>
    <Button
      variant="secondary"
      size="sm"
      :disabled="loading"
      @click="$emit('retry')"
    >
      Retry
    </Button>
  </div>
  <p v-else-if="loading" class="resource-loading muted" role="status">
    {{ hasData ? `Refreshing ${subject}…` : `Loading ${subject}…` }}
  </p>
</template>

<style scoped>
.resource-notice {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-3);
  color: var(--text);
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}
.resource-notice p {
  color: var(--text-muted);
}
.resource-loading {
  padding: var(--space-3);
}
</style>
