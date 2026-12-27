import { installmentView } from '../domain/credit-installments.js';
import { randomUUID } from 'node:crypto';
import { currentCycleId } from './reserves.js';
import { reserveOccurrences } from '../domain/reserves.js';
import {
  addDays,
  diffDays,
  monthOf,
  monthRange,
  today as todayOf,
} from '../domain/dates.js';
import { accountBalances, CASH_ACCOUNT_TYPES } from '../domain/ledger.js';
import { splitAllocations } from '../domain/income.js';
import { mulRound, toBase } from '../domain/money.js';
import {
  computeNextDue,
  expand,
  monthlyEquivalent,
  toTransaction,
} from '../domain/recurring.js';
import { AppError, notFound } from '../errors.js';
import {
  RECURRING_SCHEMA,
  validateContribution,
  validateRecurring,
  validateStore,
  validateTransaction,
} from '../store/schema.js';
import { isValidMonth, validate } from '../validation.js';

const MAX_DUE_OCCURRENCES = 60;
const DEFAULT_UPCOMING_DAYS = 14;
const MAX_UPCOMING_DAYS = 366;
const NON_POSTING_STATUSES = new Set(['pending', 'cancelled', 'void']);
const SCHEDULE_FIELDS = Object.freeze([
  'frequency',
  'startDate',
  'dayOfMonth',
  'secondDayOfMonth',
  'endDate',
]);

function optional(rule) {
  return { ...rule, required: false };
}

const CREATE_SCHEMA = Object.freeze({
  type: RECURRING_SCHEMA.type,
  name: RECURRING_SCHEMA.name,
  amount: RECURRING_SCHEMA.amount,
  variable: optional(RECURRING_SCHEMA.variable),
  frequency: RECURRING_SCHEMA.frequency,
  startDate: RECURRING_SCHEMA.startDate,
  dayOfMonth: optional(RECURRING_SCHEMA.dayOfMonth),
  secondDayOfMonth: RECURRING_SCHEMA.secondDayOfMonth,
  endDate: RECURRING_SCHEMA.endDate,
  autoPost: optional(RECURRING_SCHEMA.autoPost),
  notifyDaysBefore: optional(RECURRING_SCHEMA.notifyDaysBefore),
  accountId: RECURRING_SCHEMA.accountId,
  toAccountId: RECURRING_SCHEMA.toAccountId,
  toAmount: RECURRING_SCHEMA.toAmount,
  categoryId: RECURRING_SCHEMA.categoryId,
  payee: RECURRING_SCHEMA.payee,
  note: RECURRING_SCHEMA.note,
  url: RECURRING_SCHEMA.url,
  allocations: RECURRING_SCHEMA.allocations,
});

const UPDATE_SCHEMA = Object.freeze({
  ...Object.fromEntries(
    Object.entries(CREATE_SCHEMA).map(([field, rule]) => [
      field,
      optional(rule),
    ]),
  ),
  active: { type: 'boolean', required: false },
});

const POST_SCHEMA = Object.freeze({
  amount: { type: 'number', int: true, min: 1, required: false },
  toAmount: { type: 'number', int: true, min: 1, required: false },
});

const APPLY_SCHEMA = Object.freeze({
  date: { type: 'date', required: true },
  amount: { type: 'number', int: true, min: 1, required: false },
});

function fieldError(message, field, detailMessage) {
  return new AppError('VALIDATION_ERROR', 400, message, [
    { field, message: detailMessage },
  ]);
}

function findAccount(store, id, field) {
  const account = (store.accounts ?? []).find((item) => item.id === id);
  if (!account) {
    throw fieldError(
      'Account is not valid.',
      field,
      field === 'toAccountId'
        ? 'Destination account does not exist.'
        : 'Account does not exist.',
    );
  }
  return account;
}

function checkCategory(store, categoryId, kind) {
  const category = (store.categories ?? []).find(
    (item) => item.id === categoryId,
  );
  if (!category) {
    throw fieldError(
      'Category is not valid.',
      'categoryId',
      'Category does not exist.',
    );
  }
  if (category.kind !== kind) {
    throw fieldError(
      'Category is not valid.',
      'categoryId',
      `Expected a ${kind} category.`,
    );
  }
  return category;
}

function rejectDestination(input) {
  for (const field of ['toAccountId', 'toAmount']) {
    if (input[field] !== undefined && input[field] !== null) {
      throw fieldError(
        'Recurring rule is not valid.',
        field,
        'Only a transfer carries a destination leg.',
      );
    }
  }
}

/**
 * Resolves the two currency legs of a transfer rule from its accounts. A
 * same-currency transfer moves the same amount on both legs; a cross-currency
 * transfer needs an explicit positive destination amount.
 */
function resolveTransferLegs(
  draft,
  accountId,
  toAccountId,
  amount,
  requestedToAmount,
  explicit,
) {
  const source = findAccount(draft, accountId, 'accountId');
  const target = findAccount(draft, toAccountId, 'toAccountId');
  const currency = source.currency;
  const toCurrency = target.currency;

  if (currency === toCurrency) {
    if (
      explicit &&
      requestedToAmount !== undefined &&
      requestedToAmount !== null &&
      requestedToAmount !== amount
    ) {
      throw fieldError(
        'Recurring rule is not valid.',
        'toAmount',
        'A same-currency transfer must move the same amount on both legs.',
      );
    }
    return { currency, toCurrency, toAmount: amount };
  }

  if (
    requestedToAmount === undefined ||
    requestedToAmount === null ||
    !(requestedToAmount > 0)
  ) {
    throw fieldError(
      'Transfer is not valid.',
      'toAmount',
      'A destination amount is required when the account currencies differ.',
    );
  }
  return { currency, toCurrency, toAmount: requestedToAmount };
}

/**
 * Validates income allocations: percent buckets sum to at most 100, and the
 * total split (fixed values plus the percent share of the amount) does not
 * exceed the amount being allocated.
 */
function checkAllocations(rule, amount) {
  const allocations = rule.allocations ?? [];
  if (allocations.length === 0) {
    return;
  }
  if (rule.type !== 'income') {
    throw fieldError(
      'Recurring rule is not valid.',
      'allocations',
      'Only income rules allocate income.',
    );
  }

  let percent = 0;
  let fixed = 0;
  for (const allocation of allocations) {
    if (allocation.mode === 'percent') {
      percent += allocation.value;
    } else {
      fixed += allocation.value;
    }
  }

  if (percent > 100) {
    throw fieldError(
      'Recurring rule is not valid.',
      'allocations',
      'Percent allocations must sum to at most 100.',
    );
  }

  const total = fixed + mulRound(percent / 100, amount);
  if (total > amount) {
    throw new AppError('UNPROCESSABLE', 422, 'Allocation exceeds the amount.', [
      {
        field: 'allocations',
        message:
          'ALLOCATION_EXCEEDS_AMOUNT: allocations must not exceed the amount.',
      },
    ]);
  }
}

function findRule(draft, id) {
  const rule = (draft.recurring ?? []).find((item) => item.id === id);
  if (!rule) {
    throw notFound('Recurring rule not found.');
  }
  return rule;
}

function maxDate(left, right) {
  if (!left) {
    return right;
  }
  if (!right) {
    return left;
  }
  return left > right ? left : right;
}

function firstValue(value) {
  return Array.isArray(value) ? value[0] : value;
}

function queryString(value) {
  const text = firstValue(value);
  return typeof text === 'string' && text.length > 0 ? text : undefined;
}

function queryBoolean(value, field) {
  const text = queryString(value);
  if (text === undefined) {
    return undefined;
  }
  if (text === 'true' || text === '1') {
    return true;
  }
  if (text === 'false' || text === '0') {
    return false;
  }
  throw fieldError('Query is not valid.', field, 'Expected true or false.');
}

function queryInteger(value, field, { min, max, fallback }) {
  const text = queryString(value);
  if (text === undefined) {
    return fallback;
  }
  if (!/^-?\d+$/.test(text)) {
    throw fieldError('Query is not valid.', field, 'Expected an integer.');
  }
  const parsed = Number.parseInt(text, 10);
  if (parsed < min || parsed > max) {
    throw fieldError(
      'Query is not valid.',
      field,
      `Expected an integer from ${min} to ${max}.`,
    );
  }
  return parsed;
}

function resolveMonth(query, now) {
  const value = firstValue(query?.month);
  if (value === undefined || value === '') {
    return monthOf(todayOf(now()));
  }
  if (!isValidMonth(value)) {
    throw fieldError(
      'Month is not valid.',
      'month',
      `Invalid month: ${String(value)}. Expected YYYY-MM.`,
    );
  }
  return value;
}

function isPosted(data, rule, date) {
  return (data.transactions ?? []).some(
    (transaction) =>
      transaction.recurringId === rule.id &&
      transaction.date === date &&
      !NON_POSTING_STATUSES.has(transaction.status),
  );
}

function occurrenceItem(rule, date, from) {
  return {
    ruleId: rule.id,
    name: rule.name,
    type: rule.type,
    date,
    daysUntil: diffDays(date, from),
    amount: rule.amount,
    currency: rule.currency,
    variable: rule.variable,
    accountId: rule.accountId,
    toAccountId: rule.toAccountId ?? null,
    toAmount: rule.toAmount ?? null,
    toCurrency: rule.toCurrency ?? null,
    categoryId: rule.categoryId ?? null,
    payee: rule.payee,
    monthlyEquivalent: monthlyEquivalent(rule),
  };
}

function sortOccurrences(items) {
  items.sort((left, right) => {
    if (left.date !== right.date) {
      return left.date < right.date ? -1 : 1;
    }
    if (left.name !== right.name) {
      return left.name < right.name ? -1 : 1;
    }
    return left.ruleId < right.ruleId ? -1 : left.ruleId > right.ruleId ? 1 : 0;
  });
}

/** Returns a month of expected recurring activity and liquid balances. */
export function calendar({ store, now = () => new Date() }, query = {}) {
  const month = resolveMonth(query, now);
  const range = monthRange(month);
  const today = todayOf(now());
  const data = store.data;
  const settings = data.settings;
  const deltaStart = today < range.start ? today : range.start;
  const occurrences = [];
  const deltaOccurrences = [];

  for (const rule of data.recurring ?? []) {
    if (!rule.active) {
      continue;
    }
    for (const date of expand(
      { ...rule, nextDue: null },
      { from: range.start, to: range.end },
    )) {
      const posted = isPosted(data, rule, date);
      if (!posted) {
        occurrences.push({ rule, date });
      }
    }
    for (const date of expand(rule, { from: deltaStart, to: range.end })) {
      const posted = isPosted(data, rule, date);
      if (!posted) {
        deltaOccurrences.push({ rule, date });
      }
    }
  }

  const reserves = reserveOccurrences(data, range.start, range.end);
  const futureReserves = reserveOccurrences(data, deltaStart, range.end);
  const linkedReserves = reserveOccurrences(data, range.start, range.end, {
    includeLinked: true,
  });
  const installmentItems = (data.creditInstallments ?? []).flatMap(
    (agreement) =>
      installmentView(agreement, data)
        .items.filter((item) => item.status !== 'cancelled')
        .map((item) => ({
          ruleId: item.id,
          agreementId: agreement.id,
          type: 'installment',
          name: agreement.payee,
          amount: item.amount,
          currency: agreement.currency,
          status: item.status,
          date: item.actualDate ?? item.expectedDate,
        })),
  );
  const days = [];
  for (let date = range.start; date <= range.end; date = addDays(date, 1)) {
    const items = occurrences
      .filter(
        (occurrence) =>
          occurrence.date === date &&
          occurrence.date >= range.start &&
          occurrence.date <= range.end,
      )
      .map(({ rule }) => occurrenceItem(rule, date, today));
    items.push(
      ...reserves
        .filter((r) => r.date === date)
        .map((r) => ({ ...r, ruleId: r.goalId })),
    );
    for (const reserve of linkedReserves.filter((r) => r.date === date)) {
      const goal = data.goals.find((g) => g.id === reserve.goalId);
      const item = items.find(
        (i) =>
          i.ruleId === goal?.reserve?.recurringRuleId && i.type !== 'reserve',
      );
      if (item) item.goalId = goal.id;
    }
    items.push(...installmentItems.filter((item) => item.date === date));
    sortOccurrences(items);

    const balances = accountBalances(data, { upTo: date });
    let expectedBalance = 0;
    for (const account of data.accounts ?? []) {
      if (CASH_ACCOUNT_TYPES.has(account.type)) {
        expectedBalance += toBase(
          balances[account.id] ?? 0,
          account.currency,
          settings,
        );
      }
    }

    if (date >= today) {
      for (const reserve of futureReserves) {
        if (reserve.date >= today && reserve.date <= date)
          expectedBalance -= toBase(reserve.amount, reserve.currency, settings);
      }
      for (const occurrence of deltaOccurrences) {
        if (occurrence.date < today || occurrence.date > date) {
          continue;
        }
        const { rule } = occurrence;
        if (rule.type === 'income') {
          expectedBalance += toBase(rule.amount, rule.currency, settings);
        } else if (rule.type === 'bill' || rule.type === 'subscription') {
          expectedBalance -= toBase(rule.amount, rule.currency, settings);
        } else if (rule.type === 'transfer') {
          const source = (data.accounts ?? []).find(
            (account) => account.id === rule.accountId,
          );
          const destination = (data.accounts ?? []).find(
            (account) => account.id === rule.toAccountId,
          );
          if (destination && CASH_ACCOUNT_TYPES.has(destination.type)) {
            expectedBalance += toBase(
              rule.toAmount ?? 0,
              rule.toCurrency,
              settings,
            );
          }
          if (source && CASH_ACCOUNT_TYPES.has(source.type)) {
            expectedBalance -= toBase(rule.amount, rule.currency, settings);
          }
        }
      }
    }
    days.push({ date, items, expectedBalance });
  }

  return { month, currency: settings.currency, days };
}

/** Returns active recurring occurrences within each rule's reminder window. */
export function reminders({ store, now = () => new Date() }) {
  const from = todayOf(now());
  const items = [];

  for (const rule of store.data.recurring ?? []) {
    if (!rule.active) {
      continue;
    }
    const to = addDays(from, rule.notifyDaysBefore);
    for (const date of expand(rule, { from, to })) {
      const daysUntil = diffDays(date, from);
      if (
        daysUntil < 0 ||
        daysUntil > rule.notifyDaysBefore ||
        isPosted(store.data, rule, date)
      ) {
        continue;
      }
      items.push({
        ruleId: rule.id,
        name: rule.name,
        type: rule.type,
        date,
        daysUntil,
        amount: rule.amount,
        currency: rule.currency,
      });
    }
  }

  sortOccurrences(items);
  return { items };
}

/**
 * Lists rules, optionally filtered by `type` and `active`. Each item carries
 * its monthly equivalent in the rule currency and converted to the base
 * currency, so the renderer never converts by itself.
 */
export function listRecurring({ store }, query = {}) {
  const type = queryString(query.type);
  const active = queryBoolean(query.active, 'active');
  const settings = store.data.settings;
  const items = (store.data.recurring ?? [])
    .filter((rule) => type === undefined || rule.type === type)
    .filter((rule) => active === undefined || rule.active === active)
    .map((rule) => {
      const monthly = monthlyEquivalent(rule);
      return {
        ...structuredClone(rule),
        monthlyEquivalent: monthly,
        monthlyEquivalentBase: toBase(monthly, rule.currency, settings),
      };
    });
  return { items };
}

/** Returns one rule. */
export function getRecurring({ store }, id) {
  return structuredClone(findRule(store.data, id));
}

/**
 * Creates a rule. The currency (and, for transfers, the destination currency
 * and amount) is copied from the accounts, `nextDue` is the first occurrence
 * from `startDate`, and the initial amount history records the starting
 * amount.
 */
export async function createRecurring(
  { store, now = () => new Date(), beforeCreate },
  body,
) {
  const input = validate(body ?? {}, CREATE_SCHEMA);
  const timestamp = now().toISOString();
  let created;

  await store.update((draft) => {
    beforeCreate?.(draft);
    const source = findAccount(draft, input.accountId, 'accountId');
    const startDate = input.startDate;
    const rule = {
      id: randomUUID(),
      type: input.type,
      name: input.name,
      amount: input.amount,
      currency: source.currency,
      variable: input.variable ?? false,
      frequency: input.frequency,
      startDate,
      dayOfMonth: input.dayOfMonth ?? Number(startDate.slice(8)),
      secondDayOfMonth: input.secondDayOfMonth ?? null,
      endDate: input.endDate ?? null,
      autoPost: input.autoPost ?? true,
      notifyDaysBefore: input.notifyDaysBefore ?? 3,
      accountId: input.accountId,
      toAccountId: null,
      toAmount: null,
      toCurrency: null,
      categoryId: null,
      payee: input.payee,
      note: input.note ?? null,
      url: input.url ?? null,
      allocations: input.allocations ?? [],
      amountHistory: [{ date: startDate, amount: input.amount }],
      nextDue: null,
      lastPostedDate: null,
      postedCount: 0,
      active: true,
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    if (rule.type === 'transfer') {
      rule.toAccountId = input.toAccountId;
      Object.assign(
        rule,
        resolveTransferLegs(
          draft,
          rule.accountId,
          input.toAccountId,
          rule.amount,
          input.toAmount,
          input.toAmount !== undefined && input.toAmount !== null,
        ),
      );
    } else {
      rejectDestination(input);
      if (!input.categoryId) {
        throw fieldError(
          'Recurring rule is not valid.',
          'categoryId',
          'Field is required for income, bill and subscription rules.',
        );
      }
      checkCategory(
        draft,
        input.categoryId,
        rule.type === 'income' ? 'income' : 'expense',
      );
      rule.categoryId = input.categoryId;
    }

    checkAllocations(rule, rule.amount);

    rule.nextDue = computeNextDue(rule, addDays(startDate, -1));
    if (rule.endDate && rule.nextDue > rule.endDate) {
      rule.active = false;
    }

    created = validateRecurring(rule);
    draft.recurring.push(structuredClone(created));
    validateStore(draft);
  });

  return structuredClone(created);
}

/**
 * Updates a rule. A changed amount appends the previous amount to
 * `amountHistory`; a changed schedule (frequency, start date, days or end
 * date) recomputes `nextDue` from the day after the last posted date (or
 * today), so the cursor never moves behind a posted occurrence.
 */
export async function updateRecurring(
  { store, now = () => new Date(), guard = null },
  id,
  body,
) {
  const changes = validate(body ?? {}, UPDATE_SCHEMA);
  const instant = now();
  const timestamp = instant.toISOString();
  const day = todayOf(instant);
  let updated;

  await store.update((draft) => {
    if (guard) guard(draft);
    const index = (draft.recurring ?? []).findIndex((item) => item.id === id);
    if (index === -1) {
      throw notFound('Recurring rule not found.');
    }
    const current = draft.recurring[index];
    const next = {
      ...structuredClone(current),
      ...changes,
      updatedAt: timestamp,
    };

    if (changes.amount !== undefined && changes.amount !== current.amount) {
      next.amountHistory = [
        ...(current.amountHistory ?? []),
        { date: day, amount: current.amount },
      ];
    }

    if (next.type === 'transfer') {
      if (changes.categoryId !== undefined && changes.categoryId !== null) {
        throw fieldError(
          'Recurring rule is not valid.',
          'categoryId',
          'A transfer rule must not reference a category.',
        );
      }
      next.categoryId = null;
      Object.assign(
        next,
        resolveTransferLegs(
          draft,
          next.accountId,
          next.toAccountId,
          next.amount,
          changes.toAmount !== undefined ? changes.toAmount : next.toAmount,
          changes.toAmount !== undefined,
        ),
      );
    } else {
      next.toAccountId = null;
      next.toAmount = null;
      next.toCurrency = null;
      next.currency = findAccount(draft, next.accountId, 'accountId').currency;
      if (!next.categoryId) {
        throw fieldError(
          'Recurring rule is not valid.',
          'categoryId',
          'Field is required for income, bill and subscription rules.',
        );
      }
      checkCategory(
        draft,
        next.categoryId,
        next.type === 'income' ? 'income' : 'expense',
      );
    }

    checkAllocations(next, next.amount);

    if (SCHEDULE_FIELDS.some((field) => changes[field] !== undefined)) {
      const after = maxDate(next.lastPostedDate, addDays(day, -1));
      next.nextDue = computeNextDue(next, after);
    }

    if (next.active !== false && next.endDate && next.nextDue > next.endDate) {
      next.active = false;
    }

    updated = validateRecurring(next);
    draft.recurring[index] = structuredClone(updated);
    validateStore(draft);
  });

  return structuredClone(updated);
}

/** Deletes a rule and clears `recurringId` on the transactions it posted. */
export async function deleteRecurring({ store }, id) {
  await store.update((draft) => {
    if (!(draft.recurring ?? []).some((item) => item.id === id)) {
      throw notFound('Recurring rule not found.');
    }
    draft.recurring = draft.recurring.filter((item) => item.id !== id);
    for (const transaction of draft.transactions ?? []) {
      if (transaction.recurringId === id) {
        transaction.recurringId = null;
      }
    }
    validateStore(draft);
  });
}

/** Advances a rule after one occurrence was processed. */
function advanceRule(rule, occurrence) {
  if (rule.frequency === 'once') {
    rule.active = false;
    return;
  }
  rule.nextDue = computeNextDue(rule, occurrence);
  if (rule.endDate && rule.nextDue > rule.endDate) {
    rule.active = false;
  }
}

function postOccurrence(draft, rule, postingDate, timestamp, amount, legs) {
  const record = toTransaction(
    {
      ...rule,
      amount: amount ?? rule.amount,
      ...(legs ?? {}),
    },
    postingDate,
  );
  const transaction = validateTransaction({
    id: randomUUID(),
    ...record,
    createdAt: timestamp,
    updatedAt: timestamp,
  });

  draft.transactions.push(structuredClone(transaction));
  rule.lastPostedDate = postingDate;
  rule.postedCount += 1;
  rule.updatedAt = timestamp;
  advanceRule(rule, rule.nextDue);
  return transaction;
}

/**
 * Posts the next occurrence of one rule now, dated today. A variable rule
 * accepts an amount in the body and posts a pending transaction; a transfer
 * posts both currency legs stored on the rule.
 */
export async function postRecurring(
  { store, now = () => new Date() },
  id,
  body = {},
) {
  const input = validate(body ?? {}, POST_SCHEMA);
  const instant = now();
  const timestamp = instant.toISOString();
  const postingDate = todayOf(instant);
  let posted;

  await store.update((draft) => {
    const rule = findRule(draft, id);
    if (!rule.active) {
      throw fieldError(
        'Recurring rule is not active.',
        'id',
        'Only an active rule posts.',
      );
    }
    if (input.amount !== undefined && !rule.variable) {
      throw fieldError(
        'Recurring rule is not valid.',
        'amount',
        'Only a variable rule accepts an amount.',
      );
    }
    if (input.toAmount !== undefined) {
      if (rule.type !== 'transfer') {
        throw fieldError(
          'Recurring rule is not valid.',
          'toAmount',
          'Only a transfer carries a destination amount.',
        );
      }
      if (input.amount === undefined) {
        throw fieldError(
          'Recurring rule is not valid.',
          'toAmount',
          'A destination amount requires an amount.',
        );
      }
    }
    let legs;
    if (rule.type === 'transfer' && input.amount !== undefined) {
      legs = resolveTransferLegs(
        draft,
        rule.accountId,
        rule.toAccountId,
        input.amount,
        input.toAmount,
        input.toAmount !== undefined,
      );
    } else if (
      rule.type === 'transfer' &&
      rule.currency !== rule.toCurrency &&
      !(rule.toAmount > 0)
    ) {
      throw fieldError(
        'Transfer is not valid.',
        'toAmount',
        'A destination amount is required when the account currencies differ.',
      );
    }
    posted = postOccurrence(
      draft,
      rule,
      postingDate,
      timestamp,
      input.amount,
      legs,
    );
    validateStore(draft);
  });

  return posted;
}

/**
 * Posts every due occurrence of every active, auto-posting rule, up to 60
 * occurrences per rule. A rule still due after the cap is deactivated. All
 * rules commit in one store update, so a second call the same day posts
 * nothing.
 */
export async function postDue({ store, now = () => new Date() }) {
  const instant = now();
  const timestamp = instant.toISOString();
  const postingDate = todayOf(instant);
  const rules = store.data.recurring ?? [];
  const hasDue = rules.some(
    (rule) =>
      rule.active && rule.autoPost !== false && rule.nextDue <= postingDate,
  );
  if (!hasDue) {
    return { posted: 0 };
  }

  let posted = 0;
  await store.update((draft) => {
    for (const rule of draft.recurring ?? []) {
      if (!rule.active || rule.autoPost === false) {
        continue;
      }
      let count = 0;
      while (
        rule.active &&
        rule.nextDue <= postingDate &&
        count < MAX_DUE_OCCURRENCES
      ) {
        postOccurrence(draft, rule, postingDate, timestamp);
        count += 1;
      }
      if (rule.active && rule.nextDue <= postingDate) {
        rule.active = false;
      }
      posted += count;
    }
    validateStore(draft);
  });

  return { posted };
}

/** Advances `nextDue` without posting a transaction. */
export async function skipRecurring({ store, now = () => new Date() }, id) {
  const timestamp = now().toISOString();
  let updated;

  await store.update((draft) => {
    const index = (draft.recurring ?? []).findIndex((item) => item.id === id);
    if (index === -1) {
      throw notFound('Recurring rule not found.');
    }
    const rule = draft.recurring[index];
    rule.updatedAt = timestamp;
    if (rule.frequency === 'once') {
      rule.active = false;
    } else {
      rule.nextDue = computeNextDue(rule, rule.nextDue);
      if (rule.endDate && rule.nextDue > rule.endDate) {
        rule.active = false;
      }
    }
    updated = validateRecurring(rule);
    draft.recurring[index] = structuredClone(updated);
    validateStore(draft);
  });

  return structuredClone(updated);
}

/**
 * Expands every active rule into the day window that starts today and spans
 * `days` dates (default 14, today included as day one), sorted by date. Each
 * item carries the rule's native currency legs and the days until it occurs.
 */
export function upcoming({ store, now = () => new Date() }, query = {}) {
  const days = queryInteger(query.days, 'days', {
    min: 1,
    max: MAX_UPCOMING_DAYS,
    fallback: DEFAULT_UPCOMING_DAYS,
  });
  const from = todayOf(now());
  const to = addDays(from, days - 1);
  const items = [];

  for (const rule of store.data.recurring ?? []) {
    for (const date of expand(rule, { from, to })) {
      items.push({
        ruleId: rule.id,
        name: rule.name,
        type: rule.type,
        date,
        daysUntil: diffDays(date, from),
        amount: rule.amount,
        currency: rule.currency,
        variable: rule.variable,
        accountId: rule.accountId,
        toAccountId: rule.toAccountId ?? null,
        toAmount: rule.toAmount ?? null,
        toCurrency: rule.toCurrency ?? null,
        categoryId: rule.categoryId ?? null,
        payee: rule.payee,
        monthlyEquivalent: monthlyEquivalent(rule),
      });
    }
  }

  items.sort((left, right) => {
    if (left.date !== right.date) {
      return left.date < right.date ? -1 : 1;
    }
    if (left.name !== right.name) {
      return left.name < right.name ? -1 : 1;
    }
    return left.ruleId < right.ruleId ? -1 : left.ruleId > right.ruleId ? 1 : 0;
  });

  return { items };
}

/**
 * Posts one income occurrence at an explicit date with an optional amount
 * override and funds the goal-linked allocation buckets. Percent buckets
 * resolve against the effective amount, every part is in whole minor units and
 * the parts never exceed it. Each goal bucket records a contribution in the
 * goal currency and, when the goal's linked account differs from the rule's
 * account, the matching transfer. A goal in another currency is rejected
 * instead of assuming a rate. Everything commits in one validated store update.
 */
export async function applyAllocations(
  { store, now = () => new Date() },
  id,
  body,
) {
  const input = validate(body ?? {}, APPLY_SCHEMA);
  const timestamp = now().toISOString();
  let result;

  await store.update((draft) => {
    const rule = findRule(draft, id);
    if (rule.type !== 'income') {
      throw fieldError(
        'Recurring rule is not valid.',
        'id',
        'Only an income rule allocates income.',
      );
    }

    const amount = input.amount ?? rule.amount;
    checkAllocations(rule, amount);

    const { buckets } = splitAllocations(rule.allocations ?? [], amount);
    const contributionIds = [];

    for (const bucket of buckets) {
      if (!bucket.goalId || bucket.amount <= 0) {
        continue;
      }
      const goal = (draft.goals ?? []).find(
        (item) => item.id === bucket.goalId,
      );
      if (!goal) {
        throw fieldError(
          'Allocation is not valid.',
          'allocations',
          'Goal does not exist.',
        );
      }
      if (goal.archived) {
        throw new AppError('IN_USE', 409, 'Goal is archived.', [
          {
            field: 'allocations',
            message: 'An archived goal accepts no contributions.',
          },
        ]);
      }
      if (goal.currency !== rule.currency) {
        throw fieldError(
          'Allocation is not valid.',
          'allocations',
          'The goal currency must match the rule currency; no exchange rate is assumed.',
        );
      }

      let transfer = null;
      if (goal.linkedAccountId && goal.linkedAccountId !== rule.accountId) {
        const source = findAccount(draft, rule.accountId, 'accountId');
        const destination = findAccount(
          draft,
          goal.linkedAccountId,
          'linkedAccountId',
        );
        transfer = validateTransaction({
          id: randomUUID(),
          date: input.date,
          kind: 'transfer',
          amount: bucket.amount,
          currency: source.currency,
          accountId: source.id,
          toAccountId: destination.id,
          toAmount: bucket.amount,
          toCurrency: destination.currency,
          categoryId: null,
          payee: `Allocation: ${goal.name}`.slice(0, 80),
          note: null,
          status: 'cleared',
          recurringId: null,
          tags: [],
          createdAt: timestamp,
          updatedAt: timestamp,
        });
        draft.transactions.push(structuredClone(transfer));
      }

      const contribution = validateContribution({
        id: randomUUID(),
        goalId: goal.id,
        ...(goal.reserve ? { cycleId: currentCycleId(goal) } : {}),
        date: input.date,
        amount: bucket.amount,
        currency: goal.currency,
        note: bucket.label ? `Allocation: ${bucket.label}` : null,
        transactionId: transfer ? transfer.id : null,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      draft.contributions.push(structuredClone(contribution));
      contributionIds.push(contribution.id);
    }

    const transaction = postOccurrence(
      draft,
      rule,
      input.date,
      timestamp,
      input.amount,
    );
    validateStore(draft);
    result = { transaction, contributionIds };
  });

  return result;
}
