import { AppError } from '../errors.js';
import { validateBusiness } from '../domain/business/validation.js';
import { validateReportDefinition } from '../domain/custom-reports.js';
import { validateScenario } from '../domain/financial-scenarios.js';
import { mulRound, validateFxRates } from '../domain/money.js';
import { DEMO_PROFILE_IDS } from './demo-profiles.js';
import {
  isValidCurrency,
  isValidUuid,
  rules,
  validate,
} from '../validation.js';
import { holdingPriceKey } from '../domain/investments.js';
import {
  quantityUnits,
  replayHolding,
} from '../domain/investment-portfolio.js';

const HEX_COLOR_PATTERN = /^#[0-9a-f]{6}$/i;
const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const SYMBOL_PATTERN = /^[A-Z0-9._-]{1,20}$/;
const DECIMAL_PATTERN = /^\d+(?:\.\d{1,8})?$/;
const LOCALE_PATTERN = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

export const SAMPLE_IDS = Object.freeze([
  'young-professional',
  'family',
  'freelancer',
  'debt-payoff-investor',
  'real-with-dollars',
]);

export const ACCOUNT_TYPES = Object.freeze([
  'checking',
  'savings',
  'cash',
  'credit',
  'investment',
  'loan',
  'other',
]);

export const STORE_COLLECTIONS = Object.freeze([
  'settings',
  'business',
  'categories',
  'accounts',
  'cardReductionPlans',
  'creditInstallments',
  'debtGoals',
  'planSettings',
  'transactions',
  'recurring',
  'recurringDismissals',
  'budgets',
  'budgetCarryovers',
  'monthlyReviews',
  'customReports',
  'financialScenarios',
  'categoryRules',
  'goals',
  'contributions',
  'transactionTemplates',
  'batchReceipts',
  'holdings',
  'activities',
  'investmentLots',
  'investmentEvents',
  'investmentValuations',
  'indexObservations',
  'fxObservations',
  'prices',
  'sampleBatches',
]);

const ARRAY_COLLECTIONS = Object.freeze([
  'categories',
  'accounts',
  'cardReductionPlans',
  'creditInstallments',
  'debtGoals',
  'transactions',
  'recurring',
  'recurringDismissals',
  'budgets',
  'budgetCarryovers',
  'monthlyReviews',
  'customReports',
  'financialScenarios',
  'categoryRules',
  'goals',
  'contributions',
  'transactionTemplates',
  'batchReceipts',
  'holdings',
  'activities',
  'investmentLots',
  'investmentEvents',
  'investmentValuations',
  'indexObservations',
  'fxObservations',
  'sampleBatches',
]);

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTimestamp(value) {
  return (
    typeof value === 'string' &&
    TIMESTAMP_PATTERN.test(value) &&
    !Number.isNaN(Date.parse(value))
  );
}

function isPositiveDecimal(value) {
  return (
    typeof value === 'string' &&
    DECIMAL_PATTERN.test(value) &&
    Number(value) > 0
  );
}

function isSymbol(value) {
  return typeof value === 'string' && SYMBOL_PATTERN.test(value);
}

function isValidLocale(value) {
  return typeof value === 'string' && LOCALE_PATTERN.test(value);
}

function entityError(field, message) {
  return new AppError('VALIDATION_ERROR', 400, 'Entity is not valid.', [
    { field, message },
  ]);
}

function timestampRule() {
  return {
    type: 'string',
    required: true,
    check: (value) =>
      isTimestamp(value) ? true : 'Expected an ISO 8601 UTC timestamp.',
  };
}

function colorRule() {
  return {
    type: 'string',
    required: true,
    check: (value) =>
      HEX_COLOR_PATTERN.test(value)
        ? true
        : 'Expected a hex color such as #1f9d6a.',
  };
}

function optionalText(maxLength) {
  return { type: 'string', nullable: true, maxLength };
}

function symbolRule() {
  return {
    type: 'string',
    required: true,
    check: (value) =>
      isSymbol(value)
        ? true
        : 'Expected an uppercase symbol of 1 to 20 characters (A-Z, 0-9, dot, underscore, hyphen).',
  };
}

export const SETTINGS_SCHEMA = {
  bookType: { type: 'string', required: false, enum: ['personal', 'business'] },
  currency: rules.currency(),
  fxRates: {
    type: 'object',
    required: true,
    schema: {
      USD: { type: 'number', required: true },
      BRL: { type: 'number', required: true },
      JPY: { type: 'number', required: false },
    },
    check: (value) => {
      try {
        validateFxRates(value);
        return true;
      } catch (error) {
        return error.details?.[0]?.message ?? 'Exchange rates are not valid.';
      }
    },
  },
  locale: {
    type: 'string',
    required: true,
    minLength: 2,
    maxLength: 35,
    check: (value) =>
      isValidLocale(value) ? true : 'Expected a locale such as en-US.',
  },
  theme: { type: 'string', required: true, enum: ['system', 'light', 'dark'] },
  accent: {
    type: 'string',
    required: true,
    enum: ['gold', 'emerald', 'sapphire', 'violet', 'rose'],
  },
  firstDayOfWeek: { type: 'number', required: true, int: true, enum: [0, 1] },
  onboarded: { type: 'boolean', required: true },
  demoProfile: { type: 'string', nullable: true, enum: DEMO_PROFILE_IDS },
};

export const CATEGORY_SCHEMA = {
  id: rules.uuid(),
  name: rules.text(60),
  kind: { type: 'string', required: true, enum: ['income', 'expense'] },
  group: rules.text(40),
  color: colorRule(),
  icon: rules.text(60),
  archived: { type: 'boolean', required: true },
  isDefault: { type: 'boolean', required: true },
  essential: { type: 'boolean', required: false, default: false },
  createdAt: timestampRule(),
  updatedAt: timestampRule(),
};

export const ACCOUNT_SCHEMA = {
  id: rules.uuid(),
  name: rules.text(80),
  type: { type: 'string', required: true, enum: ACCOUNT_TYPES },
  currency: rules.currency(),
  initialBalance: rules.money(),
  color: colorRule(),
  note: optionalText(500),
  archived: { type: 'boolean', required: true },
  creditLimit: { type: 'number', int: true, min: 0, nullable: true },
  statementDay: { type: 'number', int: true, min: 1, max: 28, nullable: true },
  dueDay: { type: 'number', int: true, min: 1, max: 28, nullable: true },
  minPaymentRate: { type: 'number', min: 0, max: 1, nullable: true },
  minPaymentFloor: { type: 'number', int: true, min: 0, nullable: true },
  apr: { type: 'number', min: 0, max: 100, nullable: true },
  createdAt: timestampRule(),
  updatedAt: timestampRule(),
};

const PAYMENT_METHODS = ['debit', 'direct_debit', 'cash', 'credit', 'other'];

// A transaction override is target currency units per one source currency unit.
export const FX_OVERRIDE_RULE = {
  type: 'object',
  nullable: true,
  schema: {
    from: rules.currency(),
    to: rules.currency(),
    rate: {
      type: 'string',
      required: true,
      maxLength: 24,
      check: (value) => /^\d+(?:\.\d{1,8})?$/.test(value) && Number(value) > 0,
    },
  },
  check: (value) =>
    value.from !== value.to ? true : 'Currencies must differ.',
};

export const TRANSACTION_SCHEMA = {
  id: rules.uuid(),
  date: rules.date(),
  kind: {
    type: 'string',
    required: true,
    enum: ['income', 'expense', 'transfer'],
  },
  amount: rules.money({ min: 1 }),
  currency: rules.currency(),
  accountId: rules.uuid(),
  paymentMethod: {
    type: 'string',
    nullable: true,
    enum: PAYMENT_METHODS,
  },
  toAccountId: { type: 'uuid', nullable: true },
  toAmount: { type: 'number', int: true, min: 1, nullable: true },
  toCurrency: { type: 'currency', nullable: true },
  categoryId: { type: 'uuid', nullable: true },
  categoryAllocations: {
    type: 'array',
    nullable: true,
    minItems: 2,
    maxItems: 20,
    items: {
      type: 'object',
      schema: {
        categoryId: rules.uuid(),
        amount: rules.money({ min: 1 }),
      },
    },
  },
  payee: rules.text(80),
  note: optionalText(500),
  status: { type: 'string', required: true, enum: ['cleared', 'pending'] },
  recurringId: { type: 'uuid', nullable: true },
  fxOverride: FX_OVERRIDE_RULE,
  tags: {
    type: 'array',
    maxItems: 8,
    items: { type: 'string', trim: true, maxLength: 30 },
  },
  createdAt: timestampRule(),
  updatedAt: timestampRule(),
};

export const CARD_REDUCTION_PLAN_SCHEMA = {
  id: rules.uuid(),
  cardId: rules.uuid(),
  effectiveMonth: rules.month(),
  startMonth: rules.month(),
  startTargetMinor: {
    type: 'number',
    required: true,
    int: true,
    min: 0,
    check: (value) =>
      Number.isSafeInteger(value) ? true : 'Expected a safe integer.',
  },
  zeroMonth: rules.month(),
  createdAt: timestampRule(),
  updatedAt: timestampRule(),
};

const SAFE_POSITIVE = () => ({
  type: 'number',
  required: true,
  int: true,
  min: 1,
  check: Number.isSafeInteger,
});

export const CREDIT_INSTALLMENT_SCHEMA = {
  id: rules.uuid(),
  cardId: rules.uuid(),
  categoryId: rules.uuid(),
  payee: rules.text(80),
  currency: rules.currency(),
  originalTotal: SAFE_POSITIVE(),
  total: {
    type: 'number',
    required: true,
    int: true,
    min: 0,
    check: Number.isSafeInteger,
  },
  purchaseDate: rules.date(),
  firstBillingMonth: rules.month(),
  revision: SAFE_POSITIVE(),
  items: {
    type: 'array',
    required: true,
    minItems: 1,
    maxItems: 120,
    items: {
      type: 'object',
      schema: {
        id: rules.uuid(),
        month: rules.month(),
        expectedDate: rules.date(),
        amount: SAFE_POSITIVE(),
        cancelled: { type: 'boolean', required: true },
        transactionId: { type: 'uuid', nullable: true },
      },
    },
  },
  refunds: {
    type: 'array',
    required: true,
    items: {
      type: 'object',
      schema: {
        transactionId: rules.uuid(),
        originalTransactionId: rules.uuid(),
        amount: SAFE_POSITIVE(),
      },
    },
  },
  payoffTransactionId: { type: 'uuid', nullable: true },
  createdAt: timestampRule(),
  updatedAt: timestampRule(),
};

export function validateCreditInstallment(value) {
  const agreement = validate(value, CREDIT_INSTALLMENT_SCHEMA);
  const ids = new Set();
  const links = new Set();
  let total = 0;
  let previous = '';
  for (const [index, item] of agreement.items.entries()) {
    if (ids.has(item.id))
      throw entityError('items', 'Duplicate installment ID.');
    ids.add(item.id);
    if (item.month <= previous || item.expectedDate.slice(0, 7) !== item.month)
      throw entityError(
        'items',
        'Billing months must be ordered and match expected dates.',
      );
    if (index === 0 && item.month !== agreement.firstBillingMonth)
      throw entityError(
        'firstBillingMonth',
        'Must match the first installment.',
      );
    if (item.expectedDate < agreement.purchaseDate)
      throw entityError('items', 'Billing cannot precede the purchase.');
    previous = item.month;
    if (item.cancelled && item.transactionId)
      throw entityError('items', 'A linked installment cannot be cancelled.');
    if (item.transactionId) {
      if (links.has(item.transactionId))
        throw entityError('items', 'Duplicate transaction link.');
      links.add(item.transactionId);
    }
    if (!item.cancelled) total += item.amount;
    if (!Number.isSafeInteger(total))
      throw entityError('total', 'Total exceeds the safe integer range.');
  }
  if (total !== agreement.total)
    throw entityError(
      'total',
      'Total must equal the active installment amounts.',
    );
  return agreement;
}

const ALLOCATION_ITEM_RULE = {
  type: 'object',
  required: true,
  schema: {
    id: rules.uuid(),
    label: rules.text(60),
    mode: { type: 'string', required: true, enum: ['percent', 'fixed'] },
    value: { type: 'number', required: true, min: 0 },
    goalId: { type: 'uuid', nullable: true },
  },
  check: (value) => {
    if (value.mode === 'percent' && value.value > 100) {
      return 'A percent allocation must be at most 100.';
    }
    if (value.mode === 'fixed' && value.value < 1) {
      return 'A fixed allocation must be at least 1.';
    }
    return true;
  },
};

const AMOUNT_HISTORY_ITEM_RULE = {
  type: 'object',
  required: true,
  schema: {
    date: rules.date(),
    amount: rules.money({ min: 1 }),
  },
};

export const RECURRING_SCHEMA = {
  id: rules.uuid(),
  type: {
    type: 'string',
    required: true,
    enum: ['income', 'bill', 'subscription', 'transfer'],
  },
  name: rules.text(80),
  amount: rules.money({ min: 1 }),
  currency: rules.currency(),
  variable: { type: 'boolean', required: true },
  frequency: {
    type: 'string',
    required: true,
    enum: [
      'once',
      'weekly',
      'biweekly',
      'monthly',
      'semimonthly',
      'quarterly',
      'yearly',
    ],
  },
  startDate: rules.date(),
  dayOfMonth: { type: 'number', required: true, int: true, min: 1, max: 31 },
  secondDayOfMonth: {
    type: 'number',
    int: true,
    min: 1,
    max: 31,
    nullable: true,
  },
  endDate: { type: 'date', nullable: true },
  autoPost: { type: 'boolean', required: true },
  notifyDaysBefore: {
    type: 'number',
    required: true,
    int: true,
    min: 1,
    max: 14,
  },
  accountId: rules.uuid(),
  paymentMethod: {
    type: 'string',
    nullable: true,
    enum: PAYMENT_METHODS,
  },
  toAccountId: { type: 'uuid', nullable: true },
  toAmount: { type: 'number', int: true, min: 1, nullable: true },
  toCurrency: { type: 'currency', nullable: true },
  categoryId: { type: 'uuid', nullable: true },
  payee: rules.text(80),
  note: optionalText(500),
  url: optionalText(300),
  allocations: {
    type: 'array',
    items: ALLOCATION_ITEM_RULE,
  },
  amountHistory: {
    type: 'array',
    required: true,
    minItems: 1,
    items: AMOUNT_HISTORY_ITEM_RULE,
  },
  nextDue: rules.date(),
  lastPostedDate: { type: 'date', nullable: true },
  postedCount: { type: 'number', required: true, int: true, min: 0 },
  active: { type: 'boolean', required: true },
  createdAt: timestampRule(),
  updatedAt: timestampRule(),
};

export const BUDGET_SCHEMA = {
  id: rules.uuid(),
  month: rules.month(),
  scopeType: {
    type: 'string',
    required: true,
    enum: ['category', 'group', 'total'],
  },
  scopeId: { type: 'string', maxLength: 60, nullable: true },
  amount: rules.money({ min: 0, check: Number.isSafeInteger }),
  currency: rules.currency(),
  createdAt: timestampRule(),
  updatedAt: timestampRule(),
};

export const CATEGORY_RULE_SCHEMA = {
  id: rules.uuid(),
  payee: rules.text(80),
  kind: { type: 'string', required: true, enum: ['income', 'expense'] },
  categoryId: rules.uuid(),
  createdAt: timestampRule(),
  updatedAt: timestampRule(),
};

const RESERVE_SETTLEMENT_RULE = {
  type: 'object',
  schema: {
    id: rules.uuid(),
    expenseId: rules.uuid(),
    withdrawalId: { type: 'uuid', nullable: true },
    transferId: { type: 'uuid', nullable: true },
    amount: rules.money({ min: 0, check: Number.isSafeInteger }),
    expenseAmount: rules.money({ min: 1 }),
    date: rules.date(),
  },
};

const RESERVE_RULE = {
  type: 'object',
  nullable: true,
  schema: {
    anchor: rules.date(),
    recurringRuleId: { type: 'uuid', nullable: true },
    anchorIndex: { type: 'number', required: true, int: true, min: 0 },
    intervalMonths: {
      type: 'number',
      required: true,
      int: true,
      min: 1,
      max: 120,
    },
    cycles: {
      type: 'array',
      required: true,
      minItems: 1,
      items: {
        type: 'object',
        schema: {
          id: rules.uuid(),
          index: { type: 'number', required: true, int: true, min: 0 },
          dueDate: rules.date(),
          target: rules.money({ min: 1, check: Number.isSafeInteger }),
          state: {
            type: 'string',
            required: true,
            enum: ['open', 'settled', 'skipped'],
          },
          corrections: {
            type: 'array',
            items: {
              type: 'object',
              schema: {
                id: rules.uuid(),
                refundId: rules.uuid(),
                contributionId: rules.uuid(),
                amount: rules.money({ min: 1, check: Number.isSafeInteger }),
              },
            },
          },
          settlements: {
            type: 'array',
            required: true,
            items: RESERVE_SETTLEMENT_RULE,
          },
        },
      },
    },
  },
};

export const TEMPLATE_SCHEMA = {
  id: rules.uuid(),
  name: rules.text(80),
  kind: { type: 'string', required: true, enum: ['expense', 'income'] },
  accountId: { type: 'uuid', nullable: true },
  categoryId: { type: 'uuid', nullable: true },
  amount: rules.money({ min: 1, nullable: true }),
  payee: { type: 'string', trim: true, maxLength: 80 },
  note: optionalText(500),
  tags: {
    type: 'array',
    maxItems: 8,
    items: { type: 'string', trim: true, maxLength: 30 },
  },
};

const BATCH_BEFORE_RULE = {
  type: 'object',
  nullable: true,
  schema: {
    categoryId: { type: 'uuid', nullable: true },
    categoryAllocations: TRANSACTION_SCHEMA.categoryAllocations,
    tags: TRANSACTION_SCHEMA.tags,
    status: TRANSACTION_SCHEMA.status,
  },
};

export const BATCH_RECEIPT_SCHEMA = {
  id: rules.uuid(),
  requestHash: {
    type: 'string',
    required: true,
    check: (v) => /^[0-9a-f]{64}$/.test(v),
  },
  mode: { type: 'string', required: true, enum: ['create', 'edit'] },
  createdAt: timestampRule(),
  undone: { type: 'boolean', required: true },
  entries: {
    type: 'array',
    required: true,
    minItems: 1,
    maxItems: 200,
    items: {
      type: 'object',
      schema: {
        id: rules.uuid(),
        afterHash: {
          type: 'string',
          required: true,
          check: (v) => /^[0-9a-f]{64}$/.test(v),
        },
        before: BATCH_BEFORE_RULE,
      },
    },
  },
};

export const GOAL_SCHEMA = {
  reserve: RESERVE_RULE,
  id: rules.uuid(),
  name: rules.text(80),
  targetAmount: rules.money({ min: 1 }),
  currency: rules.currency(),
  targetDate: { type: 'date', nullable: true },
  linkedAccountId: { type: 'uuid', nullable: true },
  roundUpStep: rules.money({ min: 1, nullable: true, required: false }),
  roundUpAccountId: { type: 'uuid', nullable: true },
  challenge: {
    type: 'object',
    nullable: true,
    schema: {
      kind: {
        type: 'string',
        required: true,
        enum: ['weekly-52', 'envelope-100', 'fixed-weekly'],
      },
      startDate: rules.date(),
      amount: rules.money({ min: 1, required: false, nullable: true }),
    },
  },
  color: colorRule(),
  icon: rules.text(60),
  archived: { type: 'boolean', required: true },
  createdAt: timestampRule(),
  updatedAt: timestampRule(),
};

export const DEBT_GOAL_SCHEMA = {
  id: rules.uuid(),
  accountId: rules.uuid(),
  currency: rules.currency(),
  minimumPayment: {
    ...rules.money({ min: 1 }),
    required: false,
    nullable: true,
  },
  apr: { type: 'number', min: 0, max: 100, nullable: true },
  plannedPayment: {
    ...rules.money({ min: 1 }),
    required: false,
    nullable: true,
  },
  dueDay: { type: 'number', int: true, min: 1, max: 28, nullable: true },
  archived: { type: 'boolean', required: true, default: false },
  createdAt: timestampRule(),
};

export const PLAN_SETTINGS_SCHEMA = {
  id: { type: 'string', required: true, enum: ['plan-settings'] },
  debtStrategy: {
    type: 'string',
    required: true,
    enum: ['highest-interest', 'smallest-balance'],
  },
  cashBuffer: {
    type: 'object',
    required: true,
    schema: { amount: rules.money({ min: 0 }), currency: rules.currency() },
  },
  plannedSavings: rules.money({ min: 0 }),
  plannedExtraDebt: rules.money({ min: 0 }),
  fundingAccountIds: {
    type: 'array',
    required: true,
    items: { type: 'uuid', required: true },
  },
  goalPriority: {
    type: 'array',
    required: true,
    items: { type: 'uuid', required: true },
  },
  goalAllocations: {
    type: 'array',
    required: false,
    items: {
      type: 'object',
      schema: { goalId: rules.uuid(), amount: rules.money({ min: 0 }) },
    },
  },
};

export const CONTRIBUTION_SCHEMA = {
  cycleId: { type: 'uuid', nullable: true },
  id: rules.uuid(),
  goalId: rules.uuid(),
  date: rules.date(),
  kind: {
    type: 'string',
    required: false,
    default: 'contribution',
    enum: ['contribution', 'withdrawal'],
  },
  amount: rules.money({ min: 1 }),
  currency: rules.currency(),
  note: optionalText(500),
  transactionId: { type: 'uuid', nullable: true },
  createdAt: timestampRule(),
  updatedAt: timestampRule(),
};

export const HOLDING_SCHEMA = {
  id: rules.uuid(),
  accountId: rules.uuid(),
  currency: rules.currency(),
  symbol: symbolRule(),
  name: rules.text(80),
  assetClass: {
    type: 'string',
    required: true,
    enum: [
      'stock',
      'etf',
      'fund',
      'bond',
      'crypto',
      'cash',
      'other',
      'fixed-income',
    ],
  },
  productType: {
    type: 'string',
    enum: [
      'cdb',
      'rdb',
      'lci',
      'lca',
      'tesouro-selic',
      'tesouro-prefixado',
      'tesouro-ipca',
      'debenture',
      'cri',
      'cra',
      'coe',
      'stock',
      'fii',
      'bdr',
      'etf',
      'fund',
      'international-stock',
      'reit',
      'bond',
      'us-treasury',
      'cd',
      'time-deposit',
      'crypto',
      'cash',
      'other',
      'custom',
    ],
  },
  issuer: optionalText(120),
  custodian: optionalText(120),
  institution: optionalText(120),
  market: optionalText(30),
  identifier: optionalText(80),
  quoteCurrency: { type: 'currency', nullable: true },
  terms: {
    type: 'object',
    schema: {
      valuationMode: {
        type: 'string',
        required: true,
        enum: [
          'fixed-rate',
          'cdi',
          'index-plus-spread',
          'selic',
          'ipca',
          'market-price',
          'bond',
          'coe',
          'manual',
        ],
      },
      principalMinor: {
        type: 'number',
        required: false,
        int: true,
        min: 0,
        check: Number.isSafeInteger,
      },
      applicationDate: rules.date({ required: false }),
      maturityDate: { type: 'date', nullable: true },
      openEnded: { type: 'boolean', required: false },
      rateType: { type: 'string', enum: ['simple', 'compound'] },
      annualRate: {
        type: 'string',
        check: (value) => /^\d+(?:\.\d+)?$/.test(value),
      },
      rateFrequency: optionalText(30),
      index: optionalText(80),
      indexMultiplier: {
        type: 'string',
        check: (value) => /^\d+(?:\.\d+)?$/.test(value),
      },
      spread: {
        type: 'string',
        check: (value) => /^-?\d+(?:\.\d+)?$/.test(value),
      },
      dayCount: { type: 'string', enum: ['252', '365', '360', 'actual'] },
      liquidity: optionalText(120),
      fees: {
        type: 'array',
        items: {
          type: 'object',
          required: true,
          schema: {
            kind: rules.text(40),
            amountMinor: { type: 'number', int: true, min: 0, nullable: true },
            percent: { type: 'number', min: 0, nullable: true },
            base: rules.text(40),
            timing: rules.text(40),
          },
        },
      },
      taxMode: {
        type: 'string',
        enum: ['none', 'exempt', 'fixed-rate', 'rule', 'manual'],
      },
      taxRuleVersion: { type: 'string', nullable: true, maxLength: 80 },
      couponSchedule: {
        type: 'array',
        items: {
          type: 'object',
          required: true,
          schema: { date: rules.date(), amountMinor: rules.money({ min: 0 }) },
        },
      },
      redemptionTerms: optionalText(500),
      principalProtection: { type: 'boolean' },
      underlying: optionalText(120),
      participation: {
        type: 'string',
        check: (value) => /^\d+(?:\.\d+)?$/.test(value),
      },
      barrier: optionalText(120),
      cap: optionalText(120),
      payoutDescription: optionalText(500),
      contractVersion: optionalText(80),
      notes: optionalText(1000),
    },
  },
  lotAccounting: { type: 'boolean' },
  quantity: {
    type: 'string',
    required: true,
    check: (value) =>
      isPositiveDecimal(value) || value === '0'
        ? true
        : 'Expected a positive decimal quantity as a string.',
  },
  avgCost: rules.money({ min: 1 }),
  since: rules.date(),
  note: optionalText(500),
  createdAt: timestampRule(),
  updatedAt: timestampRule(),
  archivedAt: { type: 'date', nullable: true },
};

const decimalQuantityRule = {
  type: 'string',
  required: true,
  check: isPositiveDecimal,
};
const safeMinorRule = (extra = {}) => ({
  type: 'number',
  required: true,
  int: true,
  check: Number.isSafeInteger,
  ...extra,
});
const sourceRule = {
  type: 'string',
  required: true,
  enum: ['manual', 'official', 'estimated'],
};
const recordTimestamps = {
  createdAt: timestampRule(),
  updatedAt: timestampRule(),
};
export const INVESTMENT_LOT_SCHEMA = {
  id: rules.uuid(),
  holdingId: rules.uuid(),
  accountId: rules.uuid(),
  acquiredDate: rules.date(),
  quantity: decimalQuantityRule,
  costMinor: safeMinorRule({ min: 0 }),
  origin: { type: 'string', enum: ['opening', 'purchase'] },
  currency: rules.currency(),
  note: optionalText(500),
  ...recordTimestamps,
};
export const INVESTMENT_EVENT_SCHEMA = {
  id: rules.uuid(),
  holdingId: rules.uuid(),
  accountId: rules.uuid(),
  date: rules.date(),
  type: {
    type: 'string',
    required: true,
    enum: ['buy', 'sell', 'income', 'fee', 'adjustment', 'split', 'reversal'],
  },
  quantity: { ...decimalQuantityRule, nullable: true, required: false },
  priceMinor: safeMinorRule({ min: 0, nullable: true, required: false }),
  amountMinor: safeMinorRule(),
  currency: rules.currency(),
  feeMinor: safeMinorRule({ min: 0 }),
  taxMinor: safeMinorRule({ min: 0 }),
  withholdingMinor: safeMinorRule({ min: 0 }),
  lotId: { type: 'uuid', nullable: true },
  replacesEventId: { type: 'uuid', nullable: true },
  reinvestmentOfEventId: { type: 'uuid', nullable: true },
  managedCash: { type: 'boolean' },
  sequence: { type: 'number', int: true, min: 0 },
  activityId: { type: 'uuid', nullable: true },
  transactionId: { type: 'uuid', nullable: true },
  note: optionalText(500),
  ...recordTimestamps,
};
export const INVESTMENT_VALUATION_SCHEMA = {
  id: rules.uuid(),
  holdingId: rules.uuid(),
  accountId: { ...rules.uuid(), required: false },
  date: rules.date(),
  valueMinor: safeMinorRule(),
  currency: rules.currency(),
  source: {
    type: 'string',
    required: true,
    enum: ['manual', 'quoted', 'estimated'],
  },
  note: optionalText(500),
  ...recordTimestamps,
};
export const INDEX_OBSERVATION_SCHEMA = {
  id: rules.uuid(),
  index: rules.text(80),
  date: rules.date(),
  value: {
    type: 'string',
    required: true,
    check: (value) =>
      /^-?\d+(?:\.\d{1,8})?$/.test(value) &&
      Number.isFinite(Number(value)) &&
      Math.abs(Number(value)) <= 1000,
  },
  source: sourceRule,
  ...recordTimestamps,
};
export const FX_OBSERVATION_SCHEMA = {
  id: rules.uuid(),
  baseCurrency: { type: 'currency' },
  currency: rules.currency(),
  date: rules.date(),
  rate: {
    type: 'string',
    required: true,
    maxLength: 24,
    check: (value) =>
      /^\d+\.\d{6}$/.test(value) &&
      Number.isFinite(Number(value)) &&
      Number(value) > 0,
  },
  source: sourceRule,
  ...recordTimestamps,
};

export const ACTIVITY_SCHEMA = {
  id: rules.uuid(),
  holdingId: rules.uuid(),
  accountId: rules.uuid(),
  date: rules.date(),
  type: { type: 'string', required: true, enum: ['buy', 'sell'] },
  currency: rules.currency(),
  quantity: {
    type: 'string',
    required: true,
    check: (value) =>
      isPositiveDecimal(value)
        ? true
        : 'Expected a positive decimal quantity as a string.',
  },
  price: rules.money({ min: 1 }),
  fee: { type: 'number', required: true, int: true, min: 0 },
  amount: rules.money({ min: 1 }),
  realizedGain: { type: 'number', int: true, nullable: true },
  note: optionalText(500),
  createdAt: timestampRule(),
  updatedAt: timestampRule(),
};

export const PRICE_ENTRY_SCHEMA = {
  currency: rules.currency(),
  price: rules.money({ min: 1 }),
  updatedAt: timestampRule(),
  source: {
    type: 'string',
    required: true,
    enum: ['manual', 'demo', 'sample'],
  },
  history: {
    type: 'array',
    required: true,
    minItems: 1,
    items: {
      type: 'object',
      required: true,
      schema: {
        date: rules.date(),
        price: rules.money({ min: 1 }),
      },
    },
  },
};

const UUID_ARRAY_RULE = {
  type: 'array',
  required: true,
  items: { type: 'uuid', required: true },
};

const SYMBOL_ARRAY_RULE = {
  type: 'array',
  required: true,
  items: {
    type: 'string',
    required: true,
    check: (value) =>
      isSymbol(value) ? true : 'Expected an uppercase ticker symbol.',
  },
};

export const SAMPLE_BATCH_SCHEMA = {
  id: rules.uuid(),
  sampleId: { type: 'string', required: true, enum: SAMPLE_IDS },
  loadedAt: timestampRule(),
  mode: { type: 'string', required: true, enum: ['replace', 'append'] },
  records: {
    type: 'object',
    required: true,
    schema: {
      accounts: UUID_ARRAY_RULE,
      categories: UUID_ARRAY_RULE,
      transactions: UUID_ARRAY_RULE,
      recurring: UUID_ARRAY_RULE,
      budgets: UUID_ARRAY_RULE,
      goals: UUID_ARRAY_RULE,
      debtGoals: { ...UUID_ARRAY_RULE, required: false },
      contributions: UUID_ARRAY_RULE,
      holdings: UUID_ARRAY_RULE,
      activities: UUID_ARRAY_RULE,
      investmentLots: { ...UUID_ARRAY_RULE, required: false },
      investmentEvents: { ...UUID_ARRAY_RULE, required: false },
      investmentValuations: { ...UUID_ARRAY_RULE, required: false },
      indexObservations: { ...UUID_ARRAY_RULE, required: false },
      fxObservations: { ...UUID_ARRAY_RULE, required: false },
      prices: SYMBOL_ARRAY_RULE,
    },
  },
};

export function validateSettings(value) {
  return validate(value, SETTINGS_SCHEMA);
}

export function validateCategory(value) {
  return validate(value, CATEGORY_SCHEMA);
}

export function validateAccount(value) {
  const account = validate(value, ACCOUNT_SCHEMA);
  if (account.type === 'credit') {
    for (const field of ['creditLimit', 'statementDay', 'dueDay']) {
      if (account[field] === undefined || account[field] === null) {
        throw entityError(field, 'Field is required for a credit account.');
      }
    }
  }
  return account;
}

function validatePaymentMethod(method, kind, account) {
  if (method === undefined || method === null) {
    return;
  }
  if (kind === 'transfer') {
    throw entityError(
      'paymentMethod',
      'A transfer must not have a payment method.',
    );
  }
  if (account && method === 'credit' && account.type !== 'credit') {
    throw entityError('paymentMethod', 'Credit requires a credit account.');
  }
  if (
    account &&
    (method === 'debit' || method === 'direct_debit') &&
    !['checking', 'savings'].includes(account.type)
  ) {
    throw entityError(
      'paymentMethod',
      'Debit and direct debit require a checking or savings account.',
    );
  }
}

export function validateTransaction(value, accounts) {
  const transaction = validate(value, TRANSACTION_SCHEMA);
  const parts = transaction.categoryAllocations;
  if (parts) {
    if (transaction.kind === 'transfer' || transaction.categoryId != null) {
      throw entityError(
        'categoryAllocations',
        'Split transactions cannot have a single category or be transfers.',
      );
    }
    if (new Set(parts.map((part) => part.categoryId)).size !== parts.length) {
      throw entityError(
        'categoryAllocations',
        'Choose each category only once.',
      );
    }
    const total = parts.reduce((sum, part) => sum + part.amount, 0);
    if (!Number.isSafeInteger(total) || total !== transaction.amount) {
      throw entityError(
        'categoryAllocations',
        'Split amounts must equal the transaction amount.',
      );
    }
  }
  const account = accounts?.find((item) => item.id === transaction.accountId);
  validatePaymentMethod(transaction.paymentMethod, transaction.kind, account);
  if (
    transaction.fxOverride &&
    transaction.fxOverride.from !== transaction.currency
  ) {
    throw entityError(
      'fxOverride.from',
      'The override source must match the transaction currency.',
    );
  }
  if (transaction.kind === 'transfer') {
    if (
      transaction.categoryId !== undefined &&
      transaction.categoryId !== null
    ) {
      throw entityError(
        'categoryId',
        'A transfer must not reference a category.',
      );
    }
    if (!transaction.toAccountId) {
      throw entityError('toAccountId', 'Field is required for a transfer.');
    }
    if (!transaction.toCurrency) {
      throw entityError('toCurrency', 'Field is required for a transfer.');
    }
    if (transaction.toAmount === undefined || transaction.toAmount === null) {
      throw entityError('toAmount', 'Field is required for a transfer.');
    }
    if (transaction.toAccountId === transaction.accountId) {
      throw entityError(
        'toAccountId',
        'The destination account must differ from the source account.',
      );
    }
    return transaction;
  }

  if (transaction.categoryId == null && !parts) {
    throw entityError(
      'categoryId',
      'Field is required for income and expense transactions.',
    );
  }
  for (const field of ['toAccountId', 'toAmount', 'toCurrency']) {
    if (transaction[field] !== undefined && transaction[field] !== null) {
      throw entityError(field, 'Only a transfer carries a destination leg.');
    }
  }
  return transaction;
}

export function validateRecurring(value) {
  const rule = validate(value, RECURRING_SCHEMA);
  validatePaymentMethod(
    rule.paymentMethod,
    rule.type === 'transfer' ? 'transfer' : 'expense',
  );

  if (rule.frequency === 'semimonthly') {
    if (rule.secondDayOfMonth === undefined || rule.secondDayOfMonth === null) {
      throw entityError(
        'secondDayOfMonth',
        'Field is required for a semimonthly rule.',
      );
    }
  }

  if (rule.endDate !== undefined && rule.endDate !== null) {
    if (rule.endDate < rule.startDate) {
      throw entityError('endDate', 'Must not be before the start date.');
    }
  }

  if (rule.type === 'transfer') {
    if (!rule.toAccountId) {
      throw entityError('toAccountId', 'Field is required for a transfer.');
    }
    if (!rule.toCurrency) {
      throw entityError('toCurrency', 'Field is required for a transfer.');
    }
    if (rule.toAmount === undefined || rule.toAmount === null) {
      throw entityError('toAmount', 'Field is required for a transfer.');
    }
    if (rule.toAccountId === rule.accountId) {
      throw entityError(
        'toAccountId',
        'The destination account must differ from the source account.',
      );
    }
    if (rule.categoryId !== undefined && rule.categoryId !== null) {
      throw entityError(
        'categoryId',
        'A transfer rule must not reference a category.',
      );
    }
    if (Array.isArray(rule.allocations) && rule.allocations.length > 0) {
      throw entityError('allocations', 'Only income rules allocate income.');
    }
    return rule;
  }

  if (rule.categoryId === undefined || rule.categoryId === null) {
    throw entityError(
      'categoryId',
      'Field is required for income, bill and subscription rules.',
    );
  }
  for (const field of ['toAccountId', 'toAmount', 'toCurrency']) {
    if (rule[field] !== undefined && rule[field] !== null) {
      throw entityError(field, 'Only a transfer carries a destination leg.');
    }
  }
  if (rule.type !== 'income' && rule.allocations?.length > 0) {
    throw entityError('allocations', 'Only income rules allocate income.');
  }
  return rule;
}

export function validateCardReductionPlan(value) {
  const plan = validate(value, CARD_REDUCTION_PLAN_SCHEMA);
  if (plan.zeroMonth <= plan.startMonth && plan.startTargetMinor !== 0) {
    throw entityError(
      'zeroMonth',
      'Must be after startMonth when the target is nonzero.',
    );
  }
  return plan;
}

export function validateBudget(value) {
  const budget = validate(value, BUDGET_SCHEMA);
  if (budget.scopeType === 'total') {
    if (budget.scopeId !== undefined && budget.scopeId !== null) {
      throw entityError('scopeId', 'A total budget must not carry a scope id.');
    }
    return budget;
  }
  if (!budget.scopeId) {
    throw entityError(
      'scopeId',
      'Field is required for a category or group budget.',
    );
  }
  if (budget.scopeType === 'category' && !isValidUuid(budget.scopeId)) {
    throw entityError('scopeId', 'Expected a category id.');
  }
  return budget;
}

export function validateCategoryRule(value) {
  return validate(value, CATEGORY_RULE_SCHEMA);
}

export function validateGoal(value) {
  const goal = validate(value, GOAL_SCHEMA);
  if (goal.reserve) {
    const { cycles } = goal.reserve;
    const ids = new Set();
    for (const [index, cycle] of cycles.entries()) {
      if (
        cycle.index !== index ||
        ids.has(cycle.id) ||
        (index < cycles.length - 1 && cycle.state === 'open') ||
        (index === cycles.length - 1 && cycle.state !== 'open')
      ) {
        throw entityError(
          'reserve.cycles',
          'Cycles must be unique, ordered and end with one open cycle.',
        );
      }
      if (index > 0 && cycle.dueDate <= cycles[index - 1].dueDate)
        throw entityError('reserve.cycles', 'Cycle due dates must increase.');
      ids.add(cycle.id);
    }
    const open = cycles.at(-1);
    const months =
      (open.index + 1 - goal.reserve.anchorIndex) * goal.reserve.intervalMonths;
    if (months < 0)
      throw entityError(
        'reserve.anchorIndex',
        'The next cycle must follow the anchor index.',
      );
  }
  const hasRoundUpStep =
    goal.roundUpStep !== undefined && goal.roundUpStep !== null;
  const hasRoundUpAccount =
    goal.roundUpAccountId !== undefined && goal.roundUpAccountId !== null;
  if (hasRoundUpStep && !hasRoundUpAccount) {
    throw entityError(
      'roundUpAccountId',
      'A round-up step requires a round-up account.',
    );
  }
  if (!hasRoundUpStep && hasRoundUpAccount) {
    throw entityError('roundUpStep', 'A round-up account requires a step.');
  }
  if (goal.challenge) {
    const fixedWeekly = goal.challenge.kind === 'fixed-weekly';
    const hasAmount =
      goal.challenge.amount !== undefined && goal.challenge.amount !== null;
    if (fixedWeekly && !hasAmount) {
      throw entityError(
        'challenge.amount',
        'A fixed-weekly challenge requires an amount.',
      );
    }
    if (!fixedWeekly && hasAmount) {
      throw entityError(
        'challenge.amount',
        'This challenge kind does not accept an amount.',
      );
    }
  }
  return goal;
}

export const validateDebtGoal = (value) => validate(value, DEBT_GOAL_SCHEMA);
export const validatePlanSettings = (value) =>
  validate(value, PLAN_SETTINGS_SCHEMA);

export function validateContribution(value) {
  return validate(value, CONTRIBUTION_SCHEMA);
}

export function validateHolding(value) {
  const holding = validate(value, HOLDING_SCHEMA);
  if (holding.quantity === '0' && !holding.archivedAt) {
    throw entityError(
      'quantity',
      'An active holding must have a positive quantity.',
    );
  }
  if (
    holding.terms?.applicationDate &&
    holding.terms.maturityDate &&
    holding.terms.maturityDate < holding.terms.applicationDate
  ) {
    throw entityError(
      'terms.maturityDate',
      'Must not be before applicationDate.',
    );
  }
  if (
    holding.archivedAt !== undefined &&
    holding.archivedAt !== null &&
    holding.quantity !== '0'
  ) {
    throw entityError(
      'archivedAt',
      'An archived holding must have zero quantity.',
    );
  }
  return holding;
}

export const validateInvestmentEvent = (value) =>
  validate(value, INVESTMENT_EVENT_SCHEMA);
export const validateInvestmentValuation = (value) =>
  validate(value, INVESTMENT_VALUATION_SCHEMA);

export function validateActivity(value) {
  const activity = validate(value, ACTIVITY_SCHEMA);
  const tradeValue = mulRound(activity.quantity, activity.price);
  if (activity.type === 'buy') {
    if (activity.realizedGain !== undefined && activity.realizedGain !== null) {
      throw entityError('realizedGain', 'Only a sell records a realized gain.');
    }
    if (activity.amount !== tradeValue + activity.fee) {
      throw entityError('amount', 'Expected the trade value plus the fee.');
    }
    return activity;
  }
  if (activity.realizedGain === undefined || activity.realizedGain === null) {
    throw entityError('realizedGain', 'Field is required for a sell.');
  }
  if (activity.amount !== tradeValue - activity.fee) {
    throw entityError('amount', 'Expected the trade value minus the fee.');
  }
  return activity;
}

export function validatePriceEntry(value) {
  return validate(value, PRICE_ENTRY_SCHEMA);
}

export function validateSampleBatch(value) {
  return validate(value, SAMPLE_BATCH_SCHEMA);
}

export const CARRYOVER_SCHEMA = {
  id: rules.uuid(),
  categoryId: rules.uuid(),
  startMonth: rules.month(),
  mode: { type: 'string', required: true, enum: ['surplus', 'signed'] },
  currency: rules.currency(),
};

export const REVIEW_SCHEMA = {
  id: rules.uuid(),
  month: rules.month(),
  state: {
    type: 'string',
    required: true,
    enum: ['draft', 'reviewed', 'reopened'],
  },
  note: { type: 'string', default: '', maxLength: 10000 },
  reviewedAt: {
    type: 'string',
    nullable: true,
    check: (v) => isTimestamp(v) || 'Expected a UTC timestamp.',
  },
  reopenedAt: {
    type: 'string',
    nullable: true,
    check: (v) => isTimestamp(v) || 'Expected a UTC timestamp.',
  },
  fingerprint: {
    type: 'string',
    nullable: true,
    check: (v) => /^[0-9a-f]{64}$/.test(v) || 'Expected a SHA-256 fingerprint.',
  },
  assumptions: {
    type: 'object',
    nullable: true,
    check: (v) =>
      (isValidCurrency(v.currency) &&
        Array.isArray(v.budgets) &&
        Array.isArray(v.rates)) ||
      'Expected review assumptions.',
  },
  createdAt: timestampRule(),
  updatedAt: timestampRule(),
};

const ENTITY_VALIDATORS = {
  financialScenarios: (value) => {
    const scenario = validate(value, {
      id: rules.uuid(),
      definition: { type: 'object', required: true },
      fingerprints: {
        type: 'object',
        required: true,
        check: (v) =>
          Object.values(v).every(
            (x) => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x),
          ),
      },
      createdAt: timestampRule(),
      updatedAt: timestampRule(),
    });
    validateScenario(scenario.definition);
    return scenario;
  },
  customReports: (value) => {
    const report = validate(value, {
      id: rules.uuid(),
      name: {
        type: 'string',
        required: true,
        trim: true,
        minLength: 1,
        maxLength: 100,
      },
      definition: { type: 'object', required: true },
      createdAt: timestampRule(),
      updatedAt: timestampRule(),
    });
    validateReportDefinition(report.definition);
    return report;
  },
  budgetCarryovers: (value) => validate(value, CARRYOVER_SCHEMA),
  monthlyReviews: (value) => {
    const review = validate(value, REVIEW_SCHEMA);
    if (
      review.state !== 'draft' &&
      (!review.reviewedAt || !review.fingerprint || !review.assumptions)
    ) {
      throw entityError(
        'state',
        'A reviewed or reopened month requires its original review assumptions and fingerprint.',
      );
    }
    if (review.state === 'reopened' && !review.reopenedAt) {
      throw entityError(
        'reopenedAt',
        'A reopened review requires a timestamp.',
      );
    }
    return review;
  },
  recurringDismissals: (value) =>
    validate(value, {
      id: rules.uuid(),
      suggestionKey: {
        type: 'string',
        required: true,
        check: (v) => /^[0-9a-f]{64}$/.test(v),
      },
      fingerprint: {
        type: 'string',
        required: true,
        check: (v) => /^[0-9a-f]{64}$/.test(v),
      },
    }),
  categories: validateCategory,
  accounts: validateAccount,
  cardReductionPlans: validateCardReductionPlan,
  creditInstallments: validateCreditInstallment,
  transactions: validateTransaction,
  recurring: validateRecurring,
  budgets: validateBudget,
  categoryRules: validateCategoryRule,
  goals: validateGoal,
  debtGoals: validateDebtGoal,
  contributions: validateContribution,
  transactionTemplates: (value) => validate(value, TEMPLATE_SCHEMA),
  batchReceipts: (value) => validate(value, BATCH_RECEIPT_SCHEMA),
  holdings: validateHolding,
  activities: validateActivity,
  investmentLots: (value) => validate(value, INVESTMENT_LOT_SCHEMA),
  investmentEvents: (value) => validate(value, INVESTMENT_EVENT_SCHEMA),
  investmentValuations: (value) => validate(value, INVESTMENT_VALUATION_SCHEMA),
  indexObservations: (value) => validate(value, INDEX_OBSERVATION_SCHEMA),
  fxObservations: (value) => validate(value, FX_OBSERVATION_SCHEMA),
  sampleBatches: validateSampleBatch,
};

function unprocessable(details) {
  return new AppError('UNPROCESSABLE', 422, 'Store is not valid.', details);
}

function collectEntity(details, validator, value, path) {
  try {
    validator(value);
  } catch (error) {
    if (error instanceof AppError && Array.isArray(error.details)) {
      for (const detail of error.details) {
        details.push({
          field: detail.field ? `${path}.${detail.field}` : path,
          message: detail.message,
        });
      }
      return;
    }
    throw error;
  }
}

function checkUniqueIds(items, name, details) {
  const seen = new Set();
  items.forEach((item, index) => {
    if (!isPlainObject(item) || typeof item.id !== 'string') {
      return;
    }
    if (seen.has(item.id)) {
      details.push({ field: `${name}[${index}].id`, message: 'Duplicate id.' });
      return;
    }
    seen.add(item.id);
  });
}

function checkReferences(store, details) {
  const accounts = new Map(
    store.accounts.map((account) => [account.id, account]),
  );
  const categories = new Map(
    store.categories.map((category) => [category.id, category]),
  );
  const groups = new Set(store.categories.map((category) => category.group));
  const recurring = new Map(store.recurring.map((rule) => [rule.id, rule]));
  const goals = new Map(store.goals.map((goal) => [goal.id, goal]));
  const activeDebtAccounts = new Set();
  const holdings = new Map(
    store.holdings.map((holding) => [holding.id, holding]),
  );
  const transactions = new Map(
    store.transactions.map((transaction) => [transaction.id, transaction]),
  );

  store.transactions.forEach((transaction, index) => {
    const path = `transactions[${index}]`;
    const account = accounts.get(transaction.accountId);
    if (!account) {
      details.push({
        field: `${path}.accountId`,
        message: 'Account does not exist.',
      });
    } else if (transaction.currency !== account.currency) {
      details.push({
        field: `${path}.currency`,
        message: `Expected the account currency (${account.currency}).`,
      });
    }
    if (account) {
      try {
        validatePaymentMethod(
          transaction.paymentMethod,
          transaction.kind,
          account,
        );
      } catch (error) {
        details.push({
          field: `${path}.${error.details?.[0]?.field ?? 'paymentMethod'}`,
          message:
            error.details?.[0]?.message ?? 'Payment method is not valid.',
        });
      }
    }

    if (
      transaction.recurringId !== null &&
      transaction.recurringId !== undefined &&
      !recurring.has(transaction.recurringId)
    ) {
      details.push({
        field: `${path}.recurringId`,
        message: 'Recurring rule does not exist.',
      });
    }

    if (transaction.kind === 'transfer') {
      const target = accounts.get(transaction.toAccountId);
      if (!target) {
        details.push({
          field: `${path}.toAccountId`,
          message: 'Destination account does not exist.',
        });
        return;
      }
      if (target.id === transaction.accountId) {
        details.push({
          field: `${path}.toAccountId`,
          message: 'The destination account must differ from the source.',
        });
      }
      if (transaction.toCurrency !== target.currency) {
        details.push({
          field: `${path}.toCurrency`,
          message: `Expected the destination account currency (${target.currency}).`,
        });
      }
      if (transaction.currency === transaction.toCurrency) {
        if (transaction.toAmount !== transaction.amount) {
          details.push({
            field: `${path}.toAmount`,
            message:
              'A same-currency transfer must move the same amount on both legs.',
          });
        }
      } else if (!(transaction.toAmount > 0)) {
        details.push({
          field: `${path}.toAmount`,
          message:
            'A cross-currency transfer requires a positive destination amount.',
        });
      }
      return;
    }

    const references = transaction.categoryAllocations
      ? transaction.categoryAllocations.map((part, i) => [
          part.categoryId,
          `categoryAllocations[${i}].categoryId`,
        ])
      : [[transaction.categoryId, 'categoryId']];
    for (const [id, field] of references) {
      const category = categories.get(id);
      if (!category || category.kind !== transaction.kind) {
        details.push({
          field: `${path}.${field}`,
          message: category
            ? `Expected a ${transaction.kind} category.`
            : 'Category does not exist.',
        });
      }
    }
  });

  store.recurring.forEach((rule, index) => {
    const path = `recurring[${index}]`;
    const account = accounts.get(rule.accountId);
    if (!account) {
      details.push({
        field: `${path}.accountId`,
        message: 'Account does not exist.',
      });
    } else if (rule.currency !== account.currency) {
      details.push({
        field: `${path}.currency`,
        message: `Expected the account currency (${account.currency}).`,
      });
    }
    if (account) {
      try {
        validatePaymentMethod(
          rule.paymentMethod,
          rule.type === 'transfer' ? 'transfer' : 'expense',
          account,
        );
      } catch (error) {
        details.push({
          field: `${path}.${error.details?.[0]?.field ?? 'paymentMethod'}`,
          message:
            error.details?.[0]?.message ?? 'Payment method is not valid.',
        });
      }
    }

    for (const allocation of rule.allocations ?? []) {
      if (
        allocation.goalId !== null &&
        allocation.goalId !== undefined &&
        !goals.has(allocation.goalId)
      ) {
        details.push({
          field: `${path}.allocations`,
          message: 'Allocated goal does not exist.',
        });
      }
    }

    if (rule.type === 'transfer') {
      const target = accounts.get(rule.toAccountId);
      if (!target) {
        details.push({
          field: `${path}.toAccountId`,
          message: 'Destination account does not exist.',
        });
        return;
      }
      if (target.id === rule.accountId) {
        details.push({
          field: `${path}.toAccountId`,
          message: 'The destination account must differ from the source.',
        });
      }
      if (rule.toCurrency !== target.currency) {
        details.push({
          field: `${path}.toCurrency`,
          message: `Expected the destination account currency (${target.currency}).`,
        });
      }
      if (rule.currency === rule.toCurrency) {
        if (rule.toAmount !== rule.amount) {
          details.push({
            field: `${path}.toAmount`,
            message:
              'A same-currency transfer must move the same amount on both legs.',
          });
        }
      } else if (!(rule.toAmount > 0)) {
        details.push({
          field: `${path}.toAmount`,
          message:
            'A cross-currency transfer requires a positive destination amount.',
        });
      }
      return;
    }

    const category = categories.get(rule.categoryId);
    if (!category) {
      details.push({
        field: `${path}.categoryId`,
        message: 'Category does not exist.',
      });
      return;
    }
    const expectedKind = rule.type === 'income' ? 'income' : 'expense';
    if (category.kind !== expectedKind) {
      details.push({
        field: `${path}.categoryId`,
        message: `Expected an ${expectedKind} category.`,
      });
    }
  });

  const installmentLinks = new Set();
  const installmentIds = new Set();
  store.creditInstallments.forEach((agreement, index) => {
    const path = `creditInstallments[${index}]`;
    const card = accounts.get(agreement.cardId);
    const category = categories.get(agreement.categoryId);
    if (!card || card.type !== 'credit' || card.currency !== agreement.currency)
      details.push({
        field: `${path}.cardId`,
        message: 'Expected a credit account in the agreement currency.',
      });
    if (!category || category.kind !== 'expense')
      details.push({
        field: `${path}.categoryId`,
        message: 'Expected an expense category.',
      });
    for (const item of agreement.items) {
      if (installmentIds.has(item.id))
        details.push({
          field: path,
          message: 'Installment ID is already in use.',
        });
      installmentIds.add(item.id);
      if (!item.transactionId) continue;
      if (installmentLinks.has(item.transactionId))
        details.push({
          field: path,
          message: 'Transaction is already linked to an installment.',
        });
      installmentLinks.add(item.transactionId);
      const tx = transactions.get(item.transactionId);
      // A deleted charge remains linked for review until explicitly unlinked.
      if (
        tx &&
        (tx.kind !== 'expense' ||
          tx.accountId !== agreement.cardId ||
          tx.currency !== agreement.currency ||
          tx.amount !== item.amount)
      )
        details.push({
          field: path,
          message:
            'Review the linked charge before changing its account, currency, kind or amount.',
        });
    }
    if (agreement.payoffTransactionId) {
      const tx = transactions.get(agreement.payoffTransactionId);
      if (
        tx &&
        (tx.status !== 'cleared' ||
          !(
            (tx.kind === 'expense' &&
              tx.accountId === agreement.cardId &&
              tx.currency === agreement.currency) ||
            (tx.kind === 'transfer' &&
              tx.toAccountId === agreement.cardId &&
              tx.toCurrency === agreement.currency)
          ))
      )
        details.push({
          field: path,
          message:
            'Review the linked early payoff before changing the ledger entry.',
        });
    }
    const refundTotals = new Map();
    for (const refund of agreement.refunds) {
      const original = agreement.items.find(
        (item) => item.transactionId === refund.originalTransactionId,
      );
      const tx = transactions.get(refund.transactionId);
      if (
        !original ||
        refund.amount > original.amount ||
        (tx &&
          (tx.kind !== 'income' ||
            tx.accountId !== agreement.cardId ||
            tx.currency !== agreement.currency ||
            tx.amount !== refund.amount))
      )
        details.push({
          field: path,
          message:
            'Refund must reference its original charge and matching card credit.',
        });
      const refunded =
        (refundTotals.get(refund.originalTransactionId) ?? 0) + refund.amount;
      refundTotals.set(refund.originalTransactionId, refunded);
      if (original && refunded > original.amount)
        details.push({
          field: path,
          message: 'Refunds exceed the original charge.',
        });
      if (installmentLinks.has(refund.transactionId))
        details.push({
          field: path,
          message: 'Refund transaction is already linked.',
        });
      installmentLinks.add(refund.transactionId);
    }
  });

  const cardPlanKeys = new Set();
  store.cardReductionPlans.forEach((plan, index) => {
    const path = `cardReductionPlans[${index}]`;
    const card = accounts.get(plan.cardId);
    if (!card) {
      details.push({
        field: `${path}.cardId`,
        message: 'Credit account does not exist.',
      });
    } else if (card.type !== 'credit') {
      details.push({
        field: `${path}.cardId`,
        message: 'A card reduction plan requires a credit account.',
      });
    }
    const key = `${plan.cardId}|${plan.effectiveMonth}`;
    if (cardPlanKeys.has(key)) {
      details.push({
        field: `${path}.effectiveMonth`,
        message: 'A plan already exists for this card and effective month.',
      });
    }
    cardPlanKeys.add(key);
  });

  const categoryRuleKeys = new Set();
  store.categoryRules.forEach((rule, index) => {
    const path = `categoryRules[${index}]`;
    const category = categories.get(rule.categoryId);
    if (!category) {
      details.push({
        field: `${path}.categoryId`,
        message: 'Category does not exist.',
      });
    } else if (category.kind !== rule.kind) {
      details.push({
        field: `${path}.categoryId`,
        message: `Expected a ${rule.kind} category.`,
      });
    }

    const key = `${rule.payee.trim().toLowerCase()}|${rule.kind}`;
    if (categoryRuleKeys.has(key)) {
      details.push({
        field: `${path}.payee`,
        message: 'A category rule already exists for this payee and kind.',
      });
    }
    categoryRuleKeys.add(key);
  });

  const carryCategories = new Set();
  store.budgetCarryovers.forEach((policy, index) => {
    const category = categories.get(policy.categoryId);
    if (
      !category ||
      category.kind !== 'expense' ||
      carryCategories.has(policy.categoryId)
    ) {
      details.push({
        field: `budgetCarryovers[${index}].categoryId`,
        message: 'Select a unique expense category.',
      });
    }
    carryCategories.add(policy.categoryId);
  });
  const budgetKeys = new Set();
  store.budgets.forEach((budget, index) => {
    const path = `budgets[${index}]`;
    if (budget.scopeType === 'category') {
      const category = categories.get(budget.scopeId);
      if (!category) {
        details.push({
          field: `${path}.scopeId`,
          message: 'Category does not exist.',
        });
      } else if (category.kind !== 'expense') {
        details.push({
          field: `${path}.scopeId`,
          message: 'A category budget requires an expense category.',
        });
      }
    } else if (budget.scopeType === 'group' && !groups.has(budget.scopeId)) {
      details.push({
        field: `${path}.scopeId`,
        message: 'Category group does not exist.',
      });
    }

    const key = `${budget.month}|${budget.scopeType}|${budget.scopeId ?? ''}`;
    if (budgetKeys.has(key)) {
      details.push({
        field: `${path}.scopeId`,
        message: 'A budget already exists for this month and scope.',
      });
    }
    budgetKeys.add(key);
  });

  store.transactionTemplates.forEach((template, index) => {
    if (template.accountId && !accounts.has(template.accountId))
      details.push({
        field: `transactionTemplates[${index}].accountId`,
        message: 'Template account does not exist.',
      });
    if (
      template.categoryId &&
      categories.get(template.categoryId)?.kind !== template.kind
    )
      details.push({
        field: `transactionTemplates[${index}].categoryId`,
        message: 'Template category is missing or has the wrong kind.',
      });
  });
  const settledExpenses = new Set();
  const refundAllocations = new Map();
  for (const goal of store.goals)
    for (const cycle of goal.reserve?.cycles ?? []) {
      for (const correction of cycle.corrections ?? []) {
        const used =
          (refundAllocations.get(correction.refundId) ?? 0) + correction.amount;
        refundAllocations.set(correction.refundId, used);
        const refund = transactions.get(correction.refundId);
        if (!refund || refund.status !== 'cleared' || used > refund.amount)
          details.push({
            field: 'goals',
            message:
              'Refund allocations cannot exceed the cleared refund amount.',
          });
      }
      for (const settlement of cycle.settlements) {
        if (settlement.amount > settlement.expenseAmount)
          details.push({
            field: 'goals',
            message: 'A reserve draw cannot exceed the expense.',
          });
        if (settledExpenses.has(settlement.expenseId))
          details.push({
            field: 'goals',
            message: 'An expense can be settled only once.',
          });
        settledExpenses.add(settlement.expenseId);
      }
    }

  store.goals.forEach((goal, index) => {
    const path = `goals[${index}]`;
    if (
      goal.reserve?.recurringRuleId &&
      !(store.recurring ?? []).some(
        (r) =>
          r.id === goal.reserve.recurringRuleId &&
          ['bill', 'subscription'].includes(r.type) &&
          r.currency === goal.currency,
      )
    ) {
      details.push({
        field: `${path}.reserve.recurringRuleId`,
        message: 'Choose a recurring bill in the goal currency.',
      });
    }
    if (goal.reserve) {
      const cycleIds = new Set(goal.reserve.cycles.map((cycle) => cycle.id));
      for (const contribution of store.contributions.filter(
        (c) => c.goalId === goal.id,
      )) {
        if (!cycleIds.has(contribution.cycleId))
          details.push({
            field: `${path}.reserve`,
            message: 'Every reserve contribution must belong to a cycle.',
          });
      }
      let carry = 0;
      for (const cycle of goal.reserve.cycles) {
        const daily = new Map();
        for (const c of store.contributions.filter(
          (entry) => entry.cycleId === cycle.id && entry.goalId === goal.id,
        )) {
          daily.set(
            c.date,
            (daily.get(c.date) ?? 0) +
              (c.kind === 'withdrawal' ? -c.amount : c.amount),
          );
        }
        for (const [, change] of [...daily].sort(([a], [b]) =>
          a.localeCompare(b),
        )) {
          carry += change;
          if (carry < 0)
            details.push({
              field: `${path}.reserve`,
              message: 'A reserve cycle cannot have a negative balance.',
            });
        }
        for (const correction of cycle.corrections ?? []) {
          const refund = transactions.get(correction.refundId);
          const entry = store.contributions.find(
            (c) => c.id === correction.contributionId,
          );
          if (
            !refund ||
            refund.kind !== 'income' ||
            refund.currency !== goal.currency ||
            !entry ||
            entry.goalId !== goal.id ||
            entry.cycleId !== cycle.id ||
            entry.kind !== 'contribution' ||
            entry.amount !== correction.amount
          ) {
            details.push({
              field: `${path}.reserve`,
              message:
                'A refund correction must retain its linked income and contribution.',
            });
          }
        }
        for (const settlement of cycle.settlements) {
          const expense = transactions.get(settlement.expenseId);
          const withdrawal = store.contributions.find(
            (c) => c.id === settlement.withdrawalId,
          );
          if (
            !expense ||
            expense.kind !== 'expense' ||
            expense.currency !== goal.currency ||
            expense.amount !== settlement.expenseAmount ||
            expense.status !== 'cleared'
          ) {
            details.push({
              field: `${path}.reserve`,
              message:
                'A settled expense must retain its amount, currency and cleared status.',
            });
          }
          if (
            settlement.transferId &&
            withdrawal?.transactionId !== settlement.transferId
          ) {
            details.push({
              field: `${path}.reserve`,
              message: 'A settlement transfer must retain its withdrawal link.',
            });
          }
          if (
            settlement.amount > 0 &&
            (!withdrawal ||
              withdrawal.goalId !== goal.id ||
              withdrawal.cycleId !== cycle.id ||
              withdrawal.kind !== 'withdrawal' ||
              withdrawal.amount !== settlement.amount)
          ) {
            details.push({
              field: `${path}.reserve`,
              message: 'A settled withdrawal must retain its cycle and amount.',
            });
          }
        }
      }
    }
    if (goal.linkedAccountId !== null && goal.linkedAccountId !== undefined) {
      const account = accounts.get(goal.linkedAccountId);
      if (!account) {
        details.push({
          field: `${path}.linkedAccountId`,
          message: 'Linked account does not exist.',
        });
      } else if (goal.currency !== account.currency) {
        details.push({
          field: `${path}.currency`,
          message: `Expected the linked account currency (${account.currency}).`,
        });
      } else if (
        goal.reserve &&
        !['checking', 'savings', 'cash', 'other'].includes(account.type)
      ) {
        details.push({
          field: `${path}.linkedAccountId`,
          message: 'A reserve requires a liquid linked account.',
        });
      }
    }
    if (goal.roundUpAccountId !== null && goal.roundUpAccountId !== undefined) {
      const account = accounts.get(goal.roundUpAccountId);
      if (!account) {
        details.push({
          field: `${path}.roundUpAccountId`,
          message: 'Round-up account does not exist.',
        });
      } else if (goal.currency !== account.currency) {
        details.push({
          field: `${path}.currency`,
          message: `Expected the round-up account currency (${account.currency}).`,
        });
      }
    }
  });

  store.debtGoals.forEach((goal, index) => {
    const path = `debtGoals[${index}]`;
    const account = accounts.get(goal.accountId);
    if (!account) {
      details.push({
        field: `${path}.accountId`,
        message: 'Account does not exist.',
      });
    } else if (!['credit', 'loan'].includes(account.type)) {
      details.push({
        field: `${path}.accountId`,
        message: 'A debt goal requires a credit or loan account.',
      });
    } else if (goal.currency !== account.currency) {
      details.push({
        field: `${path}.currency`,
        message: `Expected the account currency (${account.currency}).`,
      });
    }
    if (!goal.archived && activeDebtAccounts.has(goal.accountId)) {
      details.push({
        field: `${path}.accountId`,
        message: 'An active debt goal already exists for this account.',
      });
    }
    if (!goal.archived) activeDebtAccounts.add(goal.accountId);
  });

  collectEntity(
    details,
    validatePlanSettings,
    store.planSettings,
    'planSettings',
  );
  for (const [index, accountId] of (
    store.planSettings?.fundingAccountIds ?? []
  ).entries()) {
    const account = accounts.get(accountId);
    if (
      !account ||
      !['checking', 'savings', 'cash', 'other'].includes(account.type)
    ) {
      details.push({
        field: `planSettings.fundingAccountIds[${index}]`,
        message: 'A funding account must be a liquid asset account.',
      });
    }
  }
  for (const [index, goalId] of (
    store.planSettings?.goalPriority ?? []
  ).entries()) {
    if (!goals.has(goalId))
      details.push({
        field: `planSettings.goalPriority[${index}]`,
        message: 'Goal does not exist.',
      });
  }
  const allocatedGoals = new Set();
  for (const [index, allocation] of (
    store.planSettings?.goalAllocations ?? []
  ).entries()) {
    if (
      !goals.has(allocation.goalId) ||
      allocatedGoals.has(allocation.goalId)
    ) {
      details.push({
        field: `planSettings.goalAllocations[${index}].goalId`,
        message: 'Expected a unique existing goal.',
      });
    }
    allocatedGoals.add(allocation.goalId);
  }

  store.contributions.forEach((contribution, index) => {
    const path = `contributions[${index}]`;
    const goal = goals.get(contribution.goalId);
    if (!goal) {
      details.push({
        field: `${path}.goalId`,
        message: 'Goal does not exist.',
      });
    } else if (contribution.currency !== goal.currency) {
      details.push({
        field: `${path}.currency`,
        message: `Expected the goal currency (${goal.currency}).`,
      });
    }

    if (
      contribution.transactionId !== null &&
      contribution.transactionId !== undefined
    ) {
      const transaction = transactions.get(contribution.transactionId);
      if (!transaction) {
        details.push({
          field: `${path}.transactionId`,
          message: 'Transaction does not exist.',
        });
      } else if (contribution.kind === 'withdrawal') {
        if (
          transaction.kind !== 'transfer' ||
          transaction.currency !== contribution.currency ||
          transaction.amount !== contribution.amount
        ) {
          details.push({
            field: `${path}.transactionId`,
            message: 'Expected a transfer of the withdrawal amount.',
          });
        }
      } else if (
        transaction.kind !== 'transfer' ||
        transaction.toCurrency !== contribution.currency ||
        transaction.toAmount !== contribution.amount
      ) {
        details.push({
          field: `${path}.transactionId`,
          message: 'Expected a transfer of the contribution amount.',
        });
      }
    }
  });

  const goalBalances = new Map();
  store.contributions.forEach((contribution, index) => {
    const daily = goalBalances.get(contribution.goalId) ?? new Map();
    const amount =
      contribution.kind === 'withdrawal'
        ? -contribution.amount
        : contribution.amount;
    daily.set(contribution.date, (daily.get(contribution.date) ?? 0) + amount);
    goalBalances.set(contribution.goalId, daily);
  });
  for (const [goalId, daily] of goalBalances) {
    let balance = 0;
    for (const [date, change] of [...daily].sort(([left], [right]) =>
      left.localeCompare(right),
    )) {
      balance += change;
      if (balance < 0) {
        const index = store.contributions.findIndex(
          (contribution) =>
            contribution.goalId === goalId &&
            contribution.date === date &&
            contribution.kind === 'withdrawal',
        );
        details.push({
          field: `contributions[${index}].amount`,
          message: `The goal balance is negative on ${date}.`,
        });
      }
    }
  }

  store.holdings.forEach((holding, index) => {
    const path = `holdings[${index}]`;
    const account = accounts.get(holding.accountId);
    if (!account) {
      details.push({
        field: `${path}.accountId`,
        message: 'Account does not exist.',
      });
    } else if (account.type !== 'investment') {
      details.push({
        field: `${path}.accountId`,
        message: 'A holding requires an investment account.',
      });
    } else if (holding.currency !== account.currency) {
      details.push({
        field: `${path}.currency`,
        message: `Expected the account currency (${account.currency}).`,
      });
    }

    const priceKey = holdingPriceKey(holding, store.prices);
    const price = store.prices[priceKey];
    if (!price) {
      details.push({
        field: `${path}.symbol`,
        message: 'Price entry does not exist.',
      });
    } else if (price.currency !== holding.currency) {
      details.push({
        field: `${path}.symbol`,
        message: `Expected a ${holding.currency} price entry for ${holding.symbol}.`,
      });
    }
  });

  const priceCurrencies = new Map();
  store.holdings.forEach((holding, index) => {
    const key = holdingPriceKey(holding, store.prices);
    const currency = priceCurrencies.get(key);
    if (currency && currency !== holding.currency) {
      details.push({
        field: `holdings[${index}].currency`,
        message: `Price key ${key} is used with different currencies.`,
      });
    } else {
      priceCurrencies.set(key, holding.currency);
    }
  });

  store.activities.forEach((activity, index) => {
    const path = `activities[${index}]`;
    const holding = holdings.get(activity.holdingId);
    if (!holding) {
      details.push({
        field: `${path}.holdingId`,
        message: 'Holding does not exist.',
      });
    }
    if (!accounts.has(activity.accountId)) {
      details.push({
        field: `${path}.accountId`,
        message: 'Account does not exist.',
      });
    }
    if (holding && holding.accountId !== activity.accountId) {
      details.push({
        field: `${path}.accountId`,
        message: 'The activity must use the holding account.',
      });
    }
    if (holding && activity.currency !== holding.currency) {
      details.push({
        field: `${path}.currency`,
        message: `Expected the holding currency (${holding.currency}).`,
      });
    }
  });

  const lots = new Map(store.investmentLots.map((item) => [item.id, item]));
  const events = new Map(store.investmentEvents.map((item) => [item.id, item]));
  const checkInvestmentRecord = (item, index, collection) => {
    const path = `${collection}[${index}]`;
    const holding = holdings.get(item.holdingId);
    if (!holding) {
      details.push({
        field: `${path}.holdingId`,
        message: 'Holding does not exist.',
      });
      return;
    }
    if (item.accountId !== undefined) {
      const account = accounts.get(item.accountId);
      if (!account) {
        details.push({
          field: `${path}.accountId`,
          message: 'Account does not exist.',
        });
      } else if (account.currency !== item.currency) {
        details.push({
          field: `${path}.accountId`,
          message: 'The record must use the holding account and currency.',
        });
      }
      if (holding.accountId !== item.accountId)
        details.push({
          field: `${path}.accountId`,
          message: 'The record must use the holding account.',
        });
    }
    if (holding.currency !== item.currency)
      details.push({
        field: `${path}.currency`,
        message: `Expected the holding currency (${holding.currency}).`,
      });
  };
  store.investmentLots.forEach((item, index) =>
    checkInvestmentRecord(item, index, 'investmentLots'),
  );
  const cashLinks = new Set();
  store.investmentEvents.forEach((item, index) => {
    checkInvestmentRecord(item, index, 'investmentEvents');
    const holding = holdings.get(item.holdingId);
    if (
      item.lotId &&
      (!lots.has(item.lotId) ||
        lots.get(item.lotId).holdingId !== item.holdingId)
    ) {
      details.push({
        field: `investmentEvents[${index}].lotId`,
        message: 'Lot does not belong to this holding.',
      });
    }
    if (
      item.replacesEventId &&
      (!events.has(item.replacesEventId) ||
        events.get(item.replacesEventId).holdingId !== item.holdingId)
    ) {
      details.push({
        field: `investmentEvents[${index}].replacesEventId`,
        message: 'Event does not belong to this holding.',
      });
    }
    if (item.managedCash) {
      const trade = item.type === 'buy' || item.type === 'sell';
      if (
        trade &&
        (!item.quantity ||
          !item.priceMinor ||
          !item.activityId ||
          item.transactionId ||
          mulRound(item.quantity, item.priceMinor) !== item.amountMinor)
      ) {
        details.push({
          field: `investmentEvents[${index}]`,
          message:
            'A managed trade requires a matching activity and gross trade value.',
        });
      }
      if (
        item.type === 'income' &&
        (item.withholdingMinor > item.amountMinor ||
          item.activityId ||
          (item.amountMinor > item.withholdingMinor && !item.transactionId))
      ) {
        details.push({
          field: `investmentEvents[${index}]`,
          message:
            'A managed dividend requires valid withholding and a matching income transaction.',
        });
      }
    }
    if (
      item.reinvestmentOfEventId &&
      (!events.has(item.reinvestmentOfEventId) ||
        events.get(item.reinvestmentOfEventId).holdingId !== item.holdingId ||
        events.get(item.reinvestmentOfEventId).type !== 'income' ||
        item.type !== 'buy')
    ) {
      details.push({
        field: `investmentEvents[${index}].reinvestmentOfEventId`,
        message: 'Reinvestment must reference income for this holding.',
      });
    }
    for (const field of ['activityId', 'transactionId']) {
      const reference = item[field];
      if (!reference) continue;
      const key = `${field}:${reference}`;
      if (cashLinks.has(key))
        details.push({
          field: `investmentEvents[${index}].${field}`,
          message: 'Cash record is already linked to an investment event.',
        });
      cashLinks.add(key);
      const record =
        field === 'activityId'
          ? store.activities.find((activity) => activity.id === reference)
          : transactions.get(reference);
      if (!record || record.accountId !== item.accountId) {
        details.push({
          field: `investmentEvents[${index}].${field}`,
          message: 'Linked cash record must belong to the holding account.',
        });
      }
      if (record && item.managedCash) {
        const valid =
          field === 'activityId'
            ? record.holdingId === item.holdingId &&
              record.type === item.type &&
              record.date === item.date &&
              record.quantity === item.quantity &&
              record.price === item.priceMinor &&
              record.fee === item.feeMinor &&
              record.amount ===
                item.amountMinor +
                  (item.type === 'buy' ? item.feeMinor : -item.feeMinor)
            : item.type === 'income' &&
              record.kind === 'income' &&
              record.status === 'cleared' &&
              record.date === item.date &&
              record.amount === item.amountMinor - item.withholdingMinor;
        if (!valid)
          details.push({
            field: `investmentEvents[${index}].${field}`,
            message:
              'Edit the linked cash record through the investment event.',
          });
      }
    }
  });
  for (const [index, holding] of store.holdings.entries()) {
    if (!holding.lotAccounting) continue;
    const holdingEvents = store.investmentEvents.filter(
      (item) => item.holdingId === holding.id,
    );
    const holdingLots = store.investmentLots.filter(
      (item) => item.holdingId === holding.id,
    );
    try {
      const replay = replayHolding({
        holding,
        lots: holdingLots,
        events: holdingEvents,
        asOf: '9999-12-31',
      });
      if (
        quantityUnits(replay.remainingQuantity) !==
        quantityUnits(holding.quantity)
      )
        details.push({
          field: `holdings[${index}].quantity`,
          message: 'Quantity must match the investment event history.',
        });
    } catch (error) {
      details.push({
        field: `holdings[${index}].quantity`,
        message: error.message,
      });
    }
    for (const income of holdingEvents.filter(
      (item) => item.type === 'income',
    )) {
      const children = holdingEvents.filter(
        (item) => item.reinvestmentOfEventId === income.id,
      );
      if (
        children.some((item) => item.date < income.date) ||
        children.reduce(
          (sum, item) => sum + item.amountMinor + item.feeMinor,
          0,
        ) >
          income.amountMinor - income.withholdingMinor
      )
        details.push({
          field: `holdings[${index}]`,
          message:
            'Reinvestment cannot exceed the available dividend proceeds.',
        });
    }
  }
  store.investmentValuations.forEach((item, index) =>
    checkInvestmentRecord(item, index, 'investmentValuations'),
  );
  const valuationDates = new Set();
  store.investmentValuations.forEach((item, index) => {
    const key = `${item.holdingId}|${item.date}`;
    if (valuationDates.has(key))
      details.push({
        field: `investmentValuations[${index}].date`,
        message: 'A valuation already exists for this holding and date.',
      });
    valuationDates.add(key);
  });
  const indexDates = new Set();
  store.indexObservations.forEach((item, index) => {
    const key = `${item.index}|${item.date}`;
    if (indexDates.has(key))
      details.push({
        field: `indexObservations[${index}].date`,
        message: 'An observation already exists for this index and date.',
      });
    indexDates.add(key);
  });
  const fxDates = new Set();
  store.fxObservations.forEach((item, index) => {
    const base = item.baseCurrency ?? 'USD';
    if (item.currency === base)
      details.push({
        field: `fxObservations[${index}].currency`,
        message: 'The currency pair must contain two different currencies.',
      });
    const key = `${[base, item.currency].sort().join('|')}|${item.date}`;
    if (fxDates.has(key))
      details.push({
        field: `fxObservations[${index}].date`,
        message:
          'An observation already exists for this currency pair and date.',
      });
    fxDates.add(key);
  });
}

/**
 * Validates a complete store object. Structural problems (unknown collections,
 * invalid entities, missing collections, duplicate ids) and referential
 * integrity problems are reported together, each with a path such as
 * `transactions[3].accountId`, then thrown as one AppError("UNPROCESSABLE").
 */
export function validateStore(store) {
  if (!isPlainObject(store)) {
    throw unprocessable([
      { field: 'store', message: 'Expected a store object.' },
    ]);
  }

  const details = [];

  for (const key of Object.keys(store)) {
    if (!STORE_COLLECTIONS.includes(key)) {
      details.push({ field: key, message: 'Unknown store collection.' });
    }
  }

  if (!isPlainObject(store.settings)) {
    details.push({ field: 'settings', message: 'Expected an object.' });
  } else {
    collectEntity(details, validateSettings, store.settings, 'settings');
  }
  try {
    validateBusiness(store.business, store.settings);
  } catch (error) {
    details.push({ field: 'business', message: error.message });
  }
  if (!isPlainObject(store.planSettings)) {
    details.push({ field: 'planSettings', message: 'Expected an object.' });
  }

  for (const name of ARRAY_COLLECTIONS) {
    const items = store[name];
    if (!Array.isArray(items)) {
      details.push({ field: name, message: 'Expected an array.' });
      continue;
    }
    items.forEach((item, index) => {
      collectEntity(
        details,
        ENTITY_VALIDATORS[name],
        item,
        `${name}[${index}]`,
      );
    });
    checkUniqueIds(items, name, details);
  }

  if (!isPlainObject(store.prices)) {
    details.push({ field: 'prices', message: 'Expected an object.' });
  } else {
    for (const [symbol, entry] of Object.entries(store.prices)) {
      if (!(
        isSymbol(symbol) || /^[^:]{1,30}:[A-Z0-9._-]{1,20}$/.test(symbol)
      )) {
        details.push({
          field: `prices.${symbol}`,
          message:
            'Expected an uppercase symbol of 1 to 20 characters (A-Z, 0-9, dot, underscore, hyphen) as the key.',
        });
        continue;
      }
      collectEntity(details, validatePriceEntry, entry, `prices.${symbol}`);
    }
  }

  if (Array.isArray(store.sampleBatches)) {
    const sampleIds = new Set();
    store.sampleBatches.forEach((batch, index) => {
      if (!isPlainObject(batch) || typeof batch.sampleId !== 'string') {
        return;
      }
      if (sampleIds.has(batch.sampleId)) {
        details.push({
          field: `sampleBatches[${index}].sampleId`,
          message: 'A batch already exists for this sample.',
        });
        return;
      }
      sampleIds.add(batch.sampleId);
    });
  }

  if (details.length === 0) {
    checkReferences(store, details);
  }

  if (details.length > 0) {
    throw unprocessable(details);
  }

  return store;
}
