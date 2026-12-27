import { randomUUID } from 'node:crypto';
import {
  accountBalances,
  accountReferences,
  summarizeAccount,
} from '../domain/ledger.js';
import { mulRound } from '../domain/money.js';
import { AppError, notFound } from '../errors.js';
import {
  ACCOUNT_SCHEMA,
  validateAccount,
  validateStore,
} from '../store/schema.js';
import { validate } from '../validation.js';

const DEFAULT_COLOR = '#c9951b';
const CREDIT_DEFAULTS = Object.freeze({
  minPaymentRate: 0.02,
  minPaymentFloor: 2500,
});
const CREDIT_ONLY_FIELDS = Object.freeze([
  'creditLimit',
  'statementDay',
  'dueDay',
  'minPaymentRate',
  'minPaymentFloor',
]);
const GUARD_ORDER = Object.freeze([
  'transactions',
  'recurring',
  'holdings',
  'activities',
  'investmentLots',
  'investmentEvents',
  'investmentValuations',
  'goals',
  'cardReductionPlans',
  'creditInstallments',
  'debtGoals',
  'planFunding',
]);
const REFERENCE_LABELS = Object.freeze({
  transactions: 'transaction',
  recurring: 'recurring rule',
  holdings: 'holding',
  activities: 'activity',
  investmentLots: 'investment lot',
  investmentEvents: 'investment event',
  investmentValuations: 'investment valuation',
  goals: 'goal',
  cardReductionPlans: 'card reduction plan version',
  creditInstallments: 'installment agreement',
  debtGoals: 'debt goal',
  planFunding: 'monthly plan funding preference',
});

const CREATE_SCHEMA = Object.freeze({
  name: ACCOUNT_SCHEMA.name,
  type: ACCOUNT_SCHEMA.type,
  currency: { ...ACCOUNT_SCHEMA.currency, required: false },
  initialBalance: { ...ACCOUNT_SCHEMA.initialBalance, required: false },
  color: { ...ACCOUNT_SCHEMA.color, required: false },
  note: ACCOUNT_SCHEMA.note,
  creditLimit: ACCOUNT_SCHEMA.creditLimit,
  statementDay: ACCOUNT_SCHEMA.statementDay,
  dueDay: ACCOUNT_SCHEMA.dueDay,
  minPaymentRate: ACCOUNT_SCHEMA.minPaymentRate,
  minPaymentFloor: ACCOUNT_SCHEMA.minPaymentFloor,
  apr: ACCOUNT_SCHEMA.apr,
});

const UPDATE_SCHEMA = Object.freeze({
  ...CREATE_SCHEMA,
  name: { ...ACCOUNT_SCHEMA.name, required: false },
  type: { ...ACCOUNT_SCHEMA.type, required: false },
});

const ARCHIVE_SCHEMA = Object.freeze({
  archived: { type: 'boolean', required: true },
});

function countWhere(items, predicate) {
  let count = 0;
  for (const item of items ?? []) {
    if (predicate(item)) {
      count += 1;
    }
  }
  return count;
}

/**
 * Reference counts that guard deletion and currency changes: the four counts
 * of `accountReferences` plus activities, which carry their own accountId.
 */
function guardReferences(store, accountId) {
  const references = accountReferences(store, accountId);
  return {
    transactions: references.transactions,
    recurring: references.recurring,
    holdings: references.holdings,
    activities: countWhere(
      store.activities,
      (activity) => activity.accountId === accountId,
    ),
    investmentLots: countWhere(
      store.investmentLots,
      (item) => item.accountId === accountId,
    ),
    investmentEvents: countWhere(
      store.investmentEvents,
      (item) => item.accountId === accountId,
    ),
    investmentValuations: countWhere(
      store.investmentValuations,
      (item) => item.accountId === accountId,
    ),
    goals: references.goals,
    creditInstallments: countWhere(
      store.creditInstallments,
      (item) => item.cardId === accountId,
    ),
    cardReductionPlans: countWhere(
      store.cardReductionPlans,
      (plan) => plan.cardId === accountId,
    ),
    debtGoals: references.debtGoals,
    planFunding: (store.planSettings?.fundingAccountIds ?? []).filter(
      (id) => id === accountId,
    ).length,
    cardReductionPlanMonths: (store.cardReductionPlans ?? [])
      .filter((plan) => plan.cardId === accountId)
      .map((plan) => plan.effectiveMonth),
  };
}

function hasReferences(counts) {
  return GUARD_ORDER.some((name) => (counts[name] ?? 0) > 0);
}

function inUseError(message, counts) {
  const details = [];
  for (const name of GUARD_ORDER) {
    const count = counts[name] ?? 0;
    if (count === 0) {
      continue;
    }
    const plural = count === 1 ? '' : 's';
    const versionMonths =
      name === 'cardReductionPlans'
        ? counts.cardReductionPlanMonths?.join(', ')
        : null;
    details.push({
      field: name,
      count,
      message: versionMonths
        ? `Referenced by ${count} ${REFERENCE_LABELS[name]}${plural}: ${versionMonths}.`
        : `Referenced by ${count} ${REFERENCE_LABELS[name]}${plural}.`,
    });
  }
  return new AppError('IN_USE', 409, message, details);
}

function findAccount(store, id) {
  const account = (store.accounts ?? []).find((item) => item.id === id);
  if (!account) {
    throw notFound('Account not found.');
  }
  return account;
}

function replaceAccount(draft, account) {
  const index = draft.accounts.findIndex((item) => item.id === account.id);
  draft.accounts[index] = account;
}

/** Native holdings value per account, using the current price or avgCost. */
function holdingsValueByAccount(store) {
  const values = {};
  for (const holding of store.holdings ?? []) {
    const price = store.prices?.[holding.symbol]?.price ?? holding.avgCost;
    const value = mulRound(holding.quantity, price);
    values[holding.accountId] = (values[holding.accountId] ?? 0) + value;
  }
  return values;
}

/** An account with its derived figures and reference counts. */
function accountView(data, account) {
  const balances = accountBalances(data);
  const holdings = holdingsValueByAccount(data);
  return {
    ...summarizeAccount(
      account,
      balances[account.id] ?? 0,
      holdings[account.id] ?? 0,
      data.settings,
    ),
    references: accountReferences(data, account.id),
  };
}

function wantsArchived(value) {
  const text = Array.isArray(value) ? value[0] : value;
  return text === '1' || text === 'true' || text === true;
}

function creditFields(input) {
  const fields = {
    creditLimit: input.creditLimit,
    statementDay: input.statementDay,
    dueDay: input.dueDay,
    minPaymentRate: input.minPaymentRate ?? CREDIT_DEFAULTS.minPaymentRate,
    minPaymentFloor: input.minPaymentFloor ?? CREDIT_DEFAULTS.minPaymentFloor,
    apr: input.apr ?? null,
  };
  for (const field of ['creditLimit', 'statementDay', 'dueDay']) {
    if (fields[field] === undefined) {
      delete fields[field];
    }
  }
  return fields;
}

/** Lists the accounts, archived ones only with `includeArchived`. */
export function listAccounts({ store }, query = {}) {
  const includeArchived = wantsArchived(query.includeArchived);
  const data = store.data;
  const balances = accountBalances(data);
  const holdings = holdingsValueByAccount(data);

  const items = data.accounts
    .filter((account) => includeArchived || !account.archived)
    .map((account) => ({
      ...summarizeAccount(
        account,
        balances[account.id] ?? 0,
        holdings[account.id] ?? 0,
        data.settings,
      ),
      references: accountReferences(data, account.id),
    }));

  return { items };
}

/** Returns one account with its derived figures and reference counts. */
export function getAccount({ store }, id) {
  return accountView(store.data, findAccount(store.data, id));
}

/**
 * Creates an account. The currency defaults to the base currency of the
 * stored settings and the initial balance to zero; a credit account fills the
 * optional credit terms with their defaults and is rejected without a limit,
 * statement day and due day.
 */
export async function createAccount({ store, now = () => new Date() }, body) {
  const input = validate(body ?? {}, CREATE_SCHEMA);
  const timestamp = now().toISOString();
  let created;

  await store.update((draft) => {
    const account = {
      id: randomUUID(),
      name: input.name,
      type: input.type,
      currency: input.currency ?? draft.settings.currency,
      initialBalance: input.initialBalance ?? 0,
      color: input.color ?? DEFAULT_COLOR,
      note: input.note ?? null,
      archived: false,
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    if (input.type === 'credit') {
      Object.assign(account, creditFields(input));
    } else if (input.apr !== undefined) {
      account.apr = input.apr;
    }

    created = validateAccount(account);
    draft.accounts.push(structuredClone(created));
  });

  return accountView(store.data, created);
}

/**
 * Updates an account. The currency cannot change while any transaction,
 * recurring rule, holding, activity or goal references the account; a type
 * change away from credit drops the credit-only fields. The guards run on the
 * draft, inside the serialized update.
 */
export async function updateAccount(
  { store, now = () => new Date() },
  id,
  body,
) {
  const changes = validate(body ?? {}, UPDATE_SCHEMA);
  const timestamp = now().toISOString();
  let updated;

  await store.update((draft) => {
    const current = findAccount(draft, id);

    if (
      changes.currency !== undefined &&
      changes.currency !== current.currency
    ) {
      const counts = guardReferences(draft, id);
      if (hasReferences(counts)) {
        throw inUseError(
          'The account currency cannot change while it is referenced.',
          counts,
        );
      }
    }

    const next = {
      ...structuredClone(current),
      ...changes,
      updatedAt: timestamp,
    };
    if (
      changes.type !== undefined &&
      !['checking', 'savings', 'cash', 'other'].includes(next.type) &&
      guardReferences(draft, id).planFunding > 0
    ) {
      throw inUseError(
        'The account type cannot change while it funds a monthly plan.',
        guardReferences(draft, id),
      );
    }
    if (
      changes.type !== undefined &&
      !['credit', 'loan'].includes(next.type) &&
      guardReferences(draft, id).debtGoals > 0
    ) {
      throw inUseError(
        'The account type cannot change while a debt goal references it.',
        guardReferences(draft, id),
      );
    }
    if (
      next.type !== 'credit' &&
      guardReferences(draft, id).creditInstallments > 0
    ) {
      throw inUseError(
        'The account type cannot change while an installment agreement references it.',
        guardReferences(draft, id),
      );
    }
    if (next.type !== 'credit') {
      for (const field of CREDIT_ONLY_FIELDS) {
        delete next[field];
      }
    }

    updated = validateAccount(next);
    replaceAccount(draft, updated);
  });

  return accountView(store.data, updated);
}

/** Deletes an account that nothing references. */
export async function deleteAccount({ store }, id) {
  return store.updateRecoverable('account', id, (draft) => {
    const account = structuredClone(findAccount(draft, id));
    const counts = guardReferences(draft, id);
    if (hasReferences(counts)) {
      throw inUseError('Account is in use.', counts);
    }
    draft.accounts = draft.accounts.filter((account) => account.id !== id);
    validateStore(draft);
    return { account };
  });
}

/** Sets the archived flag of an account. */
export async function archiveAccount(
  { store, now = () => new Date() },
  id,
  body,
) {
  const { archived } = validate(body ?? {}, ARCHIVE_SCHEMA);
  const timestamp = now().toISOString();
  let updated;

  await store.update((draft) => {
    updated = validateAccount({
      ...structuredClone(findAccount(draft, id)),
      archived,
      updatedAt: timestamp,
    });
    replaceAccount(draft, updated);
  });

  return accountView(store.data, updated);
}
