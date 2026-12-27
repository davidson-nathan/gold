<script setup>
import { useMoney } from '../../composables/useMoney.js';
import Badge from '../ui/Badge.vue';
import DropdownMenu from '../ui/DropdownMenu.vue';
import Icon from '../ui/Icon.vue';
import ProgressBar from '../ui/ProgressBar.vue';

/**
 * HoldingTable props.
 *
 * @typedef {Object} HoldingTableProps
 * @property {Array<object>} [holdings] holdings of the portfolio response,
 *   each with native price, value and gain plus a base-currency weight
 */

/** @type {HoldingTableProps} */
defineProps({
  holdings: { type: Array, default: () => [] },
});

/**
 * Emits the requested row action with the holding it applies to.
 *
 * @type {(event: 'price-edit'|'edit'|'remove', payload: object) => void}
 */
const emit = defineEmits(['price-edit', 'edit', 'remove']);

const { money, signed } = useMoney();

const MENU_ITEMS = Object.freeze([
  { id: 'edit', label: 'Edit holding', icon: 'pencil' },
  { id: 'remove', label: 'Delete holding', icon: 'trash-2', danger: true },
]);

/**
 * @param {string} assetClass stored asset class
 * @returns {string} readable label
 */
function assetClassLabel(assetClass) {
  const LABELS = {
    stock: 'Stock',
    etf: 'ETF',
    fund: 'Fund',
    bond: 'Bond',
    crypto: 'Crypto',
    cash: 'Cash',
    other: 'Other',
  };
  return LABELS[assetClass] ?? assetClass;
}

/**
 * @param {number} weight share of the portfolio from 0 to 1
 * @returns {number} the share as a 0 to 100 progress value
 */
function weightPercent(weight) {
  const value = Number.isFinite(weight) ? weight : 0;
  return Math.min(100, Math.max(0, value * 100));
}

/**
 * @param {number} gain native gain of the holding
 * @returns {string} class naming the gain direction
 */
function gainClass(gain) {
  return gain < 0 ? 'gain-down' : 'gain-up';
}

/**
 * @param {string} action chosen menu entry id
 * @param {object} holding row the menu belongs to
 * @returns {void}
 */
function onMenu(action, holding) {
  if (action === 'edit') {
    emit('edit', holding);
  } else if (action === 'remove') {
    emit('remove', holding);
  }
}
</script>

<template>
  <div class="holding-table-wrap compact-table-wide" data-hscroll>
    <table class="holding-table">
      <thead>
        <tr>
          <th scope="col">Symbol</th>
          <th scope="col">Name</th>
          <th scope="col">Asset class</th>
          <th scope="col" class="numeric">Quantity</th>
          <th scope="col" class="numeric">Price</th>
          <th scope="col" class="numeric">Value</th>
          <th scope="col" class="numeric">Gain</th>
          <th scope="col">Weight</th>
          <th scope="col"><span class="sr-only">Actions</span></th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="holding in holdings"
          :key="holding.id"
          :data-holding-id="holding.id"
        >
          <td>
            <span class="holding-symbol">{{ holding.symbol }}</span>
            <span class="holding-currency muted">{{ holding.currency }}</span>
          </td>
          <td class="holding-name" data-label="Name">{{ holding.name }}</td>
          <td data-label="Asset class">
            <Badge tone="neutral">
              {{ assetClassLabel(holding.assetClass) }}
            </Badge>
            <span
              class="freshness"
              :data-stale="holding.freshness?.stale ? 'true' : undefined"
            >
              <Badge :tone="holding.freshness?.stale ? 'warning' : 'success'">
                {{ holding.freshness?.stale ? 'Stale' : 'Current' }}
              </Badge>
              <span class="muted">{{
                holding.freshness?.latestPriceDate ??
                holding.latestPriceDate ??
                holding.valuationDate ??
                'No valuation date'
              }}</span>
            </span>
          </td>
          <td class="numeric" data-label="Quantity">{{ holding.quantity }}</td>
          <td class="numeric" data-label="Price">
            <button
              type="button"
              class="price-button"
              data-price-edit
              :aria-label="`Edit price of ${holding.symbol}`"
              @click="emit('price-edit', holding)"
            >
              {{ money(holding.price, holding.currency) }}
            </button>
          </td>
          <td class="numeric" data-label="Value">
            {{ money(holding.value, holding.currency) }}
          </td>
          <td
            class="numeric"
            data-label="Gain"
            :class="gainClass(holding.gain)"
          >
            {{ signed(holding.gain, holding.currency) }}
          </td>
          <td class="weight-cell" data-label="Weight">
            <ProgressBar
              :value="weightPercent(holding.weight)"
              :label="`${holding.symbol} weight`"
            />
          </td>
          <td data-label="Actions">
            <DropdownMenu
              floating
              :items="MENU_ITEMS"
              :label="`Actions for ${holding.symbol}`"
              @select="onMenu($event, holding)"
            >
              <template #trigger>
                <Icon name="ellipsis" :size="16" />
              </template>
            </DropdownMenu>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.holding-table-wrap {
  position: relative;
  width: 100%;
  overflow-x: auto;
}

.holding-table th,
.holding-table td {
  padding: var(--space-2) var(--space-1);
}

.holding-symbol {
  font-weight: 600;
}

.holding-currency {
  margin-left: var(--space-1);
  font-size: 12px;
}

.holding-name {
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.freshness {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: var(--space-1);
  font-size: 11px;
}

.price-button {
  padding: 2px var(--space-1);
  color: var(--text);
  font-variant-numeric: tabular-nums;
  border: 1px dashed transparent;
  border-radius: var(--radius-s);
  transition:
    color var(--transition-fast),
    border-color var(--transition-fast),
    background-color var(--transition-fast);
}

.price-button:hover {
  color: var(--accent);
  background: var(--accent-soft);
  border-color: var(--accent);
}

.price-button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.gain-up {
  color: var(--income);
}

.gain-down {
  color: var(--expense);
}

.weight-cell {
  min-width: 80px;
}

@container (max-width: 680px) {
  .holding-name {
    max-width: none;
    overflow: visible;
    white-space: normal;
  }
}
</style>
