import { AppError } from '../../errors.js';
import { mulRound } from '../money.js';

export function fail(message, status = 400) {
  throw new AppError(
    status === 409 ? 'BUSINESS_CONFLICT' : 'BUSINESS_VALIDATION',
    status,
    message,
  );
}

export function text(value, label, max = 120) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max)
    fail(`Enter a valid ${label}.`);
  return value.trim();
}

export function date(value) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  )
    fail('Enter a valid accounting date.');
  return value;
}

export function integer(value, label = 'amount', min = 0) {
  if (!Number.isSafeInteger(value) || value < min)
    fail(`Enter a valid ${label} in integer units.`);
  return value;
}

export function sum(values) {
  const result = values.reduce((a, b) => a + BigInt(b), 0n);
  if (
    result > BigInt(Number.MAX_SAFE_INTEGER) ||
    result < BigInt(Number.MIN_SAFE_INTEGER)
  )
    fail('Amount exceeds the safe range.');
  return Number(result);
}

export function account(business, id, roles) {
  const result = business.accounts.find(
    (a) => a.id === id || (roles && a.role === id),
  );
  if (!result || !result.active || (roles && !roles.includes(result.role)))
    fail('Choose an active, appropriate account.');
  return result;
}

export function line(accountId, signed) {
  if (!Number.isSafeInteger(signed) || signed === 0)
    fail('Journal lines must have a nonzero integer amount.');
  return {
    accountId,
    debit: signed > 0 ? signed : 0,
    credit: signed < 0 ? -signed : 0,
  };
}

export function validateLines(business, lines, { historical = false } = {}) {
  if (!Array.isArray(lines) || lines.length < 2)
    fail('A journal needs at least two lines.');
  for (const l of lines) {
    if (
      !l ||
      !business.accounts.some(
        (a) => a.id === l.accountId && (historical || a.active),
      )
    )
      fail('Journal account is unavailable.');
    integer(l.debit);
    integer(l.credit);
    if (l.debit > 0 === l.credit > 0)
      fail('Each line must have one debit or credit.');
  }
  if (sum(lines.map((l) => l.debit)) !== sum(lines.map((l) => l.credit)))
    fail('Journal entry must balance.');
  return lines;
}

export function checkDate(business, value) {
  date(value);
  if (value < business.openingDate)
    fail('The date precedes the opening date.', 409);
  if (business.locks.some((lock) => lock.active && value <= lock.end))
    fail('This accounting period is closed.', 409);
}

export function quantity(value) {
  const s = String(value);
  if (!/^\d{1,9}(?:\.\d{1,3})?$/.test(s))
    fail('Quantity must be positive with at most three decimals.');
  const [whole, fraction = ''] = s.split('.');
  return integer(
    Number(whole) * 1000 + Number(fraction.padEnd(3, '0')),
    'quantity',
    1,
  );
}

export function priceLine(input, taxConfig) {
  const qty = quantity(input.quantity ?? '1');
  const unit = integer(input.unitPrice, 'unit price');
  const gross = mulRound(String(qty / 1000), unit);
  const discount = integer(input.discount ?? 0, 'discount');
  if (discount > gross) fail('Discount exceeds line value.');
  const rate =
    taxConfig && input.taxable ? integer(taxConfig.basisPoints, 'tax rate') : 0;
  if (rate > 10000) fail('Tax rate exceeds 100%.');
  const net = gross - discount;
  const tax = taxConfig?.inclusive
    ? Number(
        (BigInt(net) * BigInt(rate) + BigInt(10000 + rate) / 2n) /
          BigInt(10000 + rate),
      )
    : mulRound(String(rate / 10000), net);
  return {
    ...input,
    quantity: String(input.quantity ?? '1'),
    unitPrice: unit,
    discount,
    taxRate: rate,
    taxInclusive: Boolean(taxConfig?.inclusive),
    net: taxConfig?.inclusive ? net - tax : net,
    tax,
    total: taxConfig?.inclusive ? net : sum([net, tax]),
    qty,
  };
}

export function balance(business, accountId, through = '9999-12-31') {
  return sum(
    business.journal
      .filter((j) => j.date <= through)
      .flatMap((j) =>
        j.lines
          .filter((l) => l.accountId === accountId)
          .map((l) => l.debit - l.credit),
      ),
  );
}
