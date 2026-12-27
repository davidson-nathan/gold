<script setup>
import { computed } from 'vue';
import ConfirmDialog from './ConfirmDialog.vue';
import Icon from './Icon.vue';
import {
  dismissToast,
  resolveConfirm,
  toastState,
} from '../../composables/useToast.js';

/**
 * ToastHost props.
 *
 * @typedef {Object} ToastHostProps
 * @property {string} [label] accessible name of the notification region
 */

/** @type {ToastHostProps} */
defineProps({
  label: { type: String, default: 'Notifications' },
});

const TOAST_ICONS = Object.freeze({
  success: 'circle-check',
  error: 'circle-alert',
  info: 'info',
});

const confirmOptions = computed(
  () => toastState.confirm ?? { title: '', message: '' },
);
</script>

<template>
  <div class="toast-layer">
    <div
      class="toast-host"
      role="region"
      :aria-label="label"
      aria-live="polite"
    >
      <div
        v-for="toast in toastState.toasts"
        :key="toast.id"
        class="toast"
        :class="`toast-${toast.type}`"
        role="status"
      >
        <Icon :name="TOAST_ICONS[toast.type] ?? 'info'" :size="16" />
        <span class="toast-message">{{ toast.message }}</span>
        <button
          v-if="toast.action"
          type="button"
          class="toast-undo"
          @click="
            dismissToast(toast.id);
            toast.action.run();
          "
        >
          {{ toast.action.label }}
        </button>
        <button
          type="button"
          class="toast-dismiss"
          aria-label="Dismiss notification"
          @click="dismissToast(toast.id)"
        >
          <Icon name="x" :size="16" />
        </button>
      </div>
    </div>
    <ConfirmDialog
      data-dialog="confirm"
      :open="toastState.confirm !== null"
      :title="confirmOptions.title"
      :message="confirmOptions.message"
      :confirm-label="confirmOptions.confirmLabel"
      :cancel-label="confirmOptions.cancelLabel"
      :danger="confirmOptions.danger"
      @confirm="resolveConfirm(true)"
      @cancel="resolveConfirm(false)"
    />
  </div>
</template>

<style scoped>
.toast-host {
  position: fixed;
  right: var(--space-4);
  bottom: var(--space-4);
  z-index: 200;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  width: min(360px, calc(100% - 2 * var(--space-4)));
  pointer-events: none;
}

.toast {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  padding: var(--space-3) var(--space-4);
  color: var(--text);
  pointer-events: auto;
  background: var(--surface);
  border: 1px solid var(--border);
  border-left-width: 3px;
  border-radius: var(--radius-s);
  box-shadow: var(--shadow-md);
}

.toast-success {
  border-left-color: var(--income);
}

.toast-error {
  border-left-color: var(--danger);
}

.toast-info {
  border-left-color: var(--transfer);
}

.toast-message {
  flex: 1;
}

.toast-undo {
  color: var(--accent);
  text-decoration: underline;
}

.toast-dismiss {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  color: var(--text-muted);
  border-radius: 999px;
  transition:
    color var(--transition-fast),
    background-color var(--transition-fast);
}

.toast-dismiss:hover {
  color: var(--text);
  background: var(--surface-2);
}

.toast-dismiss:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
</style>
