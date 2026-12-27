import { createHash } from 'node:crypto';
import { addDays, daysInMonth, diffDays, monthOf } from './dates.js';
import { computeNextDue } from './recurring.js';

function hash(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function normalizePayee(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

function monthLength(date) {
  return daysInMonth(Number(date.slice(0, 4)), Number(date.slice(5, 7)));
}

function scheduleCandidates(items) {
  const first = items[0].date;
  const monthEnd = items.every(
    (item) => Number(item.date.slice(8)) >= monthLength(item.date) - 2,
  );
  const day = monthEnd
    ? 31
    : median(items.map((item) => Number(item.date.slice(8))));
  const base = { startDate: monthOf(first) + '-01', dayOfMonth: day };
  const candidates = [
    { frequency: 'weekly', startDate: first },
    { frequency: 'biweekly', startDate: first },
    ...['monthly', 'quarterly', 'yearly'].map((frequency) => ({
      ...base,
      frequency,
    })),
  ];
  const byMonth = new Map();
  for (const item of items) {
    const month = monthOf(item.date);
    const days = byMonth.get(month) ?? [];
    days.push(Number(item.date.slice(8)));
    byMonth.set(month, days);
  }
  const pair = [...byMonth.values()].find(
    (days) => days.length === 2 && days[1] - days[0] >= 10,
  );
  if (pair && items.length >= 4) {
    candidates.push({
      frequency: 'semimonthly',
      startDate: base.startDate,
      dayOfMonth: pair[0],
      secondDayOfMonth: pair[1],
    });
  }
  return candidates;
}

function scoreSchedule(items, rule) {
  const tolerance = ['weekly', 'biweekly'].includes(rule.frequency)
    ? 2
    : rule.frequency === 'yearly'
      ? 5
      : 3;
  const slots = [];
  let cursor = computeNextDue(rule, addDays(rule.startDate, -1));
  const end = addDays(items.at(-1).date, tolerance);
  while (cursor <= end && slots.length < 2000) {
    slots.push(cursor);
    cursor = computeNextDue(rule, cursor);
  }
  let previous = -1;
  let error = 0;
  let missing = 0;
  let adjacent = 0;
  let lastDate = null;
  for (const item of items) {
    let best = -1;
    let distance = Infinity;
    for (let i = previous + 1; i < slots.length; i++) {
      const delta = Math.abs(diffDays(item.date, slots[i]));
      if (delta < distance) {
        best = i;
        distance = delta;
      }
    }
    if (best < 0 || distance > tolerance) return null;
    if (previous >= 0) {
      const gap = best - previous;
      if (gap > 3) return null;
      if (gap === 1) adjacent++;
      missing += gap - 1;
    }
    error += distance / tolerance;
    previous = best;
    lastDate = slots[best];
  }
  if (adjacent < 2) return null;
  const score =
    1 - (0.18 * error) / items.length - (0.16 * missing) / (items.length - 1);
  return score >= 0.78 ? { score, lastDate } : null;
}

/** Read-only, deterministic suggestions based on cleared, unlinked expenses. */
export function detectRecurringBills(data, today) {
  const groups = new Map();
  for (const item of data.transactions ?? []) {
    if (
      item.kind !== 'expense' ||
      item.status !== 'cleared' ||
      item.recurringId ||
      item.date > today
    )
      continue;
    const payee = normalizePayee(item.payee);
    if (!payee) continue;
    const key = JSON.stringify([payee, item.accountId, item.currency]);
    const group = groups.get(key) ?? [];
    group.push(item);
    groups.set(key, group);
  }
  const existing = new Set(
    (data.recurring ?? [])
      .filter(
        (rule) => rule.active && ['bill', 'subscription'].includes(rule.type),
      )
      .map((rule) =>
        JSON.stringify([
          normalizePayee(rule.payee),
          rule.accountId,
          rule.currency,
        ]),
      ),
  );
  const dismissed = new Map(
    (data.recurringDismissals ?? []).map((item) => [
      item.suggestionKey,
      item.fingerprint,
    ]),
  );
  const suggestions = [];
  for (const [key, group] of groups) {
    if (existing.has(key) || group.length < 3) continue;
    const items = [...group]
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
      .slice(-24);
    if (new Set(items.map((item) => item.date)).size !== items.length) continue;
    let best = null;
    for (const rule of scheduleCandidates(items)) {
      const result = scoreSchedule(items, rule);
      if (result && (!best || result.score > best.score))
        best = { ...result, rule };
    }
    if (!best) continue;
    const nextAfterLast = computeNextDue(best.rule, best.lastDate);
    const following = computeNextDue(best.rule, nextAfterLast);
    if (following < today) continue;
    const suggestionKey = hash(key);
    const fingerprint = hash(
      items.map(({ id, date, amount, categoryId, categoryAllocations }) => [
        id,
        date,
        amount,
        categoryId,
        categoryAllocations ?? null,
      ]),
    );
    if (dismissed.get(suggestionKey) === fingerprint) continue;
    const amount = median(items.map((item) => item.amount));
    const variable = items.some(
      (item) => Math.abs(item.amount - amount) > Math.max(1, amount * 0.05),
    );
    const last = items.at(-1);
    const startDate = computeNextDue(
      best.rule,
      today > last.date ? addDays(today, -1) : last.date,
    );
    suggestions.push({
      suggestionKey,
      fingerprint,
      score: Number(best.score.toFixed(3)),
      payee: last.payee,
      accountId: last.accountId,
      currency: last.currency,
      categoryId:
        last.categoryId ?? last.categoryAllocations?.[0]?.categoryId ?? null,
      amount,
      variable,
      frequency: best.rule.frequency,
      dayOfMonth: best.rule.dayOfMonth ?? Number(last.date.slice(8)),
      secondDayOfMonth: best.rule.secondDayOfMonth ?? null,
      startDate,
      lastObservedDate: last.date,
      observationCount: items.length,
      samples: items
        .slice(-6)
        .reverse()
        .map(({ id, date, amount, currency }) => ({
          id,
          date,
          amount,
          currency,
        })),
      evidence: `${items.length} cleared expenses follow a ${best.rule.frequency} schedule.`,
    });
  }
  return suggestions.sort(
    (a, b) =>
      b.score - a.score || a.suggestionKey.localeCompare(b.suggestionKey),
  );
}
