import { currencyExponent, toMinor } from './money.js';

/** Parse a leading amount without guessing the meaning of a single thousands separator. */
export function parseQuickLine(line, currency, locale = 'en-US') {
  const match = /^\s*([\d.,]+)(?:\s+(.+?))?\s*$/.exec(String(line));
  if (!match)
    return { error: 'Start with a positive amount, followed by a payee.' };
  const raw = match[1];
  const exponent = currencyExponent(currency);
  const decimal =
    new Intl.NumberFormat(locale)
      .formatToParts(1.1)
      .find((part) => part.type === 'decimal')?.value ?? '.';
  let normalized = raw;
  const separators = [...raw.matchAll(/[.,]/g)];
  if (separators.length) {
    const last = separators.at(-1);
    const fraction = raw.slice(last.index + 1);
    if (!fraction || !/^\d+$/.test(fraction))
      return { error: 'Clarify the amount in the review form.' };
    if (separators.length === 1 && fraction.length === 3) {
      return {
        error:
          'Ambiguous separator. Enter the amount explicitly in the review form.',
      };
    }
    if (fraction.length <= exponent) {
      const whole = raw.slice(0, last.index);
      const groups = whole.split(/[.,]/);
      if (
        groups.length > 1 &&
        (!/^\d{1,3}$/.test(groups[0]) ||
          groups.slice(1).some((g) => !/^\d{3}$/.test(g)) ||
          whole.includes(last[0]))
      ) {
        return { error: 'Invalid grouping in the amount.' };
      }
      normalized = groups.join('') + '.' + fraction;
    } else if (separators.length > 1 || fraction.length > exponent) {
      const groups = raw.split(/[.,]/);
      if (
        separators.some((s) => s[0] !== separators[0][0]) ||
        !/^\d{1,3}$/.test(groups[0]) ||
        groups.slice(1).some((g) => !/^\d{3}$/.test(g))
      ) {
        return { error: 'Clarify the amount in the review form.' };
      }
      normalized = groups.join('');
    }
  }
  try {
    const amount = toMinor(normalized, currency);
    if (amount <= 0) return { error: 'Amount must be positive.' };
    return { amount, payee: match[2] ?? '', decimal };
  } catch {
    return { error: 'Amount is out of range.' };
  }
}

export function matchEntryAccounts(text, accounts) {
  const needle = String(text).trim().toLocaleLowerCase();
  if (!needle) return [];
  const active = accounts.filter((account) => !account.archived);
  const exact = active.filter(
    (account) => account.name.toLocaleLowerCase() === needle,
  );
  return exact.length
    ? exact
    : active.filter((account) =>
        account.name.toLocaleLowerCase().includes(needle),
      );
}

/** TSV columns are date, kind, account, payee, amount, category, status. */
export function parseEntryTsv(text) {
  return String(text)
    .replace(/\r/g, '')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => line.split('\t').map((field) => field.trim()));
}
