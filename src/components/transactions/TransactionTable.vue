<script setup>
import { useMoney } from '../../composables/useMoney.js';
import { useDate } from '../../composables/useDate.js';
import { useWindowedRows } from '../../composables/useWindowedRows.js';
import Badge from '../ui/Badge.vue';
import DropdownMenu from '../ui/DropdownMenu.vue';
import Icon from '../ui/Icon.vue';

/**
 * TransactionTable props.
 *
 * @typedef {Object} TransactionTableProps
 * @property {Array<object>} [items] transaction list items from the API
 * @property {string} [baseCurrency] base currency used for the muted equivalent
 */

/** @type {TransactionTableProps} */
const props = defineProps({
  selectionMode: { type: Boolean, default: false },
  selectedIds: { type: Array, default: () => [] },
  items: { type: Array, default: () => [] },
  baseCurrency: { type: String, default: 'USD' },
  windowed: { type: Boolean, default: false },
  scrollKey: { type: String, default: '' },
  rowOffset: { type: Number, default: 0 },
  total: { type: Number, default: 0 },
});

const {
  viewport,
  rows,
  before,
  after,
  vMeasure,
  onScroll,
  onKeydown,
  announcement,
} = useWindowedRows(props);

/**
 * Emits the row action chosen in the row menu.
 *
 * @type {(event: 'edit'|'duplicate'|'toggle-status'|'delete', payload: object) => void}
 */
const emit = defineEmits([
  'edit',
  'duplicate',
  'repeat',
  'select',
  'toggle-status',
  'delete',
]);

const { money, signed } = useMoney();
const { formatDate } = useDate();

function breakdownText(item) {
  return (item.categoryBreakdown ?? [])
    .map((part) => `${part.name}: ${money(part.amount, item.currency)}`)
    .join(', ');
}

/**
 * @param {object} item transaction list item
 * @returns {string} the signed amount in its own currency
 */
function amountText(item) {
  if (item.kind === 'income') {
    return signed(item.amount, item.currency);
  }
  if (item.kind === 'expense') {
    return money(-item.amount, item.currency);
  }

  const source = money(-item.amount, item.currency);
  const crossCurrency =
    item.toCurrency &&
    item.toCurrency !== item.currency &&
    item.toAmount != null;
  return crossCurrency
    ? `${source} \u2192 ${money(item.toAmount, item.toCurrency)}`
    : source;
}

/**
 * @param {object} item transaction list item
 * @returns {string} tone class of the amount
 */
function amountClass(item) {
  return `amount-${item.kind}`;
}

/**
 * @param {object} item transaction list item
 * @returns {boolean} whether a base-currency equivalent is meaningful
 */
function showBase(item) {
  return item.amountBase != null && item.currency !== props.baseCurrency;
}

/**
 * @param {object} item transaction list item
 * @returns {Array<{ id: string, label: string, icon: string, danger?: boolean }>}
 */
function menuItems(item) {
  return [
    { id: 'edit', label: 'Edit', icon: 'pencil' },
    { id: 'duplicate', label: 'Duplicate', icon: 'copy' },
    ...(['expense', 'income'].includes(item.kind)
      ? [{ id: 'repeat', label: 'Repeat', icon: 'copy' }]
      : []),
    {
      id: 'status',
      label: item.status === 'cleared' ? 'Mark pending' : 'Mark cleared',
      icon: item.status === 'cleared' ? 'clock' : 'circle-check',
    },
    { id: 'delete', label: 'Delete', icon: 'trash-2', danger: true },
  ];
}

/**
 * @param {object} item transaction list item
 * @param {string} action chosen menu entry id
 * @returns {void}
 */
function onMenu(item, action) {
  if (action === 'status') {
    emit('toggle-status', item);
    return;
  }
  if (action === 'edit') {
    emit('edit', item);
    return;
  }
  if (action === 'repeat') {
    emit('repeat', item);
    return;
  }
  if (action === 'duplicate') {
    emit('duplicate', item);
    return;
  }
  if (action === 'delete') {
    emit('delete', item);
  }
}
</script>

<template>
  <div
    ref="viewport"
    class="table-wrap"
    :class="{ 'windowed-table': windowed }"
    data-hscroll
    :tabindex="windowed ? 0 : undefined"
    :role="windowed ? 'region' : undefined"
    :aria-label="windowed ? 'Scrollable transactions' : undefined"
    @scroll="onScroll"
    @keydown="onKeydown"
  >
    <span v-if="windowed" class="sr-only" role="status">{{
      announcement
    }}</span>
    <table
      class="transaction-table"
      aria-label="Transactions"
      :aria-rowcount="windowed ? total + 1 : undefined"
    >
      <thead>
        <tr>
          <th v-if="selectionMode" scope="col">Select</th>
          <th scope="col">Date</th>
          <th scope="col">Payee</th>
          <th scope="col">Category</th>
          <th scope="col">Account</th>
          <th scope="col">Status</th>
          <th scope="col" class="amount-column">Amount</th>
          <th scope="col"><span class="sr-only">Actions</span></th>
        </tr>
      </thead>
      <tbody>
        <tr v-if="windowed && before" aria-hidden="true" class="spacer-row">
          <td colspan="7" :style="{ height: `${before}px` }"></td>
        </tr>
        <tr
          v-for="{ item, index } in rows"
          :key="item.id"
          v-measure
          :data-transaction-id="item.id"
          :data-row-index="index"
          :aria-rowindex="windowed ? rowOffset + index + 2 : undefined"
        >
          <td v-if="selectionMode">
            <input
              type="checkbox"
              :checked="selectedIds.includes(item.id)"
              :aria-label="`Select ${item.payee} on ${item.date}`"
              @change="emit('select', item)"
            />
          </td>
          <td class="date-cell numeric">{{ formatDate(item.date) }}</td>
          <td class="payee-cell">
            <span class="payee">{{ item.payee || 'No payee' }}</span>
            <span v-if="item.note" class="note muted">{{ item.note }}</span>
          </td>
          <td>
            <span
              v-if="item.kind === 'transfer'"
              class="category category-transfer"
            >
              <Icon name="transfer" :size="16" />
              <span>Transfer</span>
            </span>
            <span
              v-else-if="item.categoryName"
              class="category"
              :style="
                item.categoryColor ? { color: item.categoryColor } : undefined
              "
            >
              <Icon :name="item.categoryIcon || 'tag'" :size="16" />
              <span
                class="category-name"
                :title="breakdownText(item) || undefined"
              >
                {{ item.categoryName }}
                <small v-if="item.categoryBreakdown?.length"
                  >({{ breakdownText(item) }})</small
                >
              </span>
            </span>
            <span v-else class="muted">Uncategorized</span>
          </td>
          <td class="account-cell">
            <span>{{ item.accountName || 'Unknown account' }}</span>
            <template v-if="item.kind === 'transfer' && item.toAccountName">
              <Icon name="arrow-right" :size="16" class="account-arrow" />
              <span>{{ item.toAccountName }}</span>
            </template>
          </td>
          <td>
            <Badge :tone="item.status === 'cleared' ? 'success' : 'warning'">
              {{ item.status === 'cleared' ? 'Cleared' : 'Pending' }}
            </Badge>
          </td>
          <td class="amount-column">
            <span class="amount numeric" :class="amountClass(item)">
              {{ amountText(item) }}
            </span>
            <span
              v-if="showBase(item)"
              class="amount-base numeric muted"
              :data-base-value="money(item.amountBase, baseCurrency)"
            >
              {{ money(item.amountBase, baseCurrency) }}
              <small v-if="item.conversionRate?.fallback">
                · Current rate</small
              >
            </span>
          </td>
          <td class="actions-cell">
            <a
              class="row-edit"
              data-edit-transaction
              :href="`#/transactions/${item.id}/edit`"
              :aria-label="`Edit ${item.payee || 'transaction'}`"
            >
              <Icon name="pencil" :size="16" />
            </a>
            <DropdownMenu
              :items="menuItems(item)"
              label="Transaction actions"
              floating
              @select="onMenu(item, $event)"
            >
              <template #trigger>
                <Icon name="ellipsis" :size="16" />
              </template>
            </DropdownMenu>
          </td>
        </tr>
        <tr v-if="windowed && after" aria-hidden="true" class="spacer-row">
          <td colspan="7" :style="{ height: `${after}px` }"></td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.table-wrap {
  position: relative;
  width: 100%;
  overflow-x: auto;
}

.transaction-table {
  min-width: 720px;
}

.windowed-table {
  max-height: min(65vh, 640px);
  overflow: auto;
  overflow-anchor: none;
}

.windowed-table .transaction-table {
  table-layout: fixed;
}

.windowed-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--surface);
}

.windowed-table th:first-child {
  width: 15%;
}
.windowed-table th:nth-child(2) {
  width: 19%;
}
.windowed-table th:nth-child(3) {
  width: 18%;
}
.windowed-table th:nth-child(4) {
  width: 17%;
}
.windowed-table th:nth-child(5) {
  width: 11%;
}
.windowed-table th:nth-child(6) {
  width: 12%;
}
.windowed-table th:last-child {
  width: 8%;
}
.windowed-table .payee-cell {
  display: table-cell;
  overflow-wrap: anywhere;
}
.windowed-table .payee,
.windowed-table .note {
  display: block;
}
.windowed-table .account-cell {
  display: table-cell;
  overflow-wrap: anywhere;
}
.windowed-table .actions-cell {
  display: table-cell;
  white-space: nowrap;
}
.spacer-row td {
  padding: 0 !important;
  border: 0 !important;
}

.transaction-table th:first-child,
.transaction-table td:first-child {
  padding-left: var(--space-5);
}

.transaction-table th:last-child,
.transaction-table td:last-child {
  padding-right: var(--space-5);
}

.transaction-table tbody tr:hover {
  background: var(--surface-2);
}

.payee-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-width: 220px;
}

.payee {
  font-weight: 600;
}

.note {
  overflow: hidden;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.category {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  font-weight: 600;
}

.category-transfer {
  color: var(--transfer);
}

.category-name {
  color: var(--text);
}

.account-cell {
  display: flex;
  gap: var(--space-1);
  align-items: center;
}

.account-arrow {
  color: var(--text-muted);
}

.amount-column {
  text-align: right;
}

.amount {
  display: block;
  font-weight: 600;
  white-space: nowrap;
}

.amount-base {
  display: block;
  font-size: 12px;
}

.amount-income {
  color: var(--income);
}

.amount-expense {
  color: var(--expense);
}

.amount-transfer {
  color: var(--transfer);
}

.date-cell {
  white-space: nowrap;
}

.actions-cell {
  display: flex;
  gap: var(--space-1);
  align-items: center;
  justify-content: flex-end;
}

.row-edit {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  color: var(--text-muted);
  border-radius: var(--radius-s);
  transition:
    color var(--transition-fast),
    background-color var(--transition-fast);
}

.row-edit:hover {
  color: var(--text);
  background: var(--surface-2);
  text-decoration: none;
}
</style>
