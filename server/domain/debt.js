import { convertMinor } from './money.js';

const DEFAULT_HORIZON_MONTHS = 600;
const CURRENCY_EXPONENTS = Object.freeze({ USD: 2, BRL: 2, JPY: 0 });

export function outstanding(balance) {
  return Math.max(0, -balance);
}

export function paidOff(balance) {
  return balance >= 0;
}

/**
 * Models monthly interest at APR / 12, rounded to whole minor units. Minimum
 * is applied first, then planned payment, then extra payment; each is capped
 * at the remaining amount owed. No new borrowing is modeled.
 */
export function payoffSchedule({
  balance,
  apr,
  minimumPayment = 0,
  plannedPayment = 0,
  extraPayment = 0,
  extraPayments = null,
  startDate = new Date().toISOString().slice(0, 10),
  horizonMonths = DEFAULT_HORIZON_MONTHS,
  newCharges = null,
}) {
  let owed = outstanding(balance);
  const rows = [];
  let estimatedInterest = 0;
  let payoffMonth = owed === 0 ? 0 : null;
  let shortfall = 0;
  let unusedPayment = 0;
  let insufficientMinimum = false;
  let negativeAmortization = false;
  const hasApr = Number.isFinite(apr) && apr >= 0;
  const horizon = Math.max(0, Math.min(DEFAULT_HORIZON_MONTHS, horizonMonths));
  const lastChargeMonth = newCharges
    ? Math.max(0, ...Object.keys(newCharges).map(Number))
    : 0;
  if (owed === 0 && lastChargeMonth > 0) payoffMonth = null;
  for (
    let month = 1;
    month <= horizon && (owed > 0 || month <= lastChargeMonth);
    month += 1
  ) {
    const openingBalance = owed;
    const interest = hasApr ? Math.round(openingBalance * (apr / 1200)) : null;
    if (interest !== null) {
      owed += interest;
      estimatedInterest += interest;
      if (minimumPayment < interest) insufficientMinimum = true;
    }
    const charges = newCharges?.[month] ?? 0;
    owed += charges;
    const cap = owed;
    const minimum = Math.min(cap, Math.max(0, minimumPayment));
    const planned = Math.min(cap - minimum, Math.max(0, plannedPayment));
    const requestedExtra = extraPayment + (extraPayments?.[month] ?? 0);
    const extra = Math.min(
      cap - minimum - planned,
      Math.max(0, requestedExtra),
    );
    const payment = minimum + planned + extra;
    const principal = interest === null ? payment : payment - interest;
    owed = Math.max(0, owed - payment);
    unusedPayment +=
      Math.max(0, minimumPayment - minimum) +
      Math.max(0, plannedPayment - planned) +
      Math.max(0, requestedExtra - extra);
    if (interest !== null && owed > openingBalance + charges)
      negativeAmortization = true;
    if (payment === 0 && openingBalance > 0) shortfall = openingBalance;
    rows.push({
      month,
      date: monthDate(startDate, month - 1),
      openingBalance,
      ...(newCharges ? { newCharges: charges } : {}),
      interest,
      payment,
      principal,
      closingBalance: owed,
    });
    if (owed === 0 && month >= lastChargeMonth) {
      payoffMonth = month;
      break;
    }
  }
  return {
    months: rows,
    estimatedInterest: hasApr ? estimatedInterest : null,
    endingBalance: owed,
    payoffMonth,
    shortfall: payoffMonth === null ? owed : shortfall,
    insufficientMinimum,
    negativeAmortization,
    horizonNotReached: payoffMonth === null && owed > 0,
    interestKnown: hasApr,
    unusedPayment,
  };
}

function monthDate(startDate, offset) {
  const [year, month, day] = startDate.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1 + offset, day));
  if (date.getUTCDate() !== day) date.setUTCDate(0);
  return date.toISOString().slice(0, 10);
}

export function rankDebts(strategy, debts, fxRates = {}) {
  const items = debts.map((debt) => ({ ...debt }));
  if (strategy === 'highest-interest') {
    for (const debt of items) {
      debt.unranked = !Number.isFinite(debt.apr);
    }
    return items.sort((left, right) => {
      if (left.unranked !== right.unranked) return left.unranked ? 1 : -1;
      return (right.apr ?? 0) - (left.apr ?? 0);
    });
  }
  const rates = fxRates ?? {};
  for (const debt of items) {
    const exponent = CURRENCY_EXPONENTS[debt.currency] ?? 2;
    const rate = rates[debt.currency];
    debt.conversion = Number.isFinite(rate) ? { currency: 'USD', rate } : null;
    debt.comparableBalance = Number.isFinite(rate)
      ? Math.max(0, debt.balance) / 10 ** exponent / rate
      : null;
    debt.unranked = debt.comparableBalance === null;
  }
  return items.sort((left, right) => {
    if (left.unranked !== right.unranked) return left.unranked ? 1 : -1;
    if (left.currency !== right.currency && left.unranked) {
      return left.currency.localeCompare(right.currency);
    }
    return left.unranked
      ? left.balance - right.balance
      : left.comparableBalance - right.comparableBalance ||
          left.currency.localeCompare(right.currency);
  });
}

export function debtLedgerActivity(data, accountId, asOf = '9999-12-31') {
  let recordedPayments = 0;
  let newBorrowing = 0;
  for (const transaction of data.transactions ?? []) {
    if (
      ['pending', 'cancelled', 'void'].includes(transaction.status) ||
      transaction.date > asOf
    )
      continue;
    if (
      transaction.kind === 'transfer' &&
      transaction.toAccountId === accountId
    ) {
      recordedPayments += transaction.toAmount ?? 0;
    } else if (
      transaction.kind === 'expense' &&
      transaction.accountId === accountId
    ) {
      newBorrowing += transaction.amount ?? 0;
    }
  }
  return { recordedPayments, newBorrowing };
}

/**
 * Projects a ranked set of debts. Each month applies interest, reserves each
 * minimum, then rolls the remaining payment pool down the ranking.
 */
export function portfolioPayoff(
  debts,
  {
    currency,
    rates,
    extraBudget,
    startDate,
    horizonMonths = DEFAULT_HORIZON_MONTHS,
  },
) {
  const convert = (amount, from, to) => {
    try {
      return convertMinor(amount, from, to, rates);
    } catch {
      return null;
    }
  };
  const states = debts.map((debt) => ({
    ...debt,
    owed: debt.balance,
    interestTotal: 0,
    payoffMonth: debt.balance === 0 ? 0 : null,
    negativeAmortization: false,
    insufficientMinimum: false,
  }));
  const comparable = states.every(
    (d) => convert(d.balance, d.currency, currency) !== null,
  );
  const baseMinimums = states.reduce(
    (sum, d) => sum + (convert(d.minimum ?? 0, d.currency, currency) ?? 0),
    0,
  );
  const budget = baseMinimums + extraBudget;
  const horizon = Math.max(0, Math.min(DEFAULT_HORIZON_MONTHS, horizonMonths));
  for (
    let month = 1;
    month <= horizon && states.some((d) => d.owed > 0);
    month += 1
  ) {
    if (!comparable) break;
    let pool =
      month === 1
        ? states.reduce(
            (sum, d) =>
              sum +
              (convert(
                d.remainingMinimum ?? d.minimum ?? 0,
                d.currency,
                currency,
              ) ?? 0),
            extraBudget,
          )
        : budget;
    const opening = states.map((d) => d.owed);
    for (const d of states) {
      if (!d.owed) continue;
      const interest = d.apr == null ? 0 : Math.round((d.owed * d.apr) / 1200);
      d.interestTotal += interest;
      d.owed += interest;
      if ((d.minimum ?? 0) < interest) d.insufficientMinimum = true;
      const payment = Math.min(
        d.owed,
        month === 1 ? (d.remainingMinimum ?? d.minimum ?? 0) : (d.minimum ?? 0),
      );
      const cost = convert(payment, d.currency, currency) ?? 0;
      if (cost <= pool) {
        d.owed -= payment;
        pool -= cost;
      }
    }
    for (const d of states) {
      if (!d.owed || pool <= 0) continue;
      const payment = Math.min(
        d.owed,
        d.plannedPayment ?? 0,
        convert(pool, currency, d.currency) ?? 0,
      );
      const cost = convert(payment, d.currency, currency) ?? 0;
      if (cost <= pool) {
        d.owed -= payment;
        pool -= cost;
      }
    }
    for (const d of states) {
      if (!d.owed || pool <= 0) continue;
      const native = convert(pool, currency, d.currency) ?? 0;
      let payment = Math.min(d.owed, native);
      while (
        payment > 0 &&
        (convert(payment, d.currency, currency) ?? Infinity) > pool
      )
        payment -= 1;
      const cost = convert(payment, d.currency, currency) ?? 0;
      d.owed -= payment;
      pool -= cost;
    }
    states.forEach((d, index) => {
      if (!d.owed && d.payoffMonth === null) d.payoffMonth = month;
      if (d.owed > opening[index]) d.negativeAmortization = true;
    });
    if (states.every((d, index) => d.owed >= opening[index])) break;
  }
  return states.map((d) => ({
    accountId: d.accountId,
    payoffMonth: d.payoffMonth,
    payoffDate: d.payoffMonth ? monthDate(startDate, d.payoffMonth - 1) : null,
    estimatedInterest: d.apr == null ? null : d.interestTotal,
    endingBalance: d.owed,
    negativeAmortization: d.negativeAmortization,
    insufficientMinimum: d.insufficientMinimum,
    horizonNotReached: d.owed > 0,
  }));
}
