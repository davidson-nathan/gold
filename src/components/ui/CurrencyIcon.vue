<script setup>
import Icon from './Icon.vue';

/**
 * CurrencyIcon props.
 *
 * @typedef {Object} CurrencyIconProps
 * @property {string} currency ISO 4217 code of the amount currency
 */

/** @type {CurrencyIconProps} */
defineProps({
  currency: { type: String, required: true },
});

const CURRENCIES = Object.freeze({
  USD: { icon: 'lucide:circle-dollar-sign', symbol: '$' },
  BRL: { icon: 'font-awesome:solid:brazilian-real-sign', symbol: 'R$' },
  JPY: { icon: 'lucide:coins', symbol: '¥' },
});

const FALLBACK = Object.freeze({ icon: 'lucide:coins', symbol: '' });

function currencyEntry(code) {
  return CURRENCIES[code] ?? FALLBACK;
}

function currencyTitle(code) {
  const { symbol } = currencyEntry(code);
  return symbol ? `${code} (${symbol})` : code;
}
</script>

<template>
  <Icon
    class="currency-icon"
    :name="currencyEntry(currency).icon"
    :title="currencyTitle(currency)"
    :data-currency="currency"
  />
</template>

<style scoped>
.currency-icon {
  flex: none;
  vertical-align: middle;
}
</style>
