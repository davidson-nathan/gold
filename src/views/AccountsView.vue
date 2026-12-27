<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import api from '../api/index.js';
import { useAppStore } from '../stores/app.js';
import { useReferenceStore } from '../stores/reference.js';
import { useMoney } from '../composables/useMoney.js';
import { useToast } from '../composables/useToast.js';
import { useDeletionUndo } from '../composables/useDeletionUndo.js';
import AccountFormModal from '../components/accounts/AccountFormModal.vue';
import AccountsSummary from '../components/accounts/AccountsSummary.vue';
import Button from '../components/ui/Button.vue';
import Card from '../components/ui/Card.vue';
import DropdownMenu from '../components/ui/DropdownMenu.vue';
import EmptyState from '../components/ui/EmptyState.vue';
import ResourceNotice from '../components/ui/ResourceNotice.vue';
import Icon from '../components/ui/Icon.vue';
import Toggle from '../components/ui/Toggle.vue';

/**
 * Account groups of the list, in display order. Each group collects the
 * account types it contains from the reference store.
 */
const GROUP_DEFINITIONS = Object.freeze([
  {
    id: 'cash',
    label: 'Cash and bank',
    icon: 'wallet',
    types: ['checking', 'savings', 'cash'],
  },
  {
    id: 'credit',
    label: 'Credit',
    icon: 'credit-card',
    types: ['credit'],
  },
  {
    id: 'investments',
    label: 'Investments',
    icon: 'trending-up',
    types: ['investment'],
  },
  {
    id: 'other',
    label: 'Other',
    icon: 'landmark',
    types: ['loan', 'other'],
  },
]);

const TYPE_LABELS = Object.freeze({
  checking: 'Checking',
  savings: 'Savings',
  cash: 'Cash',
  credit: 'Credit card',
  investment: 'Investment',
  loan: 'Loan',
  other: 'Other',
});

const TYPE_ICONS = Object.freeze({
  checking: 'landmark',
  savings: 'piggy-bank',
  cash: 'wallet',
  credit: 'credit-card',
  investment: 'trending-up',
  loan: 'hand-coins',
  other: 'circle-dollar-sign',
});

const REFERENCE_LABELS = Object.freeze({
  transactions: ['transaction', 'transactions'],
  recurring: ['recurring rule', 'recurring rules'],
  holdings: ['holding', 'holdings'],
  goals: ['goal', 'goals'],
  activities: ['activity', 'activities'],
});

const app = useAppStore();
const reference = useReferenceStore();
const { money } = useMoney();
const { toast, confirm } = useToast();
const showDeletionUndo = useDeletionUndo();

const ready = ref(false);
const loadError = ref(null);
const archivedLoading = ref(false);
const showArchived = ref(false);
const archivedAccounts = ref([]);
const archivedError = ref(null);
const formOpen = ref(false);
const editingAccount = ref(null);

const loading = computed(() => !ready.value || archivedLoading.value);

const groups = computed(() =>
  GROUP_DEFINITIONS.map((group) => ({
    ...group,
    accounts: group.types.flatMap(
      (type) => reference.accountsByType[type] ?? [],
    ),
  })).filter((group) => group.accounts.length > 0),
);

const hasAccounts = computed(
  () => groups.value.length > 0 || archivedAccounts.value.length > 0,
);

/**
 * @param {object|null} account account carrying reference counts
 * @returns {Array<[string, number]>} the non-zero reference entries
 */
function referenceEntries(account) {
  const references = account?.references ?? {};
  return Object.entries(references).filter(([, count]) => Number(count) > 0);
}

/**
 * @param {object} account account list item
 * @returns {string} delete label naming what blocks the deletion
 */
function deleteLabel(account) {
  const text = referenceEntries(account)
    .map(([name, count]) => {
      const [one, many] = REFERENCE_LABELS[name] ?? [name, name];
      return `${count} ${count === 1 ? one : many}`;
    })
    .join(', ');
  return text ? `Delete (${text})` : 'Delete';
}

/**
 * @param {object} account account list item
 * @returns {Array<object>} entries of the row menu
 */
function menuItems(account) {
  const blocked = referenceEntries(account).length > 0;
  return [
    { id: 'edit', label: 'Edit', icon: 'pencil' },
    {
      id: 'archive',
      label: account.archived ? 'Unarchive' : 'Archive',
      icon: account.archived ? 'refresh-cw' : 'package',
    },
    {
      id: 'delete',
      label: deleteLabel(account),
      icon: 'trash-2',
      danger: true,
      disabled: blocked,
    },
  ];
}

/**
 * @param {string} type account type
 * @returns {string} icon name of the type
 */
function iconFor(type) {
  return TYPE_ICONS[type] ?? 'wallet';
}

/**
 * @param {string} type account type
 * @returns {string} human label of the type
 */
function typeLabel(type) {
  return TYPE_LABELS[type] ?? type;
}

/**
 * Loads the archived accounts (and every account) from the API.
 *
 * @returns {Promise<void>}
 */
async function loadArchived() {
  archivedLoading.value = true;
  archivedError.value = null;
  try {
    const response = await api.accounts.list({
      includeArchived: true,
      limit: 200,
    });
    const items = Array.isArray(response?.items) ? response.items : [];
    archivedAccounts.value = items.filter((account) => account.archived);
  } catch (error) {
    archivedError.value = error;
  } finally {
    archivedLoading.value = false;
  }
}

watch(showArchived, (value) => {
  if (value) {
    loadArchived();
  } else {
    archivedAccounts.value = [];
  }
});

async function refreshAccounts() {
  loadError.value = null;
  ready.value = false;
  try {
    await reference.refresh();
  } catch (error) {
    loadError.value = error;
  } finally {
    ready.value = true;
  }
}

onMounted(() => {
  if (reference.loaded) ready.value = true;
  else void refreshAccounts();
});

/**
 * Opens the modal for a new account.
 *
 * @returns {void}
 */
function openCreate() {
  editingAccount.value = null;
  formOpen.value = true;
}

/**
 * Opens the modal for an existing account.
 *
 * @param {object} account account list item
 * @returns {void}
 */
function openEdit(account) {
  editingAccount.value = account;
  formOpen.value = true;
}

/**
 * @param {object} account account list item
 * @param {string} action chosen menu entry id
 * @returns {Promise<void>}
 */
async function onMenu(account, action) {
  if (action === 'edit') {
    openEdit(account);
    return;
  }
  if (action === 'archive') {
    await setArchived(account, !account.archived);
    return;
  }
  if (action === 'delete') {
    await remove(account);
  }
}

/**
 * Archives or restores one account.
 *
 * @param {object} account account list item
 * @param {boolean} archived next archived flag
 * @returns {Promise<void>}
 */
async function setArchived(account, archived) {
  try {
    await api.accounts.archive(account.id, archived);
    toast.success(archived ? 'Account archived.' : 'Account restored.');
    await reference.refresh();
    if (showArchived.value) {
      await loadArchived();
    }
  } catch (error) {
    toast.error(error.message);
  }
}

/**
 * Confirms and deletes one account.
 *
 * @param {object} account account list item
 * @returns {Promise<void>}
 */
async function remove(account) {
  const accepted = await confirm({
    title: 'Delete account?',
    message: `"${account.name}" will be moved to recovery for 30 days.`,
    confirmLabel: 'Delete',
    danger: true,
  });
  if (!accepted) {
    return;
  }
  try {
    const recovery = await api.accounts.remove(account.id);
    showDeletionUndo(recovery, 'account', async () => {
      await reference.refresh();
      if (showArchived.value) await loadArchived();
    });
    await reference.refresh();
    if (showArchived.value) {
      await loadArchived();
    }
  } catch (error) {
    toast.error(error.message);
  }
}

/**
 * Reports a committed save and reloads the reference data.
 *
 * @param {{ created: boolean, account: object }} result saved account
 * @returns {Promise<void>}
 */
async function onSaved(result) {
  toast.success(result.created ? 'Account created.' : 'Account updated.');
  formOpen.value = false;
  editingAccount.value = null;
  try {
    await reference.refresh();
  } catch (error) {
    toast.error(error.message);
  }
  if (showArchived.value) {
    await loadArchived();
  }
}
</script>

<template>
  <section
    class="accounts-view"
    data-view="accounts"
    :data-loading="loading ? 'true' : undefined"
  >
    <header class="view-header">
      <div>
        <h2>Accounts</h2>
        <p class="muted">
          {{ reference.accounts.length }}
          {{ reference.accounts.length === 1 ? 'account' : 'accounts' }}
        </p>
      </div>
      <div class="view-actions">
        <Toggle v-model="showArchived" label="Show archived" />
        <Button variant="primary" @click="openCreate">
          <Icon name="plus" :size="16" />
          New account
        </Button>
      </div>
    </header>

    <AccountsSummary />

    <ResourceNotice
      subject="accounts"
      :loading="!ready"
      :error="loadError"
      :has-data="reference.loaded"
      @retry="refreshAccounts"
    />
    <ResourceNotice
      v-if="showArchived"
      subject="archived accounts"
      :loading="archivedLoading"
      :error="archivedError"
      :has-data="archivedAccounts.length > 0"
      @retry="loadArchived"
    />

    <EmptyState
      v-if="reference.loaded && !loading && !hasAccounts"
      icon="wallet"
      title="No accounts yet"
      description="Add your first account to start tracking balances."
    >
      <template #action>
        <Button variant="primary" @click="openCreate">
          <Icon name="plus" :size="16" />
          Add account
        </Button>
      </template>
    </EmptyState>

    <div v-else-if="reference.loaded" class="account-groups">
      <Card
        v-for="group in groups"
        :key="group.id"
        :title="group.label"
        class="account-group"
      >
        <ul class="account-list">
          <li
            v-for="account in group.accounts"
            :key="account.id"
            class="account-row"
          >
            <span class="account-icon" aria-hidden="true">
              <Icon :name="iconFor(account.type)" :size="20" />
            </span>
            <div class="account-info">
              <a
                class="account-name"
                data-account-link
                :href="`#/accounts/${account.id}`"
              >
                {{ account.name }}
              </a>
              <p class="account-meta muted">
                <span>{{ typeLabel(account.type) }}</span>
                <span v-if="account.note"> · {{ account.note }}</span>
              </p>
            </div>
            <div class="account-balances">
              <span class="account-balance numeric">
                {{ money(account.balance, account.currency) }}
              </span>
              <span
                v-if="account.type === 'credit'"
                class="account-sub muted numeric"
              >
                Owed {{ money(account.owed, account.currency) }} · Available
                {{ money(account.available, account.currency) }}
              </span>
              <span
                v-else-if="account.type === 'investment'"
                class="account-sub muted numeric"
              >
                Cash {{ money(account.cash, account.currency) }} · Holdings
                {{ money(account.holdingsValue, account.currency) }}
              </span>
              <span
                v-else-if="account.type === 'loan'"
                class="account-sub muted numeric"
              >
                Owed {{ money(account.owed, account.currency) }}
              </span>
              <span
                v-if="account.currency !== app.baseCurrency"
                class="account-base muted numeric"
                :data-base-value="money(account.balanceBase, app.baseCurrency)"
              >
                {{ money(account.balanceBase, app.baseCurrency) }}
              </span>
            </div>
            <DropdownMenu
              :items="menuItems(account)"
              label="Account actions"
              @select="onMenu(account, $event)"
            >
              <template #trigger>
                <Icon name="ellipsis" :size="16" />
              </template>
            </DropdownMenu>
          </li>
        </ul>
      </Card>

      <details
        v-if="showArchived && archivedAccounts.length > 0"
        class="archived-section"
      >
        <summary>Archived ({{ archivedAccounts.length }})</summary>
        <ul class="account-list">
          <li
            v-for="account in archivedAccounts"
            :key="account.id"
            class="account-row"
          >
            <span class="account-icon" aria-hidden="true">
              <Icon :name="iconFor(account.type)" :size="20" />
            </span>
            <div class="account-info">
              <a
                class="account-name"
                data-account-link
                :href="`#/accounts/${account.id}`"
              >
                {{ account.name }}
              </a>
              <p class="account-meta muted">
                {{ typeLabel(account.type) }} · Archived
              </p>
            </div>
            <div class="account-balances">
              <span class="account-balance numeric">
                {{ money(account.balance, account.currency) }}
              </span>
              <span
                v-if="account.currency !== app.baseCurrency"
                class="account-base muted numeric"
                :data-base-value="money(account.balanceBase, app.baseCurrency)"
              >
                {{ money(account.balanceBase, app.baseCurrency) }}
              </span>
            </div>
            <DropdownMenu
              :items="menuItems(account)"
              label="Archived account actions"
              @select="onMenu(account, $event)"
            >
              <template #trigger>
                <Icon name="ellipsis" :size="16" />
              </template>
            </DropdownMenu>
          </li>
        </ul>
      </details>
    </div>

    <AccountFormModal
      :open="formOpen"
      :account="editingAccount"
      :base-currency="app.baseCurrency"
      @close="formOpen = false"
      @saved="onSaved"
    />
  </section>
</template>

<style scoped>
.accounts-view {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  width: 100%;
  max-width: var(--layout-content-max);
  padding: var(--layout-gutter);
  margin: 0 auto;
}

.view-header {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: flex-end;
  justify-content: space-between;
}

.view-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
}

.list-error {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  padding: var(--space-4);
  color: var(--danger);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}

.account-groups {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.account-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}

.account-row {
  display: flex;
  gap: var(--space-3);
  align-items: center;
  padding: var(--space-2);
  border-radius: var(--radius-s);
  transition: background-color var(--transition-fast);
}

.account-row:hover {
  background: var(--surface-2);
}

.account-icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  color: var(--text-muted);
  background: var(--surface-2);
  border-radius: 50%;
}

.account-info {
  flex: 1;
  min-width: 0;
}

.account-name {
  color: var(--text);
  font-weight: 600;
}

.account-name:hover {
  color: var(--accent);
}

.account-meta {
  overflow: hidden;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.account-balances {
  display: flex;
  flex-direction: column;
  gap: 2px;
  align-items: flex-end;
  text-align: right;
}

.account-balance {
  font-weight: 600;
  white-space: nowrap;
}

.account-sub,
.account-base {
  font-size: 12px;
  white-space: nowrap;
}

@media (max-width: 600px) {
  .account-row {
    display: grid;
    grid-template-columns: 36px minmax(0, 1fr) auto;
    gap: var(--space-2);
    align-items: start;
  }

  .account-icon {
    grid-row: 1 / 3;
  }

  .account-balances {
    grid-row: 2;
    grid-column: 2;
    align-items: flex-start;
    text-align: left;
  }

  .account-row > .dropdown {
    grid-row: 1;
    grid-column: 3;
  }

  .account-balance,
  .account-sub,
  .account-base,
  .account-meta {
    overflow-wrap: anywhere;
    white-space: normal;
  }
}

.archived-section {
  padding: var(--space-3) var(--space-4);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-m);
}

.archived-section summary {
  color: var(--text-muted);
  font-weight: 600;
  cursor: pointer;
}

.archived-section .account-list {
  margin-top: var(--space-2);
}
</style>
