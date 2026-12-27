/**
 * Books store: the ledger list, the sample catalog and the active book.
 *
 * The server keeps one book open at a time; this store mirrors that state and
 * reloads the dependent stores whenever a book is opened, so the shell never
 * renders data from a book that is no longer active.
 */
import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import api from '../api/index.js';
import { guardBookSwitch, setRequestBook } from '../api/book-scope.js';
import router from '../router.js';
import { useAppStore } from './app.js';
import { useReferenceStore } from './reference.js';

export const useBooksStore = defineStore('books', () => {
  const books = ref([]);
  const samples = ref([]);
  const activeId = ref(null);
  const openingError = ref(null);

  const active = computed(
    () => books.value.find((book) => book.id === activeId.value) ?? null,
  );

  /**
   * Loads the book list and the sample catalog. With no book open it also
   * applies the device preferences, because the settings endpoint is closed
   * until a book is opened.
   *
   * @returns {Promise<object>} the list response
   */
  async function load() {
    const result = await api.books.list();
    books.value = result?.books ?? [];
    samples.value = result?.samples ?? [];
    activeId.value = result?.activeId ?? null;
    setRequestBook(activeId.value);
    openingError.value = result?.openingError ?? null;
    if (activeId.value === null) {
      await bootstrapAppearance();
    }
    return result;
  }

  /**
   * Reads the device-level appearance and mirrors it into the app store.
   *
   * @returns {Promise<object>} the device preferences
   */
  async function bootstrapAppearance() {
    const app = useAppStore();
    const device = await api.device.get();
    app.$patch({ settings: { ...(app.settings ?? {}), ...device } });
    app.applyAppearance();
    return device;
  }

  /**
   * Opens a book, reloads the settings, appearance and reference data, then
   * routes to the dashboard.
   *
   * @param {string} id book id
   * @returns {Promise<object>} the opened book entry
   */
  async function open(id) {
    if (!(await guardBookSwitch())) return null;
    let entry;
    try {
      entry = await api.books.open(id);
    } catch (error) {
      if (
        [
          'BOOK_VERSION_UNSUPPORTED',
          'BOOK_UPGRADE_FAILED',
          'BOOK_OPEN_FAILED',
        ].includes(error.code)
      ) {
        openingError.value = { id, code: error.code, message: error.message };
      }
      throw error;
    }
    openingError.value = null;
    activeId.value = entry?.id ?? id;
    setRequestBook(activeId.value);

    const app = useAppStore();
    const reference = useReferenceStore();
    await app.reloadSettings();
    app.applyAppearance();
    if (entry?.bookType === 'business') {
      reference.$patch({ accounts: [], categories: [], loaded: false });
      await router.push('/business/home');
    } else {
      await reference.refresh();
      await router.push('/dashboard');
    }
    return entry;
  }

  /**
   * Closes the active book and clears it from the state.
   *
   * @returns {Promise<void>}
   */
  async function exit() {
    if (!(await guardBookSwitch())) return false;
    await api.books.close();
    activeId.value = null;
    setRequestBook(null);
  }

  /**
   * Creates a book and reloads the list, because the server opens it.
   *
   * @param {object} form create body
   * @returns {Promise<object>} the created book entry
   */
  async function create(form) {
    if (!(await guardBookSwitch())) return null;
    const entry = await api.books.create(form);
    await load();
    return entry;
  }

  /**
   * Updates the metadata of a book and reloads the list.
   *
   * @param {string} id book id
   * @param {object} patch changed metadata
   * @returns {Promise<object>} the updated book entry
   */
  async function updateEntry(id, patch) {
    const entry = await api.books.update(id, patch);
    await load();
    return entry;
  }

  /**
   * Deletes a book and reloads the list.
   *
   * @param {string} id book id
   * @returns {Promise<void>}
   */
  async function remove(id) {
    const result = await api.books.remove(id);
    await load();
    return result;
  }

  return {
    books,
    samples,
    activeId,
    openingError,
    active,
    load,
    open,
    exit,
    create,
    updateEntry,
    remove,
  };
});
