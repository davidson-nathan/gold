/**
 * Pure currency and number formatting helpers for the renderer.
 *
 * Gold supports exactly two currencies, each with an exponent of two:
 * USD and BRL. Every amount arrives as an integer minor unit.
 */

const CURRENCY_EXPONENTS = Object.freeze({ USD: 2, BRL: 2 });

/** Currencies accepted by the formatters. */
export const CURRENCIES = Object.freeze(Object.keys(CURRENCY_EXPONENTS));

/**
 * Returns the number of minor-unit digits of a supported currency.
 *
 * @param {string} currencyCode ISO 4217 code, USD or BRL
 * @returns {number} exponent, always 2 for the supported currencies
 * @throws {RangeError} when the currency is not supported
 */
export function currencyExponent(currencyCode) {
  if (!Object.hasOwn(CURRENCY_EXPONENTS, currencyCode)) {
    throw new RangeError(`Unsupported currency: ${String(currencyCode)}`);
  }
  return CURRENCY_EXPONENTS[currencyCode];
}

/**
 * @param {number} amountMinor integer amount in minor units
 * @returns {void}
 * @throws {TypeError} when the amount is not an integer
 */
function requireMinor(amountMinor) {
  if (!Number.isInteger(amountMinor)) {
    throw new TypeError(
      `Amount must be an integer minor unit: ${String(amountMinor)}`,
    );
  }
}

/**
 * Formats a minor-unit amount as a currency string.
 *
 * @param {number} amountMinor integer amount in minor units
 * @param {string} currencyCode USD or BRL
 * @param {string} [locale] BCP 47 locale, en-US by default
 * @returns {string} formatted currency, including the currency symbol
 * @throws {RangeError} when the currency is not supported
 * @throws {TypeError} when the amount is not an integer
 */
export function formatMoney(amountMinor, currencyCode, locale = 'en-US') {
  const exponent = currencyExponent(currencyCode);
  requireMinor(amountMinor);
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: currencyCode,
    minimumFractionDigits: exponent,
    maximumFractionDigits: exponent,
  }).format(amountMinor / 10 ** exponent);
}

/**
 * Formats a positive amount with an explicit plus sign and keeps the
 * formatted minus sign of negative amounts.
 *
 * @param {number} amountMinor integer amount in minor units
 * @param {string} currencyCode USD or BRL
 * @param {string} [locale] BCP 47 locale, en-US by default
 * @returns {string} signed currency string
 */
export function formatSigned(amountMinor, currencyCode, locale = 'en-US') {
  const formatted = formatMoney(amountMinor, currencyCode, locale);
  return amountMinor > 0 ? `+${formatted}` : formatted;
}

/**
 * Formats a fraction as a percentage.
 *
 * @param {number} fraction value where 1 renders as 100%
 * @param {string} [locale] BCP 47 locale, en-US by default
 * @param {number} [fractionDigits] fixed fraction digits, 1 by default
 * @returns {string} formatted percentage
 * @throws {TypeError} when the fraction is not a finite number
 */
export function formatPercent(fraction, locale = 'en-US', fractionDigits = 1) {
  if (!Number.isFinite(fraction)) {
    throw new TypeError(`Percent must be a finite number: ${String(fraction)}`);
  }
  return new Intl.NumberFormat(locale, {
    style: 'percent',
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(fraction);
}

/**
 * Formats a number with short compact notation, using a lowercase k suffix
 * for thousands so chart ticks and stat cards read consistently.
 *
 * @param {number} value finite number to format
 * @param {string} [locale] BCP 47 locale, en-US by default
 * @param {number} [fractionDigits] maximum compact fraction digits, 1 by default
 * @returns {string} compact number such as 12.3k or 1.2M
 * @throws {TypeError} when the value is not a finite number
 */
export function formatCompact(value, locale = 'en-US', fractionDigits = 1) {
  if (!Number.isFinite(value)) {
    throw new TypeError(`Value must be a finite number: ${String(value)}`);
  }
  return new Intl.NumberFormat(locale, {
    notation: 'compact',
    compactDisplay: 'short',
    minimumFractionDigits: 0,
    maximumFractionDigits: fractionDigits,
  })
    .format(value)
    .replace(/K/g, 'k');
}
