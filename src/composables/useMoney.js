/**
 * Currency formatting bound to the application locale.
 *
 * Amounts arrive as integer minor units with an explicit currency; the
 * renderer formats them and never converts between currencies (the API
 * supplies converted `Base` fields).
 */
import { useAppStore } from '../stores/app.js';
import { formatMoney, formatPercent, formatSigned } from '../lib/format.js';

export function useMoney() {
  const store = useAppStore();

  return {
    /**
     * @param {number} minor integer minor units
     * @param {string} currency USD or BRL
     * @returns {string} formatted amount
     */
    money: (minor, currency) => formatMoney(minor, currency, store.locale),
    /**
     * @param {number} minor integer minor units
     * @param {string} currency USD or BRL
     * @returns {string} formatted amount with an explicit plus sign
     */
    signed: (minor, currency) => formatSigned(minor, currency, store.locale),
    /**
     * @param {number} fraction value where 1 renders as 100%
     * @param {number} [digits] fixed fraction digits
     * @returns {string} formatted percentage
     */
    percent: (fraction, digits) =>
      formatPercent(fraction, store.locale, digits),
  };
}
