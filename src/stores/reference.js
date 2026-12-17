/**
 * Reference store: the accounts and categories shared by most views.
 *
 * The store caches both collections and exposes filtered and indexed views so
 * components do not re-derive them. `refresh()` reloads the cache after any
 * mutation that touches accounts or categories.
 */
import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import api from '../api/index.js';

/**
 * @param {Array<object>} items source collection
 * @param {string} key field to group by
 * @returns {Record<string, Array<object>>} one array per distinct value
 */
function groupBy(items, key) {
  const groups = {};
  for (const item of items) {
    const value = item[key];
    (groups[value] ??= []).push(item);
  }
  return groups;
}

export const useReferenceStore = defineStore('reference', () => {
  const accounts = ref([]);
  const categories = ref([]);
  const loaded = ref(false);

  const expenseCategories = computed(() =>
    categories.value.filter((category) => category.kind === 'expense'),
  );
  const incomeCategories = computed(() =>
    categories.value.filter((category) => category.kind === 'income'),
  );
  const accountsByType = computed(() => groupBy(accounts.value, 'type'));

  /**
   * @param {string} currency USD or BRL
   * @returns {Array<object>} accounts held in that currency
   */
  function accountsByCurrency(currency) {
    return accounts.value.filter((account) => account.currency === currency);
  }

  /**
   * @param {string} id account id
   * @returns {object|null} the matching account
   */
  function accountById(id) {
    return accounts.value.find((account) => account.id === id) ?? null;
  }

  /**
   * @param {string} id category id
   * @returns {object|null} the matching category
   */
  function categoryById(id) {
    return categories.value.find((category) => category.id === id) ?? null;
  }

  /**
   * Reloads accounts and categories in parallel.
   *
   * @returns {Promise<void>}
   */
  async function refresh() {
    const [accountResponse, categoryResponse] = await Promise.all([
      api.accounts.list(),
      api.categories.list(),
    ]);
    accounts.value = accountResponse?.items ?? [];
    categories.value = categoryResponse?.items ?? [];
    loaded.value = true;
  }

  return {
    accounts,
    categories,
    loaded,
    expenseCategories,
    incomeCategories,
    accountsByType,
    accountsByCurrency,
    accountById,
    categoryById,
    refresh,
  };
});
