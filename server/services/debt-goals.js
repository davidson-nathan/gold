import { installmentCommitments } from '../domain/credit-installments.js';
import { randomUUID } from 'node:crypto';
import { today } from '../domain/dates.js';
import { minPaymentFor } from '../domain/credit.js';
import { accountBalances, CASH_ACCOUNT_TYPES } from '../domain/ledger.js';
import {
  debtLedgerActivity,
  outstanding,
  paidOff,
  payoffSchedule,
  rankDebts,
} from '../domain/debt.js';
import { AppError, notFound } from '../errors.js';
import {
  DEBT_GOAL_SCHEMA,
  PLAN_SETTINGS_SCHEMA,
  validateDebtGoal,
  validatePlanSettings,
  validateStore,
} from '../store/schema.js';
import { validate } from '../validation.js';
import { createTransaction } from './transactions.js';

const CREATE_SCHEMA = Object.freeze({
  accountId: DEBT_GOAL_SCHEMA.accountId,
  currency: { ...DEBT_GOAL_SCHEMA.currency, required: false },
  minimumPayment: DEBT_GOAL_SCHEMA.minimumPayment,
  apr: DEBT_GOAL_SCHEMA.apr,
  plannedPayment: DEBT_GOAL_SCHEMA.plannedPayment,
  dueDay: DEBT_GOAL_SCHEMA.dueDay,
  archived: { type: 'boolean', required: false },
});
const UPDATE_SCHEMA = Object.freeze({
  accountId: { ...DEBT_GOAL_SCHEMA.accountId, required: false },
  currency: { ...DEBT_GOAL_SCHEMA.currency, required: false },
  minimumPayment: DEBT_GOAL_SCHEMA.minimumPayment,
  apr: DEBT_GOAL_SCHEMA.apr,
  plannedPayment: DEBT_GOAL_SCHEMA.plannedPayment,
  dueDay: DEBT_GOAL_SCHEMA.dueDay,
  archived: { type: 'boolean', required: false },
});
const SETTINGS_UPDATE_SCHEMA = Object.freeze(
  Object.fromEntries(
    Object.entries(PLAN_SETTINGS_SCHEMA).map(([key, rule]) => [
      key,
      { ...rule, required: false },
    ]),
  ),
);
const PAYMENT_SCHEMA = Object.freeze({
  fromAccountId: { type: 'uuid', required: true },
  amount: { type: 'number', required: true, int: true, min: 1 },
  currency: { type: 'currency', required: true },
  toAmount: { type: 'number', int: true, min: 1, required: false },
  toCurrency: { type: 'currency', required: false },
  date: { type: 'date', required: false },
  note: { type: 'string', nullable: true, maxLength: 500 },
});

function fieldError(message, field, detail) {
  return new AppError('VALIDATION_ERROR', 400, message, [
    { field, message: detail },
  ]);
}

function findGoal(data, id) {
  const goal = (data.debtGoals ?? []).find((item) => item.id === id);
  if (!goal) throw notFound('Debt goal not found.');
  return goal;
}

function findAccount(data, id, field = 'accountId') {
  const account = (data.accounts ?? []).find((item) => item.id === id);
  if (!account)
    throw fieldError('Account is not valid.', field, 'Account does not exist.');
  if (!['credit', 'loan'].includes(account.type)) {
    throw fieldError(
      'Account is not valid.',
      field,
      'A debt goal requires a credit or loan account.',
    );
  }
  return account;
}

function nextDueDate(day, now) {
  if (!day) return null;
  const current = today(now());
  const [year, month] = current.split('-').map(Number);
  let due = dueDate(year, month, day);
  if (due < current) due = dueDate(year, month + 1, day);
  return due;
}

function dueDate(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCDate() !== day) date.setUTCDate(0);
  return date.toISOString().slice(0, 10);
}

function goalView(data, goal, now) {
  const account = data.accounts.find((item) => item.id === goal.accountId);
  const asOf = today(now());
  const balance = accountBalances(data, { upTo: asOf })[goal.accountId] ?? 0;
  const debt = outstanding(balance);
  const apr = goal.apr ?? account?.apr ?? null;
  const activity = debtLedgerActivity(data, goal.accountId, asOf);
  const minimum =
    goal.minimumPayment ??
    (account?.type === 'credit' ? minPaymentFor(debt, account) : null);
  const schedule = payoffSchedule({
    balance,
    apr,
    minimumPayment: minimum ?? 0,
    plannedPayment: goal.plannedPayment ?? 0,
    startDate: today(now()),
  });
  return {
    ...structuredClone(goal),
    balance: debt,
    ledgerBalance: balance,
    currency: account?.currency ?? goal.currency,
    verifiedMinimumPayment: goal.minimumPayment ?? null,
    minimumPayment: minimum,
    minimumSource:
      goal.minimumPayment != null
        ? 'verified'
        : minimum != null
          ? 'estimated'
          : 'unknown',
    dueDate: nextDueDate(goal.dueDay ?? account?.dueDay, now),
    apr,
    aprSource:
      goal.apr !== null && goal.apr !== undefined
        ? 'verified'
        : account?.apr !== null && account?.apr !== undefined
          ? 'account'
          : 'unknown',
    plannedPayment: goal.plannedPayment ?? null,
    ...activity,
    estimatedPayoffMonth: schedule.payoffMonth,
    paidOff: paidOff(balance),
    archived: goal.archived,
    account: account
      ? {
          id: account.id,
          name: account.name,
          type: account.type,
          currency: account.currency,
          archived: account.archived,
        }
      : null,
  };
}

export function listDebtGoals({ store, now = () => new Date() }) {
  const data = store.data;
  const views = (data.debtGoals ?? []).map((goal) => goalView(data, goal, now));
  const ranked = rankDebts(
    data.planSettings?.debtStrategy ?? 'highest-interest',
    views,
    data.settings?.fxRates,
  );
  return {
    items: ranked,
  };
}

export function getDebtGoal({ store, now = () => new Date() }, id) {
  return goalView(store.data, findGoal(store.data, id), now);
}

export function reviewDebtGoals({ store, now = () => new Date() }) {
  const data = store.data;
  const balances = accountBalances(data, { upTo: today(now()) });
  const active = new Set(
    (data.debtGoals ?? [])
      .filter((goal) => !goal.archived)
      .map((goal) => goal.accountId),
  );
  return {
    items: (data.accounts ?? [])
      .filter(
        (account) =>
          ['credit', 'loan'].includes(account.type) &&
          !active.has(account.id) &&
          (!account.archived || outstanding(balances[account.id] ?? 0) > 0),
      )
      .map((account) => ({
        ...account,
        balance: outstanding(balances[account.id] ?? 0),
        ledgerBalance: balances[account.id] ?? 0,
        paidOff: paidOff(balances[account.id] ?? 0),
      })),
  };
}

export async function createDebtGoal({ store, now = () => new Date() }, body) {
  const input = validate(body ?? {}, CREATE_SCHEMA);
  let created;
  await store.update((draft) => {
    const account = findAccount(draft, input.accountId);
    if (input.currency !== undefined && input.currency !== account.currency) {
      throw fieldError(
        'Debt goal is not valid.',
        'currency',
        `Expected the account currency (${account.currency}).`,
      );
    }
    if (
      !input.archived &&
      draft.debtGoals.some(
        (goal) => goal.accountId === account.id && !goal.archived,
      )
    ) {
      throw new AppError(
        'IN_USE',
        409,
        'An active debt goal already exists for this account.',
        [
          {
            field: 'accountId',
            message: 'Archive the existing debt goal first.',
          },
        ],
      );
    }
    const goal = {
      id: randomUUID(),
      accountId: account.id,
      currency: input.currency ?? account.currency,
      minimumPayment: input.minimumPayment ?? null,
      apr: input.apr ?? null,
      plannedPayment: input.plannedPayment ?? null,
      dueDay: input.dueDay ?? null,
      archived: input.archived ?? false,
      createdAt: now().toISOString(),
    };
    created = validateDebtGoal(goal);
    draft.debtGoals.push(created);
    validateStore(draft);
  });
  return goalView(store.data, created, now);
}

export async function updateDebtGoal(
  { store, now = () => new Date() },
  id,
  body,
) {
  const changes = validate(body ?? {}, UPDATE_SCHEMA);
  let updated;
  await store.update((draft) => {
    const index = draft.debtGoals.findIndex((item) => item.id === id);
    if (index < 0) throw notFound('Debt goal not found.');
    const current = draft.debtGoals[index];
    const account = findAccount(draft, changes.accountId ?? current.accountId);
    if (
      changes.currency !== undefined &&
      changes.currency !== account.currency
    ) {
      throw fieldError(
        'Debt goal is not valid.',
        'currency',
        `Expected the account currency (${account.currency}).`,
      );
    }
    updated = validateDebtGoal({
      ...current,
      ...changes,
      accountId: account.id,
      currency:
        changes.currency ??
        (changes.accountId ? account.currency : current.currency),
    });
    draft.debtGoals[index] = updated;
    validateStore(draft);
  });
  return goalView(store.data, updated, now);
}

export async function deleteDebtGoal({ store }, id) {
  await store.update((draft) => {
    const index = draft.debtGoals.findIndex((item) => item.id === id);
    if (index < 0) throw notFound('Debt goal not found.');
    const goal = draft.debtGoals[index];
    const linkedHistory = (draft.transactions ?? []).some(
      (transaction) =>
        transaction.kind === 'transfer' &&
        transaction.toAccountId === goal.accountId,
    );
    if (!goal.archived && linkedHistory) {
      throw new AppError(
        'IN_USE',
        409,
        'Debt goal has linked payment history; archive it instead.',
        [{ field: 'accountId', message: 'Payment history must be preserved.' }],
      );
    }
    draft.debtGoals.splice(index, 1);
    validateStore(draft);
  });
}

export function getDebtPayoff(
  { store, now = () => new Date() },
  id,
  query = {},
) {
  const data = store.data;
  const goal = findGoal(data, id);
  const account = findAccount(data, goal.accountId);
  const rawExtra = Array.isArray(query.extraPayment)
    ? query.extraPayment[0]
    : query.extraPayment;
  let extraPayment = 0;
  if (rawExtra !== undefined && rawExtra !== '') {
    if (
      !/^\d+$/.test(String(rawExtra)) ||
      !Number.isSafeInteger(Number(rawExtra))
    ) {
      throw fieldError(
        'Query is not valid.',
        'extraPayment',
        'Expected a nonnegative integer amount.',
      );
    }
    extraPayment = Number(rawExtra);
  }
  const strategy = query.strategy ?? 'highest-interest';
  if (!['highest-interest', 'smallest-balance'].includes(strategy)) {
    throw fieldError(
      'Query is not valid.',
      'strategy',
      'Expected highest-interest or smallest-balance.',
    );
  }
  const balance =
    accountBalances(data, { upTo: today(now()) })[account.id] ?? 0;
  let newCharges = null;
  if (query.includeInstallments === '1') {
    const current = today(now());
    const [year, month] = current.split('-').map(Number);
    newCharges = {};
    const planned = installmentCommitments(data, { cardId: account.id });
    const linkedIds = new Set(
      (data.creditInstallments ?? [])
        .filter((a) => a.cardId === account.id)
        .flatMap((a) => a.items.map((i) => i.transactionId))
        .filter(Boolean),
    );
    const unposted = (data.transactions ?? [])
      .filter(
        (t) =>
          linkedIds.has(t.id) &&
          (t.status === 'pending' ||
            (t.status === 'cleared' && t.date > current)),
      )
      .map((t) => ({ amount: t.amount, month: t.date.slice(0, 7) }));
    for (const item of [...planned, ...unposted]) {
      const [y, m] = item.month.split('-').map(Number);
      const index = (y - year) * 12 + m - month + 1;
      const effectiveIndex = Math.max(1, index);
      if (effectiveIndex <= 600)
        newCharges[effectiveIndex] =
          (newCharges[effectiveIndex] ?? 0) + item.amount;
    }
  }
  return payoffSchedule({
    balance,
    apr: goal.apr ?? account.apr ?? null,
    minimumPayment:
      goal.minimumPayment ??
      (account.type === 'credit'
        ? minPaymentFor(outstanding(balance), account)
        : 0),
    plannedPayment: goal.plannedPayment ?? 0,
    extraPayment,
    ...(newCharges ? { newCharges } : {}),
    startDate: today(now()),
  });
}

export function getPlanSettings({ store }) {
  return structuredClone(store.data.planSettings);
}

export async function updatePlanSettings({ store }, body) {
  const changes = validate(body ?? {}, SETTINGS_UPDATE_SCHEMA);
  let updated;
  await store.update((draft) => {
    updated = validatePlanSettings({
      ...draft.planSettings,
      ...changes,
      id: 'plan-settings',
    });
    draft.planSettings = updated;
    validateStore(draft);
  });
  return structuredClone(updated);
}

export async function recordDebtPayment(
  { store, now = () => new Date() },
  id,
  body,
) {
  const input = validate(body ?? {}, PAYMENT_SCHEMA);
  const data = store.data;
  const goal = findGoal(data, id);
  if (goal.archived) {
    throw new AppError('IN_USE', 409, 'Debt goal is archived.', [
      { field: 'id', message: 'Archived debt goals do not accept payments.' },
    ]);
  }
  const destination = findAccount(data, goal.accountId);
  const source = data.accounts.find(
    (account) => account.id === input.fromAccountId,
  );
  if (!source || !CASH_ACCOUNT_TYPES.has(source.type)) {
    throw fieldError(
      'Payment is not valid.',
      'fromAccountId',
      'A liquid asset account is required.',
    );
  }
  if (input.currency !== source.currency) {
    throw fieldError(
      'Payment is not valid.',
      'currency',
      `Expected the source account currency (${source.currency}).`,
    );
  }
  if (
    source.currency !== destination.currency &&
    (input.toAmount === undefined || input.toCurrency !== destination.currency)
  ) {
    throw fieldError(
      'Payment is not valid.',
      'toAmount',
      'Explicit destination amount and currency are required for a cross-currency payment.',
    );
  }
  if (
    source.currency === destination.currency &&
    input.toCurrency !== undefined &&
    input.toCurrency !== destination.currency
  ) {
    throw fieldError(
      'Payment is not valid.',
      'toCurrency',
      'Expected the debt account currency.',
    );
  }
  const transaction = await createTransaction(
    { store, now },
    {
      date: input.date ?? today(now()),
      kind: 'transfer',
      amount: input.amount,
      currency: source.currency,
      accountId: source.id,
      toAccountId: destination.id,
      ...(input.toAmount !== undefined ? { toAmount: input.toAmount } : {}),
      payee: `Debt payment: ${destination.name}`.slice(0, 80),
      note: input.note ?? null,
    },
  );
  return { transaction, debtGoal: getDebtGoal({ store, now }, id) };
}
