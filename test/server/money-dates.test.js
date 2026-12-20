import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AppError } from '../../server/errors.js';
import {
  convertMinor,
  currencyExponent,
  fromMinor,
  mulRound,
  toBase,
  toMinor,
  validateFxRates,
} from '../../server/domain/money.js';
import {
  addDays,
  addMonths,
  daysInMonth,
  diffDays,
  formatDate,
  fromDayNumber,
  isLeapYear,
  monthOf,
  monthRange,
  toDayNumber,
  today,
  weekday,
} from '../../server/domain/dates.js';

function expectValidationError(run) {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof AppError, 'expected an AppError');
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.equal(error.status, 400);
    assert.ok(Array.isArray(error.details), 'expected validation details');
    return error;
  }
  assert.fail('Expected a validation error.');
}

function expectFxRatesError(run) {
  const error = expectValidationError(run);
  assert.ok(
    error.details.every((detail) => detail.field === 'fxRates'),
    'expected every detail to name fxRates',
  );
  return error;
}

describe('money', () => {
  it('returns minor-unit exponents for supported currencies', () => {
    assert.equal(currencyExponent('USD'), 2);
    assert.equal(currencyExponent('BRL'), 2);
    assert.equal(currencyExponent('JPY'), 0);
  });

  it('rejects unsupported currencies in currencyExponent', () => {
    for (const code of ['EUR']) {
      expectValidationError(() => currencyExponent(code));
    }
  });

  it('round trips fromMinor and toMinor', () => {
    for (const minor of [0, 1, 999, 12345, 54000, -2500]) {
      assert.equal(toMinor(fromMinor(minor, 'USD'), 'USD'), minor);
    }
  });

  it('round trips whole JPY minor units', () => {
    assert.equal(fromMinor(1234, 'JPY'), 1234);
    assert.equal(toMinor('1234', 'JPY'), 1234);
    assert.equal(toMinor(fromMinor(1234, 'JPY'), 'JPY'), 1234);
  });

  it('parses decimal strings and numbers in toMinor', () => {
    assert.equal(toMinor('54.00', 'BRL'), 5400);
    assert.equal(toMinor(5.4, 'BRL'), 540);
    assert.equal(toMinor('0.05', 'USD'), 5);
    assert.equal(toMinor('-12.34', 'USD'), -1234);
  });

  it('rejects more decimals than the currency allows', () => {
    const error = expectValidationError(() => toMinor('1.005', 'USD'));
    assert.equal(
      error.details[0].message,
      'Amount must have at most 2 decimal places.',
    );
  });

  it('rejects NaN, infinite and non-numeric amounts', () => {
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, 'abc', null]) {
      expectValidationError(() => toMinor(value, 'USD'));
    }
  });

  it('multiplies minor units and rounds half up', () => {
    assert.equal(mulRound(3, 3335), 10005);
    assert.equal(mulRound(0.1, 12345), 1235);
    assert.equal(mulRound('1.25', 4), 5);
  });

  it('rounds negative ties away from zero', () => {
    assert.equal(mulRound(-0.5, 3), -2);
  });

  it('returns the amount unchanged for a same-currency conversion', () => {
    assert.equal(
      convertMinor(10000, 'USD', 'USD', { USD: 1, BRL: 5.4 }),
      10000,
    );
    assert.equal(convertMinor(10000, 'USD', 'USD', {}), 10000);
    assert.equal(convertMinor(10000, 'USD', 'USD', undefined), 10000);
  });

  it('converts 10000 USD to 54000 BRL', () => {
    assert.equal(
      convertMinor(10000, 'USD', 'BRL', { USD: 1, BRL: 5.4 }),
      54000,
    );
  });

  it('converts 27000 BRL to 5000 USD', () => {
    assert.equal(convertMinor(27000, 'BRL', 'USD', { USD: 1, BRL: 5.4 }), 5000);
  });

  it('converts 12345 BRL to 2286 USD', () => {
    assert.equal(convertMinor(12345, 'BRL', 'USD', { USD: 1, BRL: 5.4 }), 2286);
  });

  it('converts every currency pair with currency exponents applied', () => {
    const rates = { USD: 1, BRL: 5.4, JPY: 150 };
    assert.equal(convertMinor(10000, 'USD', 'JPY', rates), 15000);
    assert.equal(convertMinor(15000, 'JPY', 'USD', rates), 10000);
    assert.equal(convertMinor(54000, 'BRL', 'JPY', rates), 15000);
    assert.equal(convertMinor(15000, 'JPY', 'BRL', rates), 54000);
  });

  it('rounds only after the complete rational conversion', () => {
    assert.equal(
      convertMinor(149, 'BRL', 'JPY', { USD: 1, BRL: 3, JPY: 1 }),
      0,
    );
    assert.equal(
      convertMinor(150, 'BRL', 'JPY', { USD: 1, BRL: 3, JPY: 1 }),
      1,
    );
  });

  it('rejects missing JPY rates and conversion overflow', () => {
    const missing = expectFxRatesError(() =>
      convertMinor(100, 'USD', 'JPY', { USD: 1, BRL: 5.4 }),
    );
    assert.match(missing.details[0].message, /JPY.*unavailable/);
    expectValidationError(() =>
      convertMinor(Number.MAX_SAFE_INTEGER, 'USD', 'BRL', {
        USD: 1,
        BRL: 5.4,
        JPY: 150,
      }),
    );
  });

  it('rounds a half minor unit up during conversion', () => {
    assert.equal(convertMinor(2, 'BRL', 'USD', { USD: 1, BRL: 4 }), 1);
  });

  it('rejects unsupported currencies during conversion', () => {
    expectValidationError(() =>
      convertMinor(100, 'USD', 'EUR', { USD: 1, BRL: 5.4 }),
    );
  });

  it('accepts valid exchange rates', () => {
    assert.deepEqual(validateFxRates({ USD: 1, BRL: 5.4, JPY: 150 }), {
      USD: 1,
      BRL: 5.4,
      JPY: 150,
    });
  });

  it('rejects a zero BRL rate', () => {
    expectFxRatesError(() => validateFxRates({ USD: 1, BRL: 0 }));
  });

  it('rejects a negative BRL rate', () => {
    expectFxRatesError(() => validateFxRates({ USD: 1, BRL: -2 }));
  });

  it('rejects a non-finite BRL rate', () => {
    expectFxRatesError(() =>
      validateFxRates({ USD: 1, BRL: Number.POSITIVE_INFINITY }),
    );
    expectFxRatesError(() => validateFxRates({ USD: 1, BRL: Number.NaN }));
  });

  it('rejects missing USD rate', () => {
    expectFxRatesError(() => validateFxRates({ BRL: 5.4 }));
  });

  it('rejects an extra exchange rate key', () => {
    expectFxRatesError(() => validateFxRates({ USD: 1, BRL: 5.4, EUR: 6 }));
  });

  it('rejects a USD rate other than 1', () => {
    expectFxRatesError(() => validateFxRates({ USD: 2, BRL: 5.4 }));
  });

  it('rejects a rate with 7 decimals', () => {
    expectFxRatesError(() => validateFxRates({ USD: 1, BRL: 5.4000001 }));
    expectFxRatesError(() =>
      validateFxRates({ USD: 1, BRL: 5.4, JPY: 150.0000001 }),
    );
  });

  it('rejects invalid JPY rates', () => {
    for (const JPY of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expectFxRatesError(() => validateFxRates({ USD: 1, BRL: 5.4, JPY }));
    }
  });

  it('reports fxRates details for invalid rates', () => {
    const error = expectFxRatesError(() => validateFxRates({ USD: 1, BRL: 0 }));
    assert.equal(error.details[0].field, 'fxRates');
  });

  it('rejects invalid rates during conversion with fxRates details', () => {
    const error = expectFxRatesError(() =>
      convertMinor(100, 'USD', 'BRL', { USD: 1, BRL: 0 }),
    );
    assert.equal(error.details[0].field, 'fxRates');
  });

  it('converts to the base currency with toBase', () => {
    const usdSettings = {
      currency: 'USD',
      fxRates: { USD: 1, BRL: 5.4 },
    };
    assert.equal(toBase(54000, 'BRL', usdSettings), 10000);
    assert.equal(toBase(10000, 'USD', usdSettings), 10000);

    const brlSettings = {
      currency: 'BRL',
      fxRates: { USD: 1, BRL: 5.4 },
    };
    assert.equal(toBase(10000, 'USD', brlSettings), 54000);
    assert.equal(toBase(27000, 'BRL', brlSettings), 27000);
  });
});

describe('dates', () => {
  it('round trips day numbers across a year boundary', () => {
    const lastDay = toDayNumber('2026-12-31');
    assert.equal(fromDayNumber(lastDay), '2026-12-31');
    assert.equal(fromDayNumber(lastDay + 1), '2027-01-01');
    assert.equal(toDayNumber('2027-01-01') - lastDay, 1);
    assert.equal(fromDayNumber(toDayNumber('1970-01-01')), '1970-01-01');
  });

  it('adds and subtracts days', () => {
    assert.equal(addDays('2026-12-31', 1), '2027-01-01');
    assert.equal(addDays('2026-01-01', -1), '2025-12-31');
    assert.equal(addDays('2026-06-15', 0), '2026-06-15');
    assert.equal(addDays('2024-02-28', 1), '2024-02-29');
  });

  it('computes the difference in whole days', () => {
    assert.equal(diffDays('2026-03-01', '2026-02-28'), 1);
    assert.equal(diffDays('2026-02-28', '2026-03-01'), -1);
    assert.equal(diffDays('2026-06-15', '2026-06-15'), 0);
  });

  it('clamps 2026-01-31 plus one month to February 28', () => {
    assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  });

  it('clamps 2024-01-31 plus one month to the leap day', () => {
    assert.equal(addMonths('2024-01-31', 1), '2024-02-29');
  });

  it('clamps 2026-03-31 plus one month to April 30', () => {
    assert.equal(addMonths('2026-03-31', 1), '2026-04-30');
  });

  it('adds months in both directions without clamping shorter days', () => {
    assert.equal(addMonths('2026-01-15', 2), '2026-03-15');
    assert.equal(addMonths('2026-12-31', 1), '2027-01-31');
    assert.equal(addMonths('2026-03-15', -4), '2025-11-15');
    assert.equal(addMonths('2026-01-31', -1), '2025-12-31');
  });

  it('returns the first and last date of a month', () => {
    assert.deepEqual(monthRange('2026-02'), {
      start: '2026-02-01',
      end: '2026-02-28',
    });
    assert.equal(monthRange('2026-12').end, '2026-12-31');
  });

  it('handles leap-year month ranges', () => {
    assert.deepEqual(monthRange('2024-02'), {
      start: '2024-02-01',
      end: '2024-02-29',
    });
  });

  it('returns the number of days in a month', () => {
    assert.equal(daysInMonth(2026, 2), 28);
    assert.equal(daysInMonth(2024, 2), 29);
    assert.equal(daysInMonth(2000, 2), 29);
    assert.equal(daysInMonth(1900, 2), 28);
    assert.equal(daysInMonth(2026, 4), 30);
    assert.equal(daysInMonth('2026-02'), 28);
  });

  it('detects leap years', () => {
    assert.equal(isLeapYear(2024), true);
    assert.equal(isLeapYear(2000), true);
    assert.equal(isLeapYear(1900), false);
    assert.equal(isLeapYear(2026), false);
  });

  it('returns the weekday with Sunday as 0', () => {
    assert.equal(weekday('2026-06-15'), 1);
    assert.equal(weekday('1970-01-01'), 4);
    assert.equal(weekday('2026-12-20'), 0);
  });

  it('returns the month of a date', () => {
    assert.equal(monthOf('2026-06-15'), '2026-06');
    assert.equal(monthOf('2026-01-09'), '2026-01');
  });

  it('derives the local today from an instant', () => {
    assert.equal(today(new Date(2026, 5, 15, 12, 30)), '2026-06-15');
    assert.equal(today(new Date(2026, 5, 15, 23, 59)), '2026-06-15');
    assert.equal(today(new Date(2026, 0, 1, 0, 0)), '2026-01-01');
  });

  it('formats a date per locale without shifting the day', () => {
    const en = formatDate('2026-06-15', 'en-US');
    const pt = formatDate('2026-06-15', 'pt-BR');

    assert.match(en, /2026/);
    assert.match(en, /Jun/);
    assert.match(pt, /2026/);
    assert.notEqual(en, pt);
  });

  it('rejects impossible calendar input', () => {
    expectValidationError(() => toDayNumber('2026-02-30'));
    expectValidationError(() => toDayNumber('2026-13-01'));
    expectValidationError(() => fromDayNumber(1.5));
    expectValidationError(() => daysInMonth('2026-13'));
    expectValidationError(() => addDays('2026-06-15', 1.5));
    expectValidationError(() => addMonths('2026-06-15', 1.5));
  });
});
