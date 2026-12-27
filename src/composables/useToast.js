/**
 * Shared toast and confirmation state for the renderer.
 *
 * The state is module-level, so every component that calls `useToast()`
 * talks to the single `ToastHost` mounted once in the application shell.
 */
import { reactive } from 'vue';

/** Milliseconds a toast stays on screen before it dismisses itself. */
export const TOAST_DURATION = 4000;

/** Maximum number of stacked toasts; the oldest is dropped first. */
export const MAX_TOASTS = 5;

/**
 * Reactive state read by `ToastHost`: the visible toasts and the pending
 * confirmation options, or null when no dialog is open.
 */
export const toastState = reactive({ toasts: [], confirm: null });

const timers = new Map();
let nextId = 1;
let pendingConfirm = null;

/**
 * Removes one toast and cancels its dismissal timer.
 *
 * @param {number} id toast id
 * @returns {void}
 */
export function dismissToast(id) {
  const index = toastState.toasts.findIndex((toast) => toast.id === id);
  if (index >= 0) {
    toastState.toasts.splice(index, 1);
  }

  const timer = timers.get(id);
  if (timer !== undefined) {
    clearTimeout(timer);
    timers.delete(id);
  }
}

/**
 * Adds one toast, drops the oldest ones above the stack limit and schedules
 * its dismissal.
 *
 * @param {'success'|'error'|'info'} type visual tone and icon
 * @param {string} message text shown to the user
 * @returns {void}
 */
function pushToast(type, message, action) {
  const id = nextId;
  nextId += 1;

  toastState.toasts.push({ id, type, message, action });
  while (toastState.toasts.length > MAX_TOASTS) {
    dismissToast(toastState.toasts[0].id);
  }

  const timer = setTimeout(
    () => dismissToast(id),
    action ? 12000 : TOAST_DURATION,
  );
  timers.set(id, timer);
}

/**
 * Opens a confirmation dialog and resolves with the user's choice. A
 * confirmation that is still pending is dismissed with false first, so each
 * dialog resolves exactly one promise.
 *
 * @param {Object} [options] dialog content
 * @param {string} [options.title] dialog heading
 * @param {string} [options.message] explanatory text
 * @param {string} [options.confirmLabel] confirm button text
 * @param {string} [options.cancelLabel] cancel button text
 * @param {boolean} [options.danger] styles the confirm button as destructive
 * @returns {Promise<boolean>} true on confirm, false on cancel
 */
export function confirm(options = {}) {
  if (pendingConfirm) {
    resolveConfirm(false);
  }

  toastState.confirm = {
    title: options.title ?? 'Are you sure?',
    message: options.message ?? '',
    confirmLabel: options.confirmLabel ?? 'Confirm',
    cancelLabel: options.cancelLabel ?? 'Cancel',
    danger: options.danger ?? false,
  };

  return new Promise((resolve) => {
    pendingConfirm = resolve;
  });
}

/**
 * Settles the pending confirmation and closes the dialog.
 *
 * @param {boolean} confirmed true when the user confirmed
 * @returns {void}
 */
export function resolveConfirm(confirmed) {
  const resolve = pendingConfirm;
  pendingConfirm = null;
  toastState.confirm = null;
  if (resolve) {
    resolve(confirmed);
  }
}

/**
 * Clears every toast, cancels their timers and dismisses a pending
 * confirmation with false. Used when the application resets its UI state.
 *
 * @returns {void}
 */
export function resetToastState() {
  for (const toast of [...toastState.toasts]) {
    dismissToast(toast.id);
  }
  toastState.toasts.splice(0, toastState.toasts.length);

  if (toastState.confirm !== null || pendingConfirm) {
    resolveConfirm(false);
  }
}

/**
 * Toast and confirmation helpers backed by the shared state.
 *
 * @returns {{
 *   toast: {
 *     success: (message: string) => void,
 *     error: (message: string) => void,
 *     info: (message: string) => void,
 *   },
 *   confirm: typeof confirm,
 * }} the helpers
 */
export function useToast() {
  return {
    toast: {
      success: (message) => pushToast('success', message),
      error: (message) => pushToast('error', message),
      info: (message) => pushToast('info', message),
      action: (message, action) => pushToast('success', message, action),
    },
    confirm,
  };
}
