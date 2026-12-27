import { nextTick, onBeforeUnmount, watch } from 'vue';

const stack = [];
const SELECTOR =
  'a[href], button, input, select, textarea, [tabindex], [contenteditable="true"]';

function controls(panel) {
  return panel
    ? [...panel.querySelectorAll(SELECTOR)].filter(
        (element) =>
          !element.disabled &&
          element.tabIndex >= 0 &&
          !element.closest('[hidden], [inert], [aria-hidden="true"]') &&
          getComputedStyle(element).display !== 'none' &&
          getComputedStyle(element).visibility !== 'hidden',
      )
    : [];
}

/** Coordinate nested dialogs and restore focus even when a trigger disappears. */
export function useDialogFocus(isOpen, panel, close) {
  const entry = {};
  let previous;
  let registered = false;
  const top = () => stack.at(-1) === entry;
  function focusFirst() {
    if (!top()) return;
    (controls(panel.value)[0] ?? panel.value)?.focus();
  }
  function onFocus(event) {
    if (top() && panel.value && !panel.value.contains(event.target))
      focusFirst();
  }
  function release() {
    if (!registered) return;
    const wasTop = top();
    stack.splice(stack.indexOf(entry), 1);
    registered = false;
    document.removeEventListener('focusin', onFocus);
    if (!wasTop) return;
    if (
      previous?.isConnected &&
      previous !== document.body &&
      previous !== document.documentElement &&
      (!stack.length || stack.at(-1).panel?.contains(previous))
    )
      previous.focus({ preventScroll: true });
    else {
      const parent = stack.at(-1)?.panel;
      (
        controls(parent)[0] ??
        parent ??
        document.querySelector('main[tabindex="-1"]')
      )?.focus({ preventScroll: true });
    }
  }
  watch(
    isOpen,
    (open) => {
      if (!open) return release();
      previous = document.activeElement;
      registered = true;
      stack.push(entry);
      document.addEventListener('focusin', onFocus);
      nextTick(() => {
        entry.panel = panel.value;
        focusFirst();
      });
    },
    { immediate: true },
  );
  onBeforeUnmount(release);

  function onKeydown(event) {
    if (!top() || event.defaultPrevented) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'Tab') return;
    const elements = controls(panel.value);
    const active = document.activeElement;
    if (!elements.length) {
      event.preventDefault();
      panel.value?.focus();
    } else if (
      event.shiftKey &&
      (active === elements[0] ||
        active === panel.value ||
        !panel.value?.contains(active))
    ) {
      event.preventDefault();
      elements.at(-1).focus();
    } else if (
      !event.shiftKey &&
      (active === elements.at(-1) || !panel.value?.contains(active))
    ) {
      event.preventDefault();
      elements[0].focus();
    }
  }
  return { onKeydown };
}
