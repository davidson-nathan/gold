<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useBooksStore } from '../../stores/books.js';
import { useToast } from '../../composables/useToast.js';
import CurrencyIcon from '../ui/CurrencyIcon.vue';
import Icon from '../ui/Icon.vue';

/**
 * BookSwitcher props.
 *
 * @typedef {Object} BookSwitcherProps
 * @property {boolean} compact hide the book name when the sidebar is a rail
 */

/** @type {BookSwitcherProps} */
const props = defineProps({
  compact: { type: Boolean, default: false },
});

const books = useBooksStore();
const router = useRouter();
const { toast } = useToast();

const root = ref(null);
const open = ref(false);

const active = computed(() => books.active);
const activeName = computed(() => active.value?.name ?? 'No book');
const currencies = computed(() => {
  const list = active.value?.currencies;
  return Array.isArray(list) ? list : [];
});

/**
 * Toggles the menu.
 *
 * @returns {void}
 */
function toggle() {
  open.value = !open.value;
}

/**
 * Closes the menu.
 *
 * @returns {void}
 */
function close() {
  open.value = false;
}

/**
 * Opens one book and closes the menu.
 *
 * @param {object} book book entry
 * @returns {Promise<void>}
 */
async function openBook(book) {
  close();
  try {
    await books.open(book.id);
  } catch (error) {
    toast.error(error.message);
  }
}

/**
 * Leaves the active book and shows the books screen.
 *
 * @returns {Promise<void>}
 */
async function closeBook() {
  close();
  try {
    await books.exit();
    await router.push('/books');
  } catch (error) {
    toast.error(error.message);
  }
}

/**
 * Shows the books screen without changing the active book.
 *
 * @returns {Promise<void>}
 */
async function showAllBooks() {
  close();
  await router.push('/books');
}

/**
 * Closes the menu on a pointer press outside the switcher.
 *
 * @param {PointerEvent} event pointer press anywhere in the document
 * @returns {void}
 */
function onDocumentPointerdown(event) {
  if (!open.value) {
    return;
  }
  if (event.target instanceof Node && root.value?.contains(event.target)) {
    return;
  }
  open.value = false;
}

/**
 * Closes the menu on Escape.
 *
 * @param {KeyboardEvent} event keydown event
 * @returns {void}
 */
function onKeydown(event) {
  if (event.key === 'Escape' && open.value) {
    event.preventDefault();
    open.value = false;
  }
}

onMounted(() => {
  document.addEventListener('pointerdown', onDocumentPointerdown);
});

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentPointerdown);
});
</script>

<template>
  <div
    ref="root"
    class="book-switcher"
    :class="{ 'is-compact': props.compact }"
    data-book-switcher
    @keydown="onKeydown"
  >
    <button
      type="button"
      class="book-switcher-trigger"
      data-switcher-trigger
      aria-haspopup="menu"
      :aria-expanded="open ? 'true' : 'false'"
      :aria-label="`Book: ${activeName}. Switch book`"
      @click="toggle"
    >
      <span class="book-switcher-name" :class="{ 'sr-only': props.compact }">
        {{ activeName }}
      </span>
      <span class="book-switcher-currencies" aria-label="Book currencies">
        <CurrencyIcon v-for="code in currencies" :key="code" :currency="code" />
      </span>
      <Icon name="chevron-down" :size="16" class="book-switcher-caret" />
    </button>

    <div
      v-if="open"
      class="book-switcher-menu"
      role="menu"
      aria-label="Books (ledgers)"
      data-switcher-menu
    >
      <p class="book-switcher-heading" data-switcher-heading>Books (ledgers)</p>

      <button
        v-for="book in books.books"
        :key="book.id"
        type="button"
        role="menuitem"
        class="book-switcher-item"
        :data-switcher-book="book.id"
        @click="openBook(book)"
      >
        <Icon name="folder" :size="16" />
        <span class="book-switcher-item-name">{{ book.name }}</span>
        <span class="book-switcher-enter">Enter</span>
      </button>

      <div class="book-switcher-separator" role="separator" />

      <button
        type="button"
        role="menuitem"
        class="book-switcher-item"
        data-switcher-action="all-books"
        @click="showAllBooks"
      >
        <Icon name="landmark" :size="16" />
        <span class="book-switcher-item-name">All books</span>
      </button>

      <button
        type="button"
        role="menuitem"
        class="book-switcher-item"
        data-switcher-action="close-book"
        @click="closeBook"
      >
        <Icon name="x" :size="16" />
        <span class="book-switcher-item-name">Close book (ledger)</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.book-switcher {
  position: relative;
  width: 100%;
}

.book-switcher-trigger {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  width: 100%;
  min-height: 36px;
  padding: 0 var(--space-2);
  color: var(--text);
  font-weight: 600;
  text-align: left;
  border-radius: var(--radius-s);
  transition: background-color var(--transition-fast);
}

.book-switcher-trigger:hover {
  background: var(--surface-2);
}

.is-compact .book-switcher-trigger {
  justify-content: center;
  width: 40px;
  padding: 0;
}

.is-compact .book-switcher-currencies {
  gap: 0;
}

.is-compact .book-switcher-caret {
  display: none;
}

.book-switcher-name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.book-switcher-currencies {
  display: flex;
  flex: none;
  gap: var(--space-1);
  align-items: center;
  color: var(--text-muted);
}

.book-switcher-menu {
  position: absolute;
  top: calc(100% + var(--space-1));
  left: 0;
  z-index: 30;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 220px;
  padding: var(--space-1);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-s);
  box-shadow: var(--shadow-md);
}

.book-switcher-heading {
  padding: var(--space-2) var(--space-3) var(--space-1);
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.book-switcher-item {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  width: 100%;
  padding: var(--space-2) var(--space-3);
  color: var(--text);
  text-align: left;
  border-radius: var(--radius-s);
  transition: background-color var(--transition-fast);
}

.book-switcher-item:hover,
.book-switcher-item:focus-visible {
  background: var(--surface-2);
}

.book-switcher-item:focus-visible {
  outline: none;
  box-shadow: inset var(--focus-ring);
}

.book-switcher-item-name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.book-switcher-enter {
  flex: none;
  color: var(--text-muted);
  font-size: 12px;
}

.book-switcher-separator {
  height: 1px;
  margin: var(--space-1) var(--space-2);
  background: var(--border);
}
</style>
