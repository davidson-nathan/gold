export function localDate() {
  const d = new Date();
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
}

export function minor(value, currency) {
  const digits = currency === 'JPY' ? 0 : 2;
  const s = String(value ?? '').trim();
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(s);
  if (!match || (match[3]?.length ?? 0) > digits)
    throw new Error('Enter a valid currency amount.');
  const amount =
    BigInt(match[2]) * 10n ** BigInt(digits) +
    BigInt((match[3] ?? '').padEnd(digits, '0') || '0');
  const result = Number(match[1] ? -amount : amount);
  if (!Number.isSafeInteger(result)) throw new Error('Amount is too large.');
  return result;
}

export function money(value, currency) {
  return new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency,
  }).format(value / (currency === 'JPY' ? 1 : 100));
}

export function decimal(value, currency) {
  return String(value / (currency === 'JPY' ? 1 : 100));
}
