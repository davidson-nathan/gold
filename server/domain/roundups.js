const NON_POSTING_STATUSES = new Set(['pending', 'cancelled', 'void']);

export function roundUpTotal(store, goal, todayDate) {
  const markers = (store.contributions ?? [])
    .filter(
      (contribution) =>
        contribution.goalId === goal.id &&
        contribution.kind !== 'withdrawal' &&
        contribution.note === 'round-up',
    )
    .map((contribution) => contribution.date);
  const since = markers.length > 0 ? markers.sort().at(-1) : null;
  const transactions = (store.transactions ?? []).filter(
    (transaction) =>
      transaction.accountId === goal.roundUpAccountId &&
      transaction.kind === 'expense' &&
      !NON_POSTING_STATUSES.has(transaction.status) &&
      transaction.date <= todayDate &&
      (since === null || transaction.date > since),
  );
  const amount = transactions.reduce((total, transaction) => {
    const remainder = transaction.amount % goal.roundUpStep;
    return total + (remainder === 0 ? 0 : goal.roundUpStep - remainder);
  }, 0);

  return {
    amount,
    currency: goal.currency,
    transactionCount: transactions.length,
    since,
  };
}
