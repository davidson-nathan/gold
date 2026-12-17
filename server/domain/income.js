import { monthRange } from './dates.js';
import { toBase } from './money.js';
import { expand } from './recurring.js';

/**
 * Exact non-negative decimal fraction of a number, as BigInt parts, so percent
 * shares are computed without binary floating-point drift. A value that is not
 * a plain decimal counts as zero.
 */
function decimalFraction(value) {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(String(value));
  if (!match) {
    return { numerator: 0n, denominator: 1n };
  }
  const fraction = match[2] ?? '';
  return {
    numerator: BigInt(`${match[1]}${fraction}`),
    denominator: 10n ** BigInt(fraction.length),
  };
}

/**
 * Percent shares of an amount in integer minor units, in bucket order.
 *
 * Every exact share is floored, then the remaining minor units (the difference
 * between the floored total percent share and the sum of the floors) go one by
 * one to the buckets with the largest fractional remainder, ties resolved by
 * bucket order. The shares therefore sum to the floored total percent share and
 * never exceed the amount.
 */
function percentShares(amount, buckets) {
  if (buckets.length === 0) {
    return [];
  }

  const fractions = buckets.map((bucket) => decimalFraction(bucket.value));
  const scale = fractions.reduce(
    (max, fraction) =>
      fraction.denominator > max ? fraction.denominator : max,
    1n,
  );
  const numerators = fractions.map(
    (fraction) => fraction.numerator * (scale / fraction.denominator),
  );
  const denominator = scale * 100n;
  const total = BigInt(amount);

  const exact = numerators.map((numerator) => {
    const product = total * numerator;
    return { floor: product / denominator, remainder: product % denominator };
  });
  const shares = exact.map((item) => item.floor);
  const percentTotal = numerators.reduce(
    (sum, numerator) => sum + numerator,
    0n,
  );
  const target = (total * percentTotal) / denominator;
  const leftover = target - shares.reduce((sum, share) => sum + share, 0n);

  const order = exact
    .map((item, index) => ({ index, remainder: item.remainder }))
    .sort((left, right) => {
      if (left.remainder !== right.remainder) {
        return left.remainder > right.remainder ? -1 : 1;
      }
      return left.index - right.index;
    });

  const count = Number(leftover);
  for (let index = 0; index < count; index += 1) {
    shares[order[index % order.length].index] += 1n;
  }

  return shares.map(Number);
}

/**
 * Resolves allocation buckets against an amount in integer minor units of the
 * rule currency. Percent buckets are resolved first, then fixed buckets, each
 * part rounded to whole minor units and capped by what is still unallocated, so
 * the parts never exceed the amount. Returns the buckets in resolution order
 * with their resolved `amount`, plus the allocated total.
 */
export function splitAllocations(allocations = [], amount = 0) {
  const percents = allocations.filter((bucket) => bucket.mode === 'percent');
  const fixed = allocations.filter((bucket) => bucket.mode !== 'percent');
  const percentAmounts = percentShares(amount, percents);

  const parts = [
    ...percents.map((bucket, index) => ({
      bucket,
      amount: percentAmounts[index],
    })),
    ...fixed.map((bucket) => ({
      bucket,
      amount: Math.max(0, Math.round(Number(bucket.value) || 0)),
    })),
  ];

  let remaining = amount;
  const buckets = parts.map(({ bucket, amount: part }) => {
    const resolved = Math.max(0, Math.min(part, remaining));
    remaining -= resolved;
    return {
      id: bucket.id,
      label: bucket.label,
      mode: bucket.mode,
      value: bucket.value,
      goalId: bucket.goalId ?? null,
      amount: resolved,
    };
  });

  return {
    total: buckets.reduce((sum, bucket) => sum + bucket.amount, 0),
    buckets,
  };
}

/**
 * Income plan of one month, all aggregate figures in the base currency.
 *
 * `expected` sums the recurring income occurrences of the month, expanded with
 * the recurring engine and converted with the current rates. `posted` sums the
 * income transactions of the month and `oneOff` the posted income without a
 * recurring rule. Each income rule reports its native `amount` and `currency`,
 * its occurrences, and its resolved allocation split in the rule currency.
 */
export function incomePlan(data, month) {
  const settings = data.settings;
  const { start, end } = monthRange(month);
  const rules = [];
  let expected = 0;

  for (const rule of data.recurring ?? []) {
    if (rule.type !== 'income') {
      continue;
    }
    const occurrences = expand(rule, { from: start, to: end }).map((date) => ({
      date,
      amount: rule.amount,
    }));
    const native = occurrences.reduce(
      (sum, occurrence) => sum + occurrence.amount,
      0,
    );
    const expectedBase = toBase(native, rule.currency, settings);
    expected += expectedBase;
    const split = splitAllocations(rule.allocations ?? [], rule.amount);
    rules.push({
      ruleId: rule.id,
      name: rule.name,
      accountId: rule.accountId,
      currency: rule.currency,
      amount: rule.amount,
      occurrences,
      expected: native,
      expectedBase,
      split: split.buckets,
      splitTotal: split.total,
    });
  }

  let posted = 0;
  let oneOff = 0;
  for (const transaction of data.transactions ?? []) {
    if (transaction.kind !== 'income') {
      continue;
    }
    if (transaction.date < start || transaction.date > end) {
      continue;
    }
    const base = toBase(transaction.amount, transaction.currency, settings);
    posted += base;
    if (!transaction.recurringId) {
      oneOff += base;
    }
  }

  return {
    month,
    currency: settings.currency,
    expected,
    posted,
    oneOff,
    rules,
  };
}
