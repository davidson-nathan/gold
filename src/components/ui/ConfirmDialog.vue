<script setup>
import Modal from './Modal.vue';
import Button from './Button.vue';

/**
 * ConfirmDialog props.
 *
 * @typedef {Object} ConfirmDialogProps
 * @property {boolean} [open] renders the dialog only while true
 * @property {string} [title] dialog heading
 * @property {string} [message] explanatory text
 * @property {string} [confirmLabel] confirm button text
 * @property {string} [cancelLabel] cancel button text
 * @property {boolean} [danger] styles the confirm button as destructive
 */

/** @type {ConfirmDialogProps} */
defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, default: '' },
  message: { type: String, default: '' },
  confirmLabel: { type: String, default: 'Confirm' },
  cancelLabel: { type: String, default: 'Cancel' },
  danger: { type: Boolean, default: false },
});

/**
 * Emits confirm or cancel when the matching button is pressed. Escape and a
 * backdrop click count as cancel.
 *
 * @type {(event: 'confirm'|'cancel', payload: void) => void}
 */
const emit = defineEmits(['confirm', 'cancel']);
</script>

<template>
  <Modal
    :open="open"
    :title="title"
    :label="title || 'Confirm'"
    size="sm"
    data-dialog="confirm"
    @close="emit('cancel')"
  >
    <p v-if="message" class="confirm-message">{{ message }}</p>
    <slot />
    <template #footer>
      <Button
        class="confirm-cancel"
        variant="secondary"
        @click="emit('cancel')"
      >
        {{ cancelLabel }}
      </Button>
      <Button
        class="confirm-accept"
        :variant="danger ? 'danger' : 'primary'"
        @click="emit('confirm')"
      >
        {{ confirmLabel }}
      </Button>
    </template>
  </Modal>
</template>

<style scoped>
.confirm-message {
  color: var(--text-muted);
}
</style>
