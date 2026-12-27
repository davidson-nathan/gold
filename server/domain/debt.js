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
  startDate = new Date().toISOString().slice(0, 10),
  horizonMonths = DEFAULT_HORIZON_MONTHS,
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
  for (let month = 1; month <= horizon && owed > 0; month += 1) {
    const openingBalance = owed;
    const interest = hasApr ? Math.round(openingBalance * (apr / 1200)) : null;
    if (interest !== null) {
      owed += interest;
      estimatedInterest += interest;
      if (minimumPayment < interest) insufficientMinimum = true;
    }
    const cap = owed;
    const minimum = Math.min(cap, Math.max(0, minimumPayment));
    const planned = Math.min(cap - minimum, Math.max(0, plannedPayment));
    const extra = Math.min(cap - minimum - planned, Math.max(0, extraPayment));
    const payment = minimum + planned + extra;
    const principal = interest === null ? payment : payment - interest;
    owed = Math.max(0, owed - payment);
    unusedPayment +=
      Math.max(0, minimumPayment - minimum) +
      Math.max(0, plannedPayment - planned) +
      Math.max(0, extraPayment - extra);
    if (interest !== null && owed > openingBalance) negativeAmortization = true;
    if (payment === 0 && openingBalance > 0) shortfall = openingBalance;
    rows.push({
      month,
      date: monthDate(startDate, month),
      openingBalance,
      interest,
      payment,
      principal,
      closingBalance: owed,
    });
    if (owed === 0) {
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
      : left.comparableBalance - right.comparableBalance;
  });
}

export function debtLedgerActivity(data, accountId) {
  let recordedPayments = 0;
  let newBorrowing = 0;
  for (const transaction of data.transactions ?? []) {
    if (transaction.status === 'pending') continue;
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
