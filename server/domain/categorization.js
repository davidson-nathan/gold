function foldPayee(payee) {
  return payee.trim().toLowerCase();
}

/**
 * Suggests a category from an explicit payee rule or posted transaction history.
 */
export function suggestCategory(store, { payee, kind }) {
  const foldedPayee = foldPayee(payee);
  const rule = (store.categoryRules ?? []).find(
    (item) => foldPayee(item.payee) === foldedPayee && item.kind === kind,
  );

  if (rule) {
    return { categoryId: rule.categoryId, source: 'rule', rule };
  }

  const counts = new Map();
  let count = 0;
  for (const transaction of store.transactions ?? []) {
    if (
      transaction.kind !== kind ||
      foldPayee(transaction.payee) !== foldedPayee ||
      transaction.status === 'pending' ||
      transaction.categoryId == null ||
      transaction.categoryAllocations?.length
    ) {
      continue;
    }
    count += 1;
    counts.set(
      transaction.categoryId,
      (counts.get(transaction.categoryId) ?? 0) + 1,
    );
  }

  if (count < 3) {
    return { categoryId: null, source: null, rule: null };
  }

  for (const [categoryId, categoryCount] of counts) {
    if (categoryCount > count / 2) {
      return { categoryId, source: 'history', rule: null };
    }
  }

  return { categoryId: null, source: null, rule: null };
}
