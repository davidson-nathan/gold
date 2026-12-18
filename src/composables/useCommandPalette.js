/**
 * Command palette state: the global shortcut, the debounced global search,
 * the merged action and entity rows and the keyboard selection.
 *
 * The palette is mounted once by the application shell. The composable owns
 * the window shortcut listener and removes it when the host component
 * unmounts.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import api from '../api/index.js';
import { navItems } from '../nav.js';
import { useAppStore } from '../stores/app.js';
import { useBooksStore } from '../stores/books.js';
import { useToast } from './useToast.js';
import { formatDate } from '../lib/date.js';
import { formatMoney } from '../lib/format.js';

/** Milliseconds between the last keystroke and the search request. */
export const SEARCH_DEBOUNCE = 150;

/** Shortest query accepted by the search endpoint. */
export const MIN_SEARCH_LENGTH = 2;

/**
 * Entity groups returned by the search endpoint, in display order.
 *
 * @type {ReadonlyArray<{ kind: string, label: string, icon: string }>}
 */
export const ENTITY_GROUPS = Object.freeze([
  { kind: 'transactions', label: 'Transactions', icon: 'receipt-text' },
  { kind: 'accounts', label: 'Accounts', icon: 'wallet' },
  { kind: 'categories', label: 'Categories', icon: 'tag' },
  { kind: 'recurring', label: 'Bills and subscriptions', icon: 'repeat' },
  { kind: 'goals', label: 'Goals', icon: 'target' },
  { kind: 'holdings', label: 'Holdings', icon: 'trending-up' },
]);

/**
 * @returns {Record<string, Array<object>>} one empty list per entity group
 */
function emptyGroups() {
  const groups = {};
  for (const group of ENTITY_GROUPS) {
    groups[group.kind] = [];
  }
  return groups;
}

/**
 * Command palette controller used by the palette component.
 *
 * @returns {{
 *   open: import('vue').Ref<boolean>,
 *   query: import('vue').Ref<string>,
 *   loading: import('vue').Ref<boolean>,
 *   groups: import('vue').ComputedRef<Array<{ id: string, label: string, rows: Array<object> }>>,
 *   rows: import('vue').ComputedRef<Array<object>>,
 *   activeIndex: import('vue').Ref<number>,
 *   activeRow: import('vue').ComputedRef<object|null>,
 *   openPalette: () => void,
 *   closePalette: () => void,
 *   move: (step: number) => void,
 *   setActive: (index: number) => void,
 *   runActive: () => void,
 *   runRow: (row: object) => Promise<void>,
 *   onKeydown: (event: KeyboardEvent) => void,
 * }} the reactive state and the handlers
 */
export function useCommandPalette() {
  const router = useRouter();
  const app = useAppStore();
  const books = useBooksStore();
  const { toast } = useToast();

  const open = ref(false);
  const query = ref('');
  const loading = ref(false);
  const activeIndex = ref(0);
  const entityGroups = ref(emptyGroups());

  let timer = null;
  let requestToken = 0;

  /**
   * Cancels the pending debounce and invalidates any in-flight search.
   *
   * @returns {void}
   */
  function cancelPending() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    requestToken += 1;
  }

  /**
   * @param {string} kind entity group
   * @param {object} item one search result
   * @returns {string} the label of the row
   */
  function entityLabel(kind, item) {
    if (kind === 'transactions') {
      return item.payee || item.note || 'Transaction';
    }
    if (kind === 'holdings') {
      return [item.symbol, item.name].filter(Boolean).join(' ') || 'Holding';
    }
    return item.name || kind;
  }

  /**
   * @param {string} kind entity group
   * @param {object} item one search result
   * @returns {string} the secondary line of the row
   */
  function entityDescription(kind, item) {
    const locale = app.locale;
    if (kind === 'transactions') {
      const parts = [];
      if (typeof item.date === 'string') {
        parts.push(formatDate(item.date, locale));
      }
      if (Number.isInteger(item.amount) && typeof item.currency === 'string') {
        parts.push(formatMoney(item.amount, item.currency, locale));
      }
      return parts.join(' · ');
    }
    if (kind === 'accounts' || kind === 'recurring') {
      return typeof item.type === 'string' ? item.type : '';
    }
    if (kind === 'categories') {
      return typeof item.kind === 'string' ? item.kind : '';
    }
    if (kind === 'goals') {
      return Number.isInteger(item.targetAmount) &&
        typeof item.currency === 'string'
        ? formatMoney(item.targetAmount, item.currency, locale)
        : '';
    }
    if (kind === 'holdings') {
      return typeof item.name === 'string' ? item.name : '';
    }
    return '';
  }

  /**
   * @param {string} kind entity group
   * @param {object} item one search result
   * @returns {string|object} target passed to the router
   */
  function routeFor(kind, item) {
    const id = encodeURIComponent(item.id);
    if (kind === 'transactions') {
      return `/transactions/${id}/edit`;
    }
    if (kind === 'accounts') {
      return `/accounts/${id}`;
    }
    if (kind === 'categories') {
      return { path: '/transactions', query: { categoryId: item.id } };
    }
    if (kind === 'goals') {
      return { path: '/goals', query: { focus: item.id } };
    }
    if (kind === 'holdings') {
      return '/investments';
    }
    return '/recurring';
  }

  /**
   * @param {{ kind: string, icon: string }} group entity group
   * @param {object} item one search result
   * @returns {object} the runnable row
   */
  function entityRow(group, item) {
    return {
      key: `${group.kind}:${item.id}`,
      label: entityLabel(group.kind, item),
      description: entityDescription(group.kind, item),
      icon: group.icon,
      run: () => router.push(routeFor(group.kind, item)),
    };
  }

  /**
   * Loads the demo dataset and reloads the application state afterwards.
   *
   * @returns {Promise<void>}
   */
  async function loadDemoData() {
    try {
      await api.data.demo();
      await app.reloadSettings();
      app.applyAppearance();
      toast.success('Demo data loaded.');
    } catch (error) {
      toast.error(error.message);
    }
  }

  const actions = computed(() => {
    const list = [
      {
        key: 'action:new-transaction',
        label: 'New transaction',
        description: 'Record income, expense or transfer',
        icon: 'plus',
        run: () => router.push('/transactions/new'),
      },
    ];

    for (const book of books.books) {
      list.push({
        key: `book:${book.id}`,
        label: `Open book (ledger): ${book.name}`,
        description: 'Switch the active book',
        icon: 'folder',
        run: () => books.open(book.id),
      });
    }

    if (books.activeId !== null) {
      list.push({
        key: 'action:close-book',
        label: 'Close book (ledger)',
        description: 'Leave the current book',
        icon: 'x',
        run: async () => {
          await books.exit();
          await router.push('/books');
        },
      });
    }

    for (const item of navItems) {
      list.push({
        key: `page:${item.route}`,
        label: item.label,
        description: 'Go to page',
        icon: item.icon,
        run: () => router.push(item.route),
      });
    }

    if (!app.onboarded) {
      list.push({
        key: 'action:demo-data',
        label: 'Load demo data',
        description: 'Explore Gold with sample data',
        icon: 'database',
        run: loadDemoData,
      });
    }

    return list;
  });

  const filteredActions = computed(() => {
    const needle = query.value.trim().toLowerCase();
    if (needle === '') {
      return actions.value;
    }
    return actions.value.filter((action) =>
      action.label.toLowerCase().includes(needle),
    );
  });

  const groups = computed(() => {
    const list = [];
    let index = 0;

    function push(id, label, items) {
      if (items.length === 0) {
        return;
      }
      list.push({
        id,
        label,
        rows: items.map((item) => ({ ...item, index: index++ })),
      });
    }

    push('actions', 'Actions', filteredActions.value);
    for (const group of ENTITY_GROUPS) {
      const items = entityGroups.value[group.kind] ?? [];
      push(
        group.kind,
        group.label,
        items.map((item) => entityRow(group, item)),
      );
    }
    return list;
  });

  const rows = computed(() => groups.value.flatMap((group) => group.rows));
  const activeRow = computed(() => rows.value[activeIndex.value] ?? null);

  /**
   * Runs one search and keeps only the response of the latest query.
   *
   * @param {string} text trimmed query
   * @returns {Promise<void>}
   */
  async function search(text) {
    const token = requestToken;
    loading.value = true;
    try {
      const response = await api.search.query(text);
      if (token !== requestToken) {
        return;
      }
      entityGroups.value = { ...emptyGroups(), ...(response ?? {}) };
    } catch (error) {
      if (token !== requestToken) {
        return;
      }
      entityGroups.value = emptyGroups();
      toast.error(error.message);
    } finally {
      if (token === requestToken) {
        loading.value = false;
      }
    }
  }

  watch(query, (value) => {
    activeIndex.value = 0;
    cancelPending();
    loading.value = false;
    const text = value.trim();
    if (text.length < MIN_SEARCH_LENGTH) {
      entityGroups.value = emptyGroups();
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      search(text);
    }, SEARCH_DEBOUNCE);
  });

  watch(open, (value) => {
    if (value) {
      activeIndex.value = 0;
      entityGroups.value = emptyGroups();
      query.value = '';
      return;
    }
    cancelPending();
    loading.value = false;
  });

  watch(
    () => router.currentRoute.value.fullPath,
    () => {
      open.value = false;
    },
  );

  watch(
    () => rows.value.length,
    (length) => {
      if (length === 0 || activeIndex.value >= length) {
        activeIndex.value = 0;
      }
    },
  );

  /**
   * Opens the palette.
   *
   * @returns {void}
   */
  function openPalette() {
    open.value = true;
  }

  /**
   * Closes the palette.
   *
   * @returns {void}
   */
  function closePalette() {
    open.value = false;
  }

  /**
   * Moves the active row by `step`, wrapping at both ends.
   *
   * @param {number} step 1 for down, -1 for up
   * @returns {void}
   */
  function move(step) {
    const count = rows.value.length;
    if (count === 0) {
      return;
    }
    activeIndex.value = (activeIndex.value + step + count) % count;
  }

  /**
   * @param {number} index row index under the pointer
   * @returns {void}
   */
  function setActive(index) {
    if (index >= 0 && index < rows.value.length) {
      activeIndex.value = index;
    }
  }

  /**
   * Runs one row and closes the palette first.
   *
   * @param {object} row row to run
   * @returns {Promise<void>}
   */
  async function runRow(row) {
    if (!row) {
      return;
    }
    closePalette();
    try {
      await row.run();
    } catch (error) {
      toast.error(error.message);
    }
  }

  /**
   * Runs the active row.
   *
   * @returns {void}
   */
  function runActive() {
    runRow(activeRow.value);
  }

  /**
   * Handles the keys of the search field.
   *
   * @param {KeyboardEvent} event keydown event
   * @returns {void}
   */
  function onKeydown(event) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      move(1);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      move(-1);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      runActive();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      closePalette();
    }
  }

  /**
   * Handles the window shortcut: Ctrl+K or Command+K opens the palette, and
   * Escape closes it while it is open.
   *
   * @param {KeyboardEvent} event keydown event
   * @returns {void}
   */
  function onShortcut(event) {
    if (event.key === 'Escape' && open.value) {
      event.preventDefault();
      closePalette();
      return;
    }
    const isShortcut =
      (event.ctrlKey || event.metaKey) &&
      !event.altKey &&
      event.key.toLowerCase() === 'k';
    if (!isShortcut) {
      return;
    }
    event.preventDefault();
    openPalette();
  }

  onMounted(() => {
    window.addEventListener('keydown', onShortcut);
  });

  onBeforeUnmount(() => {
    window.removeEventListener('keydown', onShortcut);
    cancelPending();
  });

  return {
    open,
    query,
    loading,
    groups,
    rows,
    activeIndex,
    activeRow,
    openPalette,
    closePalette,
    move,
    setActive,
    runActive,
    runRow,
    onKeydown,
  };
}
