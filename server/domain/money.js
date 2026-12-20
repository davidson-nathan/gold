import { AppError } from '../errors.js';

const CURRENCY_EXPONENTS = Object.freeze({ USD: 2, BRL: 2, JPY: 0 });
const RATE_SCALE_DIGITS = 6;
const RATE_SCALE = 10n ** BigInt(RATE_SCALE_DIGITS);
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE = BigInt(Number.MIN_SAFE_INTEGER);

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validationError(message, field, detailMessage) {
  return new AppError('VALIDATION_ERROR', 400, message, [
    { field, message: detailMessage },
  ]);
}

function decimalError(field, detailMessage) {
  return validationError('Amount is not valid.', field, detailMessage);
}

function toSafeNumber(value, field) {
  if (value > MAX_SAFE || value < MIN_SAFE) {
    throw validationError(
      'Amount is out of range.',
      field,
      'Amount is too large.',
    );
  }
  return Number(value);
}

/** Splits a decimal number or string into an exact numerator and denominator. */
function parseDecimal(value, field) {
  let text;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw decimalError(field, 'Expected a finite decimal number.');
    }
    text = String(value);
  } else if (typeof value === 'string') {
    text = value.trim();
  } else {
    throw decimalError(field, 'Expected a decimal number.');
  }

  const match = /^([+-])?(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) {
    throw decimalError(field, 'Expected a decimal number.');
  }

  const fraction = match[3] ?? '';
  const digits = `${match[2]}${fraction}`;
  const sign = match[1] === '-' ? -1n : 1n;
  return {
    numerator: BigInt(digits) * sign,
    denominator: 10n ** BigInt(fraction.length),
  };
}

/** Integer division that rounds ties away from zero (half-up for positives). */
function divideRoundHalfUp(numerator, denominator) {
  const negative = numerator < 0n;
  const absolute = negative ? -numerator : numerator;
  const quotient = absolute / denominator;
  const remainder = absolute % denominator;
  const rounded = remainder * 2n >= denominator ? quotient + 1n : quotient;
  return negative ? -rounded : rounded;
}

function decimalPlaces(value) {
  const text = String(value);
  const match = /^\d+(?:\.(\d+))?$/.exec(text);
  if (!match) {
    return Number.POSITIVE_INFINITY;
  }
  return match[1] ? match[1].length : 0;
}

function rateUnits(rate) {
  const { numerator, denominator } = parseDecimal(rate, 'fxRates');
  return (numerator * RATE_SCALE) / denominator;
}

function assertMinorUnits(minor, field) {
  if (!Number.isSafeInteger(minor)) {
    throw validationError(
      'Amount is not valid.',
      field,
      'Expected an integer number of minor units.',
    );
  }
}

function fxRatesError(details) {
  return new AppError(
    'VALIDATION_ERROR',
    400,
    'Exchange rates are not valid.',
    details,
  );
}

/** Number of decimal places used by a supported currency. */
export function currencyExponent(currency) {
  const exponent = CURRENCY_EXPONENTS[currency];
  if (exponent === undefined) {
    throw validationError(
      `Unsupported currency: ${String(currency)}.`,
      'currency',
      'Currency must be USD, BRL, or JPY.',
    );
  }
  return exponent;
}

/** Converts integer minor units to a decimal number in the currency unit. */
export function fromMinor(minor, currency) {
  const exponent = currencyExponent(currency);
  assertMinorUnits(minor, 'amount');
  return minor / 10 ** exponent;
}

/**
 * Converts a decimal number or string to integer minor units. More decimal
 * places than the currency exponent allows are rejected, as are NaN, infinite
 * and non-numeric values.
 */
export function toMinor(value, currency) {
  const exponent = currencyExponent(currency);
  const { numerator, denominator } = parseDecimal(value, 'amount');
  const scaled = numerator * 10n ** BigInt(exponent);
  if (scaled % denominator !== 0n) {
    throw decimalError(
      'amount',
      `Amount must have at most ${exponent} decimal places.`,
    );
  }
  return toSafeNumber(scaled / denominator, 'amount');
}

/**
 * Multiplies an integer amount in minor units by a decimal factor and rounds
 * the product half-up to whole minor units, using exact integer arithmetic.
 */
export function mulRound(factor, minor) {
  assertMinorUnits(minor, 'amount');
  const { numerator, denominator } = parseDecimal(factor, 'factor');
  return toSafeNumber(
    divideRoundHalfUp(BigInt(minor) * numerator, denominator),
    'amount',
  );
}

/**
 * Validates manual exchange rates expressed in currency units per 1 USD.
 * Validates USD-based rates. JPY may be omitted in older books.
 */
export function validateFxRates(fxRates) {
  if (!isPlainObject(fxRates)) {
    throw fxRatesError([
      { field: 'fxRates', message: 'Exchange rates must be an object.' },
    ]);
  }

  const details = [];
  const expectedKeys = Object.keys(CURRENCY_EXPONENTS);

  for (const key of Object.keys(fxRates)) {
    if (!expectedKeys.includes(key)) {
      details.push({
        field: 'fxRates',
        message: `Unknown exchange rate: ${key}.`,
      });
    }
  }

  if (!Object.hasOwn(fxRates, 'USD')) {
    details.push({ field: 'fxRates', message: 'USD rate is required.' });
  } else if (fxRates.USD !== 1) {
    details.push({ field: 'fxRates', message: 'USD rate must be 1.' });
  }

  for (const currency of ['BRL', 'JPY']) {
    if (!Object.hasOwn(fxRates, currency)) {
      if (currency === 'BRL') {
        details.push({ field: 'fxRates', message: 'BRL rate is required.' });
      }
      continue;
    }
    const rate = fxRates[currency];
    if (typeof rate !== 'number' || !Number.isFinite(rate)) {
      details.push({
        field: 'fxRates',
        message: `${currency} rate must be a finite number.`,
      });
    } else if (rate <= 0) {
      details.push({
        field: 'fxRates',
        message: `${currency} rate must be greater than 0.`,
      });
    } else if (decimalPlaces(rate) > RATE_SCALE_DIGITS) {
      details.push({
        field: 'fxRates',
        message: `${currency} rate must have at most ${RATE_SCALE_DIGITS} decimal places.`,
      });
    }
  }

  if (details.length > 0) {
    throw fxRatesError(details);
  }

  return Object.fromEntries(
    Object.keys(fxRates).map((key) => [key, fxRates[key]]),
  );
}

/**
 * Converts integer minor units between supported currencies using rates per
 * USD and rounds only the final result. Ties round half-up.
 */
export function convertMinor(minor, from, to, fxRates) {
  currencyExponent(from);
  currencyExponent(to);
  assertMinorUnits(minor, 'amount');

  if (from === to) {
    return minor;
  }

  const rates = validateFxRates(fxRates);
  const fromRate = rates[from];
  const toRate = rates[to];
  if (fromRate === undefined || toRate === undefined) {
    const missing = fromRate === undefined ? from : to;
    throw fxRatesError([
      { field: 'fxRates', message: `${missing} exchange rate is unavailable.` },
    ]);
  }
  const fromExponent = currencyExponent(from);
  const toExponent = currencyExponent(to);
  const numerator =
    BigInt(minor) * rateUnits(toRate) * 10n ** BigInt(toExponent);
  const denominator = rateUnits(fromRate) * 10n ** BigInt(fromExponent);
  const converted = divideRoundHalfUp(numerator, denominator);
  return toSafeNumber(converted, 'amount');
}

/** Converts minor units to the base currency described by settings. */
export function toBase(minor, currency, settings) {
  if (
    !isPlainObject(settings) ||
    typeof settings.currency !== 'string' ||
    settings.fxRates === undefined
  ) {
    throw validationError(
      'Settings are not valid.',
      'settings',
      'Expected settings with currency and fxRates.',
    );
  }
  return convertMinor(minor, currency, settings.currency, settings.fxRates);
}
