// Category allocations are expressed in the transaction's native minor units.
export function categoryParts(transaction) {
  if (transaction.categoryAllocations?.length) {
    return transaction.categoryAllocations.map(({ categoryId, amount }) => ({
      categoryId,
      amount,
    }));
  }
  return [
    { categoryId: transaction.categoryId ?? null, amount: transaction.amount },
  ];
}

// Convert cumulative amounts so rounding never changes the converted parent total.
export function convertedCategoryParts(transaction, convert) {
  let cumulative = 0;
  let converted = 0;
  return categoryParts(transaction).map((part) => {
    cumulative += part.amount;
    const next = convert({ ...transaction, amount: cumulative });
    const amount = next - converted;
    converted = next;
    return { ...transaction, categoryId: part.categoryId, amount };
  });
}
