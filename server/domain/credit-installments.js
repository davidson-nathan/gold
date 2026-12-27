import { addMonths, daysInMonth } from './dates.js';
import { dueDateAfter } from './credit.js';

/** Divide minor units without losing cents. Earlier installments receive the remainder. */
export function splitInstallments(total, count) {
  if (
    !Number.isSafeInteger(total) ||
    total < 1 ||
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > 120 ||
    total < count
  )
    throw new RangeError(
      'Use a positive safe total and 1–120 installments, each at least one minor unit.',
    );
  const base = Math.floor(total / count);
  const remainder = total % count;
  return Array.from(
    { length: count },
    (_, index) => base + (index < remainder ? 1 : 0),
  );
}

export function installmentDates(firstMonth, count, day) {
  return Array.from({ length: count }, (_, index) => {
    const month = addMonths(firstMonth + '-01', index).slice(0, 7);
    if (month.length !== 7)
      throw new RangeError(
        'Billing schedule exceeds the supported date range.',
      );
    const date =
      month + '-' + String(Math.min(day, daysInMonth(month))).padStart(2, '0');
    return { month, expectedDate: date };
  });
}

export function installmentView(agreement, data) {
  const transactions = new Map(
    (data.transactions ?? []).map((tx) => [tx.id, tx]),
  );
  const card = data.accounts.find((account) => account.id === agreement.cardId);
  const items = agreement.items.map((item) => {
    const tx = transactions.get(item.transactionId);
    const status = item.cancelled
      ? 'cancelled'
      : item.transactionId
        ? !tx
          ? 'review'
          : tx.status === 'pending'
            ? 'pending'
            : 'billed'
        : 'unbilled';
    return {
      ...item,
      status,
      dueDate: card?.dueDay
        ? dueDateAfter(item.expectedDate, card.dueDay)
        : null,
      actualDate: tx?.date ?? null,
    };
  });
  const sum = (status) =>
    items
      .filter((item) => item.status === status)
      .reduce((n, item) => n + item.amount, 0);
  const next = items.find((item) => item.status === 'unbilled') ?? null;
  return {
    ...agreement,
    items,
    billedTotal: sum('billed'),
    pendingTotal: sum('pending'),
    unbilledTotal: sum('unbilled'),
    reviewTotal: sum('review'),
    next,
    remainingMonths: items.filter((item) => item.status === 'unbilled').length,
    refunds: agreement.refunds.map((refund) => ({
      ...refund,
      status: !transactions.has(refund.transactionId)
        ? 'review'
        : transactions.get(refund.transactionId).status,
    })),
    payoffReview: Boolean(
      agreement.payoffTransactionId &&
      !transactions.has(agreement.payoffTransactionId),
    ),
  };
}

/** Only unlinked, active items are forecasts. Linked ledger entries are handled by the ledger. */
export function installmentCommitments(data, { from, to, cardId } = {}) {
  return (data.creditInstallments ?? [])
    .filter((a) => !cardId || a.cardId === cardId)
    .flatMap((a) =>
      a.items
        .filter(
          (item) =>
            !item.cancelled &&
            !item.transactionId &&
            (!from || item.expectedDate >= from) &&
            (!to || item.expectedDate <= to),
        )
        .map((item) => ({
          agreementId: a.id,
          itemId: item.id,
          cardId: a.cardId,
          categoryId: a.categoryId,
          name: a.payee,
          currency: a.currency,
          amount: item.amount,
          date: item.expectedDate,
          month: item.month,
        })),
    );
}
