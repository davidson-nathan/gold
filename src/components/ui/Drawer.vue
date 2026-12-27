<script setup>
import { ref, useId } from 'vue';
import { useDialogFocus } from '../../composables/useDialogFocus.js';
import Icon from './Icon.vue';

/**
 * Drawer props.
 *
 * @typedef {Object} DrawerProps
 * @property {boolean} [open] renders the panel only while true
 * @property {string} [title] heading, also the accessible name
 * @property {string} [label] fallback accessible name when no title is given
 * @property {'left'|'right'} [side] edge the panel slides from
 */

/** @type {DrawerProps} */
const props = defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, default: '' },
  label: { type: String, default: 'Panel' },
  side: {
    type: String,
    default: 'right',
    validator: (value) => ['left', 'right'].includes(value),
  },
});

/**
 * Emits close when the user presses Escape or clicks the backdrop.
 *
 * @type {(event: 'close', payload: void) => void}
 */
const emit = defineEmits(['close']);

const titleId = `drawer-title-${useId()}`;
const panel = ref(null);
const { onKeydown } = useDialogFocus(
  () => props.open,
  panel,
  () => emit('close'),
);
</script>

<template>
  <div
    v-if="open"
    class="drawer-backdrop"
    @click.self="emit('close')"
    @keydown="onKeydown"
  >
    <div
      ref="panel"
      class="drawer-panel"
      :class="`drawer-${side}`"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="title ? titleId : undefined"
      :aria-label="title ? undefined : label"
      tabindex="-1"
    >
      <header class="drawer-header">
        <h2 v-if="title" :id="titleId">{{ title }}</h2>
        <slot name="header" />
        <button
          type="button"
          class="drawer-close"
          aria-label="Close panel"
          @click="emit('close')"
        >
          <Icon name="x" :size="16" />
        </button>
      </header>
      <div class="drawer-body">
        <slot />
      </div>
      <footer v-if="$slots.footer" class="drawer-footer">
        <slot name="footer" />
      </footer>
    </div>
  </div>
</template>

<style scoped>
.drawer-backdrop {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  background: color-mix(in srgb, var(--bg) 60%, transparent);
}

.drawer-panel {
  display: flex;
  flex-direction: column;
  width: min(420px, 100%);
  max-width: 100%;
  height: 100%;
  overflow: hidden;
  background: var(--surface);
  box-shadow: var(--shadow-md);
}

.drawer-panel:focus-visible {
  outline: none;
}

.drawer-right {
  margin-left: auto;
  border-left: 1px solid var(--border);
}

.drawer-left {
  margin-right: auto;
  border-right: 1px solid var(--border);
}

.drawer-header {
  display: flex;
  flex: none;
  gap: var(--space-3);
  align-items: center;
  justify-content: space-between;
  padding: var(--space-4) var(--space-5);
  border-bottom: 1px solid var(--border);
}

.drawer-close {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  color: var(--text-muted);
  border-radius: 999px;
  transition:
    color var(--transition-fast),
    background-color var(--transition-fast);
}

.drawer-close:hover {
  color: var(--text);
  background: var(--surface-2);
}

.drawer-close:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.drawer-body {
  flex: 1;
  min-height: 0;
  min-width: 0;
  padding: var(--space-5);
  overflow-y: auto;
}

.drawer-footer {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  gap: var(--space-2);
  justify-content: flex-end;
  padding: var(--space-3) var(--space-5);
  background: var(--surface-2);
  border-top: 1px solid var(--border);
}

@media (max-width: 600px) {
  .drawer-body,
  .drawer-header,
  .drawer-footer {
    padding: var(--space-3);
  }
}
</style>
