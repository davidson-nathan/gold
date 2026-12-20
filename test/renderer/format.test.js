import { describe, expect, it } from 'vitest';
import {
  CURRENCIES,
  currencyExponent,
  formatCompact,
  formatMoney,
  formatPercent,
  formatSigned,
} from '../../src/lib/format.js';

describe('formatMoney', () => {
  it('formats USD amounts in en-US', () => {
    expect(formatMoney(123456, 'USD', 'en-US')).toBe('$1,234.56');
  });

  it('formats BRL amounts in en-US', () => {
    expect(formatMoney(123456, 'BRL', 'en-US')).toBe('R$1,234.56');
  });

  it('formats BRL amounts in pt-BR with a non-breaking space', () => {
    expect(formatMoney(123456, 'BRL', 'pt-BR')).toBe('R$\u00A01.234,56');
  });

  it('keeps the minus sign before the currency symbol', () => {
    expect(formatMoney(-123456, 'BRL', 'en-US')).toBe('-R$1,234.56');
  });

  it('formats zero with both decimals', () => {
    expect(formatMoney(0, 'USD', 'en-US')).toBe('$0.00');
  });

  it('throws for an unsupported currency', () => {
    expect(() => formatMoney(123456, 'EUR', 'en-US')).toThrow(RangeError);
    expect(() => formatMoney(123456, 'EUR', 'en-US')).toThrow(/EUR/);
  });

  it('rejects a non-integer minor amount', () => {
    expect(() => formatMoney(12.5, 'USD', 'en-US')).toThrow(TypeError);
  });
});

describe('formatSigned', () => {
  it('prefixes a positive amount with a plus sign', () => {
    expect(formatSigned(5000, 'USD', 'en-US')).toBe('+$50.00');
  });

  it('leaves the negative sign intact', () => {
    expect(formatSigned(-5000, 'BRL', 'en-US')).toBe('-R$50.00');
  });

  it('does not sign zero', () => {
    expect(formatSigned(0, 'USD', 'en-US')).toBe('$0.00');
  });
});

describe('formatPercent', () => {
  it('renders a fraction with one decimal', () => {
    expect(formatPercent(0.1234)).toBe('12.3%');
  });

  it('honours the requested fraction digits', () => {
    expect(formatPercent(0.1234, 'en-US', 0)).toBe('12%');
  });

  it('throws for a non-finite fraction', () => {
    expect(() => formatPercent(Number.NaN)).toThrow(TypeError);
  });
});

describe('formatCompact', () => {
  it('uses a lowercase k suffix for thousands', () => {
    expect(formatCompact(12345)).toBe('12.3k');
  });

  it('uses an M suffix for millions', () => {
    expect(formatCompact(1234567)).toBe('1.2M');
  });

  it('leaves small values unchanged', () => {
    expect(formatCompact(999)).toBe('999');
  });
});

describe('currencyExponent', () => {
  it('reports each supported currency exponent', () => {
    expect(currencyExponent('USD')).toBe(2);
    expect(currencyExponent('BRL')).toBe(2);
    expect(currencyExponent('JPY')).toBe(0);
    expect(formatMoney(1234, 'JPY')).toContain('1,234');
    expect(CURRENCIES).toEqual(['USD', 'BRL', 'JPY']);
  });

  it('throws for a currency outside the model', () => {
    expect(() => currencyExponent('EUR')).toThrow(RangeError);
  });
});
