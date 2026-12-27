import {
  addDays,
  addMonths,
  diffDays,
  monthOf,
  monthRange,
  toDayNumber,
} from '../domain/dates.js';
import { mulRound } from '../domain/money.js';
import { notFound } from '../errors.js';
import { defaultCategories } from './default-categories.js';
import { SAMPLE_IDS } from './schema.js';

export { SAMPLE_IDS };

const MS_PER_DAY = 86_400_000;
const WINDOW_DAYS = 365;
const ACCOUNT_START_OFFSET_DAYS = 420;
const DEFAULT_TODAY = '2026-06-15';
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// Dates are laid out on a calendar relative to this anchor, then expressed as
// fixed day offsets from `today`. That keeps the dataset realistic while every
// date moves by exactly the same number of days when `today` changes.
const DATE_ANCHOR = DEFAULT_TODAY;

const DATASET_INFO = Object.freeze({
  'young-professional': {
    seed: 0x51a1,
    name: 'Young professional',
    description:
      'A single earner covering rent, bills, a student loan and first investments.',
  },
  family: {
    seed: 0x51a2,
    name: 'Family',
    description:
      'A two-income household with a mortgage, childcare and college savings.',
  },
  freelancer: {
    seed: 0x51a3,
    name: 'Freelancer',
    description:
      'Irregular invoice income across USD and BRL accounts with living costs abroad.',
  },
  'debt-payoff-investor': {
    seed: 0x51a4,
    name: 'Debt payoff investor',
    description:
      'Aggressive card and loan payoff alongside monthly contributions to a growing portfolio.',
  },
  'real-with-dollars': {
    seed: 0x51a5,
    name: 'Real with dollars',
    description:
      'A Brazilian household earning in reais while holding dollar investments and a USD card.',
  },
});

function mulberry32(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function createRandom(seed) {
  const next = mulberry32(seed);
  return {
    next,
    int(min, max) {
      return min + Math.floor(next() * (max - min + 1));
    },
    pick(items) {
      return items[Math.floor(next() * items.length)];
    },
  };
}

function createIdFactory(random) {
  return function nextId() {
    const bytes = [];
    for (let index = 0; index < 16; index += 1) {
      bytes.push(random.int(0, 255));
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = bytes
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
    return [
      hex.slice(0, 8),
      hex.slice(8, 12),
      hex.slice(12, 16),
      hex.slice(16, 20),
      hex.slice(20, 32),
    ].join('-');
  };
}

function createTimestampFactory(random) {
  return function timestampOn(date) {
    const milliseconds =
      toDayNumber(date) * MS_PER_DAY + random.int(0, 86_399) * 1000;
    return new Date(milliseconds).toISOString();
  };
}

function monthSequence(first, last) {
  const months = [];
  let current = first;
  while (current <= last) {
    months.push(current);
    current = monthOf(addMonths(`${current}-01`, 1));
  }
  return months;
}

function dayInMonth(month, day) {
  const { end } = monthRange(month);
  const lastDay = Number(end.slice(8));
  return `${month}-${String(Math.min(day, lastDay)).padStart(2, '0')}`;
}

function nextOccurrence(days, from) {
  const month = monthOf(from);
  const nextMonth = monthOf(addMonths(`${month}-01`, 1));
  const candidates = [
    ...days.map((day) => dayInMonth(month, day)),
    ...days.map((day) => dayInMonth(nextMonth, day)),
  ].sort();
  return candidates.find((date) => date > from) ?? candidates.at(-1);
}

function previousOccurrence(days, from) {
  const month = monthOf(from);
  const previousMonth = monthOf(addMonths(`${month}-01`, -1));
  const candidates = [
    ...days.map((day) => dayInMonth(previousMonth, day)),
    ...days.map((day) => dayInMonth(month, day)),
  ].sort();
  const eligible = candidates.filter((date) => date <= from);
  return eligible.length > 0 ? eligible.at(-1) : null;
}

function countOccurrences(days, startDate, endDate) {
  if (!endDate || endDate < startDate) {
    return 0;
  }
  let count = 0;
  let month = monthOf(startDate);
  const lastMonth = monthOf(endDate);
  while (month <= lastMonth) {
    for (const day of days) {
      const date = dayInMonth(month, day);
      if (date >= startDate && date <= endDate) {
        count += 1;
      }
    }
    month = monthOf(addMonths(`${month}-01`, 1));
  }
  return count;
}

function createBuilder(today, seed) {
  const random = createRandom(seed);
  const nextId = createIdFactory(random);
  const timestampOn = createTimestampFactory(random);

  const windowStart = addDays(today, -WINDOW_DAYS);
  const monthIndexes = monthSequence(monthOf(windowStart), monthOf(today)).map(
    (_, index) => index,
  );
  const inWindow = (date) => date >= windowStart && date <= today;

  function dateAt(monthIndex, day) {
    const anchorDate = dayInMonth(
      monthOf(addMonths(DATE_ANCHOR, -monthIndex)),
      day,
    );
    return addDays(today, diffDays(anchorDate, DATE_ANCHOR));
  }

  function monthsAhead(count) {
    return addDays(today, diffDays(addMonths(DATE_ANCHOR, count), DATE_ANCHOR));
  }

  const categories = defaultCategories();
  const categoryByName = new Map(
    categories.map((category) => [category.name, category]),
  );

  function categoryId(name) {
    const category = categoryByName.get(name);
    if (!category) {
      throw new Error(`Unknown sample category: ${name}.`);
    }
    return category.id;
  }

  const accounts = [];
  const accountById = new Map();
  const goals = [];
  const goalById = new Map();
  const recurring = [];
  const transactions = [];
  const budgets = [];
  const contributions = [];
  const holdings = [];
  const holdingById = new Map();
  const activities = [];
  const prices = {};

  function requireAccount(id) {
    const account = accountById.get(id);
    if (!account) {
      throw new Error('Unknown sample account.');
    }
    return account;
  }

  function requireGoal(id) {
    const goal = goalById.get(id);
    if (!goal) {
      throw new Error('Unknown sample goal.');
    }
    return goal;
  }

  function requireHolding(id) {
    const holding = holdingById.get(id);
    if (!holding) {
      throw new Error('Unknown sample holding.');
    }
    return holding;
  }

  function addAccount(config) {
    const createdAt = timestampOn(addDays(today, -ACCOUNT_START_OFFSET_DAYS));
    const account = {
      id: nextId(),
      name: config.name,
      type: config.type,
      currency: config.currency,
      initialBalance: config.initialBalance,
      color: config.color,
      note: config.note ?? null,
      archived: false,
      createdAt,
      updatedAt: createdAt,
    };
    if (config.type === 'credit') {
      account.creditLimit = config.creditLimit;
      account.statementDay = config.statementDay;
      account.dueDay = config.dueDay;
      account.minPaymentRate = config.minPaymentRate ?? 0.02;
      account.minPaymentFloor = config.minPaymentFloor ?? 2500;
      account.apr = config.apr ?? null;
    } else if (config.apr !== undefined) {
      account.apr = config.apr;
    }
    accounts.push(account);
    accountById.set(account.id, account);
    return account;
  }

  function addGoal(config) {
    const createdAt = timestampOn(addDays(today, -config.createdOffsetDays));
    const goal = {
      id: nextId(),
      name: config.name,
      targetAmount: config.targetAmount,
      currency: config.currency,
      targetDate: config.targetDate ?? null,
      linkedAccountId: config.linkedAccountId ?? null,
      color: config.color,
      icon: config.icon,
      archived: false,
      createdAt,
      updatedAt: createdAt,
    };
    goals.push(goal);
    goalById.set(goal.id, goal);
    return goal;
  }

  function addRecurring(config) {
    const account = requireAccount(config.accountId);
    const createdAt = timestampOn(config.startDate);
    const days = config.secondDayOfMonth
      ? [config.dayOfMonth, config.secondDayOfMonth]
      : [config.dayOfMonth];
    const nextAnchor = nextOccurrence(days, DATE_ANCHOR);
    const lastAnchor = previousOccurrence(days, DATE_ANCHOR);
    const nextDue = addDays(today, diffDays(nextAnchor, DATE_ANCHOR));
    const lastPostedDate = lastAnchor
      ? addDays(today, diffDays(lastAnchor, DATE_ANCHOR))
      : null;
    const postedCount = countOccurrences(
      days,
      addDays(DATE_ANCHOR, -WINDOW_DAYS),
      lastAnchor,
    );
    const rule = {
      id: nextId(),
      type: config.type,
      name: config.name,
      amount: config.amount,
      currency: account.currency,
      variable: config.variable ?? false,
      frequency: config.frequency ?? 'monthly',
      startDate: config.startDate,
      dayOfMonth: config.dayOfMonth,
      secondDayOfMonth: config.secondDayOfMonth ?? null,
      endDate: null,
      autoPost: config.autoPost ?? true,
      notifyDaysBefore: config.notifyDaysBefore ?? 3,
      accountId: config.accountId,
      toAccountId: config.toAccountId ?? null,
      toAmount: config.toAmount ?? null,
      toCurrency: config.toCurrency ?? null,
      categoryId: config.categoryId ?? null,
      payee: config.payee,
      note: config.note ?? null,
      url: config.url ?? null,
      allocations: config.allocations ?? [],
      amountHistory: config.amountHistory ?? [
        { date: config.startDate, amount: config.amount },
      ],
      nextDue,
      lastPostedDate,
      postedCount,
      active: true,
      createdAt,
      updatedAt: createdAt,
    };
    recurring.push(rule);
    return rule;
  }

  function addTransaction(config) {
    const account = requireAccount(config.accountId);
    const createdAt = timestampOn(config.date);
    const transaction = {
      id: nextId(),
      date: config.date,
      kind: config.kind,
      amount: config.amount,
      currency: account.currency,
      accountId: config.accountId,
      toAccountId: null,
      toAmount: null,
      toCurrency: null,
      categoryId: config.categoryId ?? null,
      payee: config.payee,
      note: config.note ?? null,
      status: config.status ?? 'cleared',
      recurringId: config.recurringId ?? null,
      tags: config.tags ?? [],
      createdAt,
      updatedAt: createdAt,
    };
    if (config.kind === 'transfer') {
      const target = requireAccount(config.toAccountId);
      transaction.toAccountId = target.id;
      transaction.toCurrency = target.currency;
      transaction.toAmount =
        config.toAmount ??
        (target.currency === account.currency ? config.amount : null);
      if (!(transaction.toAmount > 0)) {
        throw new Error('A transfer requires a positive destination amount.');
      }
    }
    transactions.push(transaction);
    return transaction;
  }

  function addTransfer(config) {
    return addTransaction({ ...config, kind: 'transfer' });
  }

  function monthlyTransaction({ index, day, ...config }) {
    const date = dateAt(index, day);
    if (!inWindow(date)) {
      return null;
    }
    return addTransaction({ ...config, date });
  }

  function monthlyTransfer({ index, day, ...config }) {
    const date = dateAt(index, day);
    if (!inWindow(date)) {
      return null;
    }
    return addTransfer({ ...config, date });
  }

  function addExpenseSeries(config) {
    for (
      let offset = config.startOffset ?? 0;
      offset <= WINDOW_DAYS;
      offset += config.step
    ) {
      const date = addDays(today, -offset);
      if (date < windowStart) {
        break;
      }
      addTransaction({
        date,
        kind: 'expense',
        accountId: config.accountId,
        categoryId: config.categoryId,
        amount: random.int(config.min, config.max),
        payee: random.pick(config.payees),
        tags: config.tags ?? [],
      });
    }
  }

  function addContribution(config) {
    const goal = requireGoal(config.goalId);
    const createdAt = timestampOn(config.date);
    const contribution = {
      id: nextId(),
      goalId: config.goalId,
      date: config.date,
      kind: 'contribution',
      amount: config.amount,
      currency: goal.currency,
      note: config.note ?? null,
      transactionId: config.transactionId ?? null,
      createdAt,
      updatedAt: createdAt,
    };
    contributions.push(contribution);
    return contribution;
  }

  function addHolding(config) {
    const account = requireAccount(config.accountId);
    const createdAt = timestampOn(config.since);
    const holding = {
      id: nextId(),
      accountId: config.accountId,
      currency: account.currency,
      symbol: config.symbol,
      name: config.name,
      assetClass: config.assetClass,
      quantity: config.quantity,
      avgCost: config.avgCost,
      since: config.since,
      note: null,
      createdAt,
      updatedAt: createdAt,
    };
    holdings.push(holding);
    holdingById.set(holding.id, holding);
    return holding;
  }

  function addActivity(config) {
    const holding = requireHolding(config.holdingId);
    const createdAt = timestampOn(config.date);
    const fee = config.fee ?? 0;
    activities.push({
      id: nextId(),
      holdingId: holding.id,
      accountId: holding.accountId,
      date: config.date,
      type: config.type ?? 'buy',
      currency: holding.currency,
      quantity: config.quantity,
      price: config.price,
      fee,
      amount: mulRound(config.quantity, config.price) + fee,
      realizedGain: null,
      note: null,
      createdAt,
      updatedAt: createdAt,
    });
  }

  function addPrice(symbol, config) {
    const history = [];
    for (let step = 6; step >= 1; step -= 1) {
      const date = dateAt(step, 28);
      history.push({
        date,
        price: Math.max(100, config.price + random.int(-700, 700)),
      });
    }
    history.push({ date: today, price: config.price });
    prices[symbol] = {
      currency: config.currency,
      price: config.price,
      updatedAt: timestampOn(today),
      source: 'sample',
      history,
    };
  }

  function addBudget(config) {
    const createdAt = timestampOn(addDays(today, -20));
    budgets.push({
      id: nextId(),
      month: config.month ?? monthOf(today),
      scopeType: config.scopeType,
      scopeId: config.scopeId ?? null,
      amount: config.amount,
      currency: config.currency,
      createdAt,
      updatedAt: createdAt,
    });
  }

  function holdingWithPrice(config) {
    const holding = addHolding(config);
    addPrice(config.symbol, {
      currency: holding.currency,
      price: config.price,
    });
    return holding;
  }

  function finish(baseCurrency) {
    return {
      settings: {
        bookType: 'personal',
        currency: baseCurrency,
        fxRates: { USD: 1, BRL: 5.4, JPY: 150 },
        locale: 'en-US',
        theme: 'system',
        accent: 'gold',
        firstDayOfWeek: 0,
        onboarded: true,
      },
      business: null,
      categories,
      accounts,
      transactions,
      recurring,
      recurringDismissals: [],
      budgets,
      budgetCarryovers: [],
      monthlyReviews: [],
      customReports: [],
      financialScenarios: [],
      cardReductionPlans: [],
      creditInstallments: [],
      debtGoals: [],
      planSettings: {
        id: 'plan-settings',
        debtStrategy: 'highest-interest',
        cashBuffer: { amount: 0, currency: baseCurrency },
        plannedSavings: 0,
        plannedExtraDebt: 0,
        fundingAccountIds: [],
        goalPriority: [],
      },
      categoryRules: [],
      goals,
      contributions,
      transactionTemplates: [],
      batchReceipts: [],
      holdings,
      activities,
      investmentLots: [],
      investmentEvents: [],
      investmentValuations: [],
      indexObservations: [],
      fxObservations: [],
      prices,
      sampleBatches: [],
    };
  }

  return {
    today,
    windowStart,
    monthIndexes,
    random,
    nextId,
    inWindow,
    dateAt,
    monthsAhead,
    categoryId,
    addAccount,
    addGoal,
    addRecurring,
    addTransaction,
    addTransfer,
    monthlyTransaction,
    monthlyTransfer,
    addExpenseSeries,
    addContribution,
    addHolding,
    addActivity,
    addPrice,
    addBudget,
    holdingWithPrice,
    finish,
  };
}

function buildYoungProfessional(b) {
  const checking = b.addAccount({
    name: 'Everyday Checking',
    type: 'checking',
    currency: 'USD',
    initialBalance: 420000,
    color: '#c9951b',
    note: 'Income and bills.',
  });
  const savings = b.addAccount({
    name: 'High-Yield Savings',
    type: 'savings',
    currency: 'USD',
    initialBalance: 860000,
    color: '#1f9d6a',
    note: 'Emergency fund and travel savings.',
  });
  const wallet = b.addAccount({
    name: 'Wallet Cash',
    type: 'cash',
    currency: 'USD',
    initialBalance: 12000,
    color: '#667085',
  });
  const card = b.addAccount({
    name: 'Goldline Rewards Card',
    type: 'credit',
    currency: 'USD',
    initialBalance: -145000,
    color: '#d98b06',
    creditLimit: 600000,
    statementDay: 8,
    dueDay: 3,
    apr: 22.99,
  });
  const studentLoan = b.addAccount({
    name: 'Student Loan',
    type: 'loan',
    currency: 'USD',
    initialBalance: -1840000,
    color: '#d9534f',
    apr: 5.5,
  });
  const brokerage = b.addAccount({
    name: 'Brokerage',
    type: 'investment',
    currency: 'USD',
    initialBalance: 25000,
    color: '#7c5cd6',
  });

  const emergency = b.addGoal({
    name: 'Emergency fund',
    targetAmount: 1200000,
    currency: 'USD',
    linkedAccountId: savings.id,
    targetDate: b.monthsAhead(12),
    color: '#1f9d6a',
    icon: 'shield-check',
    createdOffsetDays: 400,
  });
  const travel = b.addGoal({
    name: 'Travel fund',
    targetAmount: 400000,
    currency: 'USD',
    targetDate: b.monthsAhead(6),
    color: '#3b82c4',
    icon: 'plane',
    createdOffsetDays: 250,
  });
  const laptop = b.addGoal({
    name: 'New laptop',
    targetAmount: 220000,
    currency: 'USD',
    targetDate: b.monthsAhead(4),
    color: '#7c5cd6',
    icon: 'laptop',
    createdOffsetDays: 180,
  });

  const salary = b.addRecurring({
    type: 'income',
    name: 'Semi-monthly salary',
    amount: 283333,
    frequency: 'semimonthly',
    startDate: b.windowStart,
    dayOfMonth: 15,
    secondDayOfMonth: 28,
    accountId: checking.id,
    categoryId: b.categoryId('Salary'),
    payee: 'Juniper Analytics',
    allocations: [
      {
        id: b.nextId(),
        label: 'Emergency fund',
        mode: 'percent',
        value: 10,
        goalId: emergency.id,
      },
      {
        id: b.nextId(),
        label: 'Travel fund',
        mode: 'fixed',
        value: 15000,
        goalId: travel.id,
      },
    ],
  });
  const rent = b.addRecurring({
    type: 'bill',
    name: 'Rent',
    amount: 165000,
    startDate: b.windowStart,
    dayOfMonth: 1,
    accountId: checking.id,
    categoryId: b.categoryId('Rent'),
    payee: 'Maple Court Apartments',
    notifyDaysBefore: 5,
  });
  b.addRecurring({
    type: 'bill',
    name: 'Electricity',
    amount: 9800,
    variable: true,
    startDate: b.windowStart,
    dayOfMonth: 12,
    accountId: checking.id,
    categoryId: b.categoryId('Utilities'),
    payee: 'City Power',
  });
  const internet = b.addRecurring({
    type: 'bill',
    name: 'Internet',
    amount: 6500,
    startDate: b.windowStart,
    dayOfMonth: 8,
    accountId: checking.id,
    categoryId: b.categoryId('Internet'),
    payee: 'Fiberline',
  });
  b.addRecurring({
    type: 'bill',
    name: 'Mobile plan',
    amount: 4500,
    startDate: b.windowStart,
    dayOfMonth: 20,
    accountId: checking.id,
    categoryId: b.categoryId('Utilities'),
    payee: 'Cellwave',
  });
  for (const subscription of [
    {
      name: 'Streaming video',
      amount: 1599,
      day: 3,
      payee: 'Streamly',
    },
    { name: 'Music streaming', amount: 1099, day: 7, payee: 'TuneBox' },
    { name: 'Note taking app', amount: 899, day: 11, payee: 'Cloudnote' },
    { name: 'Workout app', amount: 2499, day: 16, payee: 'FitTrack' },
    { name: 'News membership', amount: 600, day: 22, payee: 'Newsstand' },
  ]) {
    b.addRecurring({
      type: 'subscription',
      name: subscription.name,
      amount: subscription.amount,
      startDate: b.windowStart,
      dayOfMonth: subscription.day,
      accountId: checking.id,
      categoryId: b.categoryId('Subscriptions'),
      payee: subscription.payee,
    });
  }
  const cardRule = b.addRecurring({
    type: 'transfer',
    name: 'Card payment',
    amount: 30000,
    startDate: b.windowStart,
    dayOfMonth: 10,
    accountId: checking.id,
    toAccountId: card.id,
    toAmount: 30000,
    toCurrency: 'USD',
    payee: 'Card payment',
  });
  const loanRule = b.addRecurring({
    type: 'transfer',
    name: 'Student loan payment',
    amount: 35000,
    startDate: b.windowStart,
    dayOfMonth: 5,
    accountId: checking.id,
    toAccountId: studentLoan.id,
    toAmount: 35000,
    toCurrency: 'USD',
    payee: 'Student loan payment',
  });
  const brokerageRule = b.addRecurring({
    type: 'transfer',
    name: 'Brokerage transfer',
    amount: 30000,
    startDate: b.windowStart,
    dayOfMonth: 16,
    accountId: checking.id,
    toAccountId: brokerage.id,
    toAmount: 30000,
    toCurrency: 'USD',
    payee: 'Brokerage transfer',
  });
  const savingsRule = b.addRecurring({
    type: 'transfer',
    name: 'Savings transfer',
    amount: 30000,
    frequency: 'semimonthly',
    startDate: b.windowStart,
    dayOfMonth: 15,
    secondDayOfMonth: 28,
    accountId: checking.id,
    toAccountId: savings.id,
    toAmount: 30000,
    toCurrency: 'USD',
    payee: 'Savings transfer',
  });

  const holdings = [
    {
      symbol: 'AVQ',
      name: 'Aurora Quality ETF',
      assetClass: 'etf',
      quantity: '12.5',
      avgCost: 8200,
      price: 9450,
      buy: '0.5',
    },
    {
      symbol: 'NLX',
      name: 'Nexa Logistics',
      assetClass: 'stock',
      quantity: '8',
      avgCost: 15400,
      price: 17850,
      buy: '0.25',
    },
    {
      symbol: 'ORBT',
      name: 'Orbit Grid',
      assetClass: 'stock',
      quantity: '20',
      avgCost: 4300,
      price: 5120,
      buy: '1',
    },
  ].map((config) => ({
    ...b.holdingWithPrice({
      accountId: brokerage.id,
      symbol: config.symbol,
      name: config.name,
      assetClass: config.assetClass,
      quantity: config.quantity,
      avgCost: config.avgCost,
      price: config.price,
      since: addDays(b.today, -320),
    }),
    buy: config.buy,
  }));

  const savingsTransfers = [];
  b.monthIndexes.forEach((index) => {
    for (const day of [15, 28]) {
      b.monthlyTransaction({
        index,
        day,
        kind: 'income',
        accountId: checking.id,
        categoryId: b.categoryId('Salary'),
        amount: salary.amount,
        payee: 'Juniper Analytics',
        recurringId: salary.id,
        tags: ['salary'],
      });
    }
    b.monthlyTransaction({
      index,
      day: 1,
      kind: 'expense',
      accountId: checking.id,
      categoryId: b.categoryId('Rent'),
      amount: 165000,
      payee: 'Maple Court Apartments',
      recurringId: rent.id,
    });
    b.monthlyTransaction({
      index,
      day: 12,
      kind: 'expense',
      accountId: checking.id,
      categoryId: b.categoryId('Utilities'),
      amount: b.random.int(7200, 14800),
      payee: 'City Power',
      status: 'pending',
    });
    b.monthlyTransaction({
      index,
      day: 8,
      kind: 'expense',
      accountId: checking.id,
      categoryId: b.categoryId('Internet'),
      amount: 6500,
      payee: 'Fiberline',
      recurringId: internet.id,
    });
    b.monthlyTransaction({
      index,
      day: 20,
      kind: 'expense',
      accountId: checking.id,
      categoryId: b.categoryId('Utilities'),
      amount: 4500,
      payee: 'Cellwave',
    });
    b.monthlyTransaction({
      index,
      day: 5,
      kind: 'expense',
      accountId: checking.id,
      categoryId: b.categoryId('Health'),
      amount: 4500,
      payee: 'Wellness Clinic',
    });
    b.monthlyTransaction({
      index,
      day: 6,
      kind: 'expense',
      accountId: card.id,
      categoryId: b.categoryId('Shopping'),
      amount: b.random.int(4500, 18000),
      payee: 'Northside Mall',
    });
    b.monthlyTransaction({
      index,
      day: 24,
      kind: 'expense',
      accountId: checking.id,
      categoryId: b.categoryId('Entertainment'),
      amount: b.random.int(2500, 7200),
      payee: 'Rialto Cinema',
    });

    b.monthlyTransfer({
      index,
      day: 10,
      accountId: checking.id,
      toAccountId: card.id,
      amount: b.random.int(18000, 52000),
      payee: 'Card payment',
      recurringId: cardRule.id,
    });
    b.monthlyTransfer({
      index,
      day: 5,
      accountId: checking.id,
      toAccountId: studentLoan.id,
      amount: 35000,
      payee: 'Student loan payment',
      recurringId: loanRule.id,
    });
    b.monthlyTransfer({
      index,
      day: 16,
      accountId: checking.id,
      toAccountId: brokerage.id,
      amount: 30000,
      payee: 'Brokerage transfer',
      recurringId: brokerageRule.id,
    });

    const savingsDate = b.dateAt(index, 15);
    if (b.inWindow(savingsDate)) {
      savingsTransfers.push(
        b.addTransfer({
          date: savingsDate,
          accountId: checking.id,
          toAccountId: savings.id,
          amount: 30000,
          payee: 'Savings transfer',
          recurringId: savingsRule.id,
        }),
      );
    }

    if (index % 2 === 0) {
      b.monthlyTransaction({
        index,
        day: 10,
        kind: 'expense',
        accountId: checking.id,
        categoryId: b.categoryId('Dining'),
        amount: b.random.int(3200, 9500),
        payee: 'Taverna Lucia',
      });
    }
  });

  for (const transfer of savingsTransfers) {
    b.addContribution({
      goalId: emergency.id,
      date: transfer.date,
      amount: transfer.toAmount,
      note: 'Automatic savings',
      transactionId: transfer.id,
    });
  }
  b.monthIndexes.forEach((index) => {
    const date = b.dateAt(index, 10);
    if (index % 2 === 0 && b.inWindow(date)) {
      b.addContribution({
        goalId: travel.id,
        date,
        amount: 15000,
        note: 'Travel fund',
      });
    }
    if (index % 3 === 0 && b.inWindow(date)) {
      b.addContribution({
        goalId: laptop.id,
        date,
        amount: 20000,
        note: 'Laptop fund',
      });
    }
  });

  b.monthIndexes.forEach((index) => {
    const date = b.dateAt(index, 18);
    if (!b.inWindow(date)) {
      return;
    }
    const config = holdings[index % holdings.length];
    b.addActivity({
      holdingId: config.id,
      date,
      quantity: config.buy,
      price: config.avgCost + b.random.int(0, 600),
      fee: index % 2 === 0 ? 0 : 99,
    });
  });

  b.addExpenseSeries({
    accountId: checking.id,
    categoryId: b.categoryId('Groceries'),
    payees: ['Green Basket', 'Corner Market', 'Fresh Fields'],
    min: 7000,
    max: 14000,
    step: 7,
    tags: ['weekly'],
  });
  b.addExpenseSeries({
    accountId: checking.id,
    categoryId: b.categoryId('Dining'),
    payees: ['Taverna Lucia', 'Sushi Corner', 'Pasta House'],
    min: 2200,
    max: 8600,
    step: 5,
    startOffset: 2,
  });
  b.addExpenseSeries({
    accountId: wallet.id,
    categoryId: b.categoryId('Coffee'),
    payees: ['Daily Grind', 'Bean Street'],
    min: 350,
    max: 850,
    step: 4,
    startOffset: 1,
  });

  b.addBudget({
    scopeType: 'category',
    scopeId: b.categoryId('Groceries'),
    amount: 55000,
    currency: 'USD',
  });
  b.addBudget({
    scopeType: 'category',
    scopeId: b.categoryId('Dining'),
    amount: 22000,
    currency: 'USD',
  });
  b.addBudget({
    scopeType: 'group',
    scopeId: 'Housing',
    amount: 200000,
    currency: 'USD',
  });
  b.addBudget({ scopeType: 'total', amount: 320000, currency: 'USD' });

  return b.finish('USD');
}

function buildFamily(b) {
  const checking = b.addAccount({
    name: 'Joint Checking',
    type: 'checking',
    currency: 'USD',
    initialBalance: 620000,
    color: '#c9951b',
    note: 'Household income and bills.',
  });
  const savings = b.addAccount({
    name: 'Joint Savings',
    type: 'savings',
    currency: 'USD',
    initialBalance: 2400000,
    color: '#1f9d6a',
  });
  const householdCard = b.addAccount({
    name: 'Household Card',
    type: 'credit',
    currency: 'USD',
    initialBalance: -310000,
    color: '#d98b06',
    creditLimit: 1200000,
    statementDay: 18,
    dueDay: 12,
    apr: 20.99,
  });
  const partnerCard = b.addAccount({
    name: 'Partner Card',
    type: 'credit',
    currency: 'USD',
    initialBalance: -185000,
    color: '#3b82c4',
    creditLimit: 800000,
    statementDay: 5,
    dueDay: 25,
    apr: 18.99,
  });
  const mortgage = b.addAccount({
    name: 'Mortgage',
    type: 'loan',
    currency: 'USD',
    initialBalance: -28500000,
    color: '#b8860b',
    apr: 6.1,
  });
  const autoLoan = b.addAccount({
    name: 'Auto Loan',
    type: 'loan',
    currency: 'USD',
    initialBalance: -1650000,
    color: '#d9534f',
    apr: 7.2,
  });
  const brokerage = b.addAccount({
    name: 'Brokerage',
    type: 'investment',
    currency: 'USD',
    initialBalance: 60000,
    color: '#7c5cd6',
  });

  const college = b.addGoal({
    name: 'College fund',
    targetAmount: 2400000,
    currency: 'USD',
    linkedAccountId: savings.id,
    targetDate: b.monthsAhead(120),
    color: '#1f9d6a',
    icon: 'graduation-cap',
    createdOffsetDays: 500,
  });
  const vacation = b.addGoal({
    name: 'Vacation',
    targetAmount: 600000,
    currency: 'USD',
    targetDate: b.monthsAhead(8),
    color: '#3b82c4',
    icon: 'plane',
    createdOffsetDays: 300,
  });
  const newCar = b.addGoal({
    name: 'New car',
    targetAmount: 1500000,
    currency: 'USD',
    targetDate: b.monthsAhead(24),
    color: '#7c5cd6',
    icon: 'car',
    createdOffsetDays: 200,
  });

  const salary = b.addRecurring({
    type: 'income',
    name: 'Semi-monthly salary',
    amount: 400000,
    frequency: 'semimonthly',
    startDate: b.windowStart,
    dayOfMonth: 15,
    secondDayOfMonth: 28,
    accountId: checking.id,
    categoryId: b.categoryId('Salary'),
    payee: 'Broadleaf Health',
    allocations: [
      {
        id: b.nextId(),
        label: 'College fund',
        mode: 'percent',
        value: 12,
        goalId: college.id,
      },
      {
        id: b.nextId(),
        label: 'Vacation',
        mode: 'fixed',
        value: 20000,
        goalId: vacation.id,
      },
    ],
  });
  const partTime = b.addRecurring({
    type: 'income',
    name: 'Part-time income',
    amount: 316667,
    startDate: b.windowStart,
    dayOfMonth: 20,
    accountId: checking.id,
    categoryId: b.categoryId('Freelance'),
    payee: 'Lakeside Tutoring',
  });
  const mortgageRule = b.addRecurring({
    type: 'transfer',
    name: 'Mortgage payment',
    amount: 185000,
    startDate: b.windowStart,
    dayOfMonth: 1,
    accountId: checking.id,
    toAccountId: mortgage.id,
    toAmount: 185000,
    toCurrency: 'USD',
    payee: 'Mortgage payment',
  });
  const autoRule = b.addRecurring({
    type: 'transfer',
    name: 'Auto loan payment',
    amount: 42000,
    startDate: b.windowStart,
    dayOfMonth: 8,
    accountId: checking.id,
    toAccountId: autoLoan.id,
    toAmount: 42000,
    toCurrency: 'USD',
    payee: 'Auto loan payment',
  });
  b.addRecurring({
    type: 'bill',
    name: 'Childcare',
    amount: 95000,
    startDate: b.windowStart,
    dayOfMonth: 3,
    accountId: checking.id,
    categoryId: b.categoryId('Education'),
    payee: 'Bright Steps Childcare',
  });
  b.addRecurring({
    type: 'bill',
    name: 'Family insurance',
    amount: 21000,
    startDate: b.windowStart,
    dayOfMonth: 12,
    accountId: checking.id,
    categoryId: b.categoryId('Insurance'),
    payee: 'Harbor Mutual',
  });
  b.addRecurring({
    type: 'bill',
    name: 'Utilities',
    amount: 18000,
    variable: true,
    startDate: b.windowStart,
    dayOfMonth: 14,
    accountId: checking.id,
    categoryId: b.categoryId('Utilities'),
    payee: 'Metro Utility',
  });
  b.addRecurring({
    type: 'bill',
    name: 'Internet',
    amount: 7000,
    startDate: b.windowStart,
    dayOfMonth: 9,
    accountId: checking.id,
    categoryId: b.categoryId('Internet'),
    payee: 'Fiberline',
  });
  b.addRecurring({
    type: 'subscription',
    name: 'Streaming bundle',
    amount: 2999,
    startDate: b.windowStart,
    dayOfMonth: 6,
    accountId: checking.id,
    categoryId: b.categoryId('Subscriptions'),
    payee: 'Streamly',
  });
  const savingsRule = b.addRecurring({
    type: 'transfer',
    name: 'Savings transfer',
    amount: 60000,
    startDate: b.windowStart,
    dayOfMonth: 15,
    accountId: checking.id,
    toAccountId: savings.id,
    toAmount: 60000,
    toCurrency: 'USD',
    payee: 'Savings transfer',
  });

  const holdings = [
    {
      symbol: 'SAGE',
      name: 'Sage Ridge Fund',
      assetClass: 'fund',
      quantity: '40',
      avgCost: 5400,
      price: 6120,
      buy: '1',
    },
    {
      symbol: 'TIDE',
      name: 'Tidewater Energy',
      assetClass: 'stock',
      quantity: '25',
      avgCost: 9200,
      price: 10450,
      buy: '0.5',
    },
    {
      symbol: 'ZEPH',
      name: 'Zephyr Robotics',
      assetClass: 'stock',
      quantity: '10',
      avgCost: 21500,
      price: 24800,
      buy: '0.25',
    },
    {
      symbol: 'PINE',
      name: 'Pinecrest Core ETF',
      assetClass: 'etf',
      quantity: '60',
      avgCost: 3800,
      price: 4320,
      buy: '2',
    },
    {
      symbol: 'LUMA',
      name: 'Luma Health',
      assetClass: 'stock',
      quantity: '15',
      avgCost: 12800,
      price: 14100,
      buy: '0.5',
    },
  ].map((config) => ({
    ...b.holdingWithPrice({
      accountId: brokerage.id,
      symbol: config.symbol,
      name: config.name,
      assetClass: config.assetClass,
      quantity: config.quantity,
      avgCost: config.avgCost,
      price: config.price,
      since: addDays(b.today, -360),
    }),
    buy: config.buy,
  }));

  const savingsTransfers = [];
  b.monthIndexes.forEach((index) => {
    for (const day of [15, 28]) {
      b.monthlyTransaction({
        index,
        day,
        kind: 'income',
        accountId: checking.id,
        categoryId: b.categoryId('Salary'),
        amount: salary.amount,
        payee: 'Broadleaf Health',
        recurringId: salary.id,
        tags: ['salary'],
      });
    }
    b.monthlyTransaction({
      index,
      day: 20,
      kind: 'income',
      accountId: checking.id,
      categoryId: b.categoryId('Freelance'),
      amount: partTime.amount,
      payee: 'Lakeside Tutoring',
      recurringId: partTime.id,
    });
    b.monthlyTransaction({
      index,
      day: 1,
      kind: 'expense',
      accountId: mortgage.id,
      categoryId: b.categoryId('Card interest'),
      amount: b.random.int(95000, 145000),
      payee: 'Harbor Mortgage',
    });
    b.monthlyTransaction({
      index,
      day: 8,
      kind: 'expense',
      accountId: autoLoan.id,
      categoryId: b.categoryId('Card interest'),
      amount: b.random.int(6500, 9900),
      payee: 'Roadway Auto Credit',
    });
    b.monthlyTransaction({
      index,
      day: 3,
      kind: 'expense',
      accountId: checking.id,
      categoryId: b.categoryId('Education'),
      amount: 95000,
      payee: 'Bright Steps Childcare',
    });
    b.monthlyTransaction({
      index,
      day: 12,
      kind: 'expense',
      accountId: checking.id,
      categoryId: b.categoryId('Insurance'),
      amount: 21000,
      payee: 'Harbor Mutual',
    });
    b.monthlyTransaction({
      index,
      day: 14,
      kind: 'expense',
      accountId: checking.id,
      categoryId: b.categoryId('Utilities'),
      amount: b.random.int(14000, 26000),
      payee: 'Metro Utility',
      status: 'pending',
    });
    b.monthlyTransaction({
      index,
      day: 9,
      kind: 'expense',
      accountId: checking.id,
      categoryId: b.categoryId('Internet'),
      amount: 7000,
      payee: 'Fiberline',
    });
    b.monthlyTransaction({
      index,
      day: 6,
      kind: 'expense',
      accountId: checking.id,
      categoryId: b.categoryId('Subscriptions'),
      amount: 2999,
      payee: 'Streamly',
    });
    b.monthlyTransaction({
      index,
      day: 11,
      kind: 'expense',
      accountId: householdCard.id,
      categoryId: b.categoryId('Shopping'),
      amount: b.random.int(12000, 42000),
      payee: 'Northside Mall',
    });
    b.monthlyTransaction({
      index,
      day: 17,
      kind: 'expense',
      accountId: partnerCard.id,
      categoryId: b.categoryId('Health'),
      amount: b.random.int(4500, 18000),
      payee: 'Wellness Clinic',
    });

    b.monthlyTransfer({
      index,
      day: 1,
      accountId: checking.id,
      toAccountId: mortgage.id,
      amount: 185000,
      payee: 'Mortgage payment',
      recurringId: mortgageRule.id,
    });
    b.monthlyTransfer({
      index,
      day: 8,
      accountId: checking.id,
      toAccountId: autoLoan.id,
      amount: 42000,
      payee: 'Auto loan payment',
      recurringId: autoRule.id,
    });
    b.monthlyTransfer({
      index,
      day: 22,
      accountId: checking.id,
      toAccountId: householdCard.id,
      amount: b.random.int(22000, 48000),
      payee: 'Card payment',
    });
    b.monthlyTransfer({
      index,
      day: 10,
      accountId: checking.id,
      toAccountId: partnerCard.id,
      amount: b.random.int(15000, 36000),
      payee: 'Card payment',
    });

    const savingsDate = b.dateAt(index, 15);
    if (b.inWindow(savingsDate)) {
      savingsTransfers.push(
        b.addTransfer({
          date: savingsDate,
          accountId: checking.id,
          toAccountId: savings.id,
          amount: 60000,
          payee: 'Savings transfer',
          recurringId: savingsRule.id,
        }),
      );
    }

    if (index % 3 === 1) {
      b.monthlyTransaction({
        index,
        day: 24,
        kind: 'expense',
        accountId: checking.id,
        categoryId: b.categoryId('Home maintenance'),
        amount: b.random.int(8000, 35000),
        payee: 'Hearth and Home Repair',
      });
    }
  });

  for (const transfer of savingsTransfers) {
    b.addContribution({
      goalId: college.id,
      date: transfer.date,
      amount: transfer.toAmount,
      note: 'Automatic college savings',
      transactionId: transfer.id,
    });
  }
  b.monthIndexes.forEach((index) => {
    const date = b.dateAt(index, 20);
    if (!b.inWindow(date)) {
      return;
    }
    if (index % 2 === 0) {
      b.addContribution({
        goalId: vacation.id,
        date,
        amount: 20000,
        note: 'Vacation fund',
      });
    }
    if (index % 4 === 0) {
      b.addContribution({
        goalId: newCar.id,
        date,
        amount: 50000,
        note: 'Car fund',
      });
    }
  });

  b.monthIndexes.forEach((index) => {
    const date = b.dateAt(index, 19);
    if (!b.inWindow(date)) {
      return;
    }
    const config = holdings[index % holdings.length];
    b.addActivity({
      holdingId: config.id,
      date,
      quantity: config.buy,
      price: config.avgCost + b.random.int(0, 500),
      fee: index % 2 === 0 ? 0 : 99,
    });
  });

  b.addExpenseSeries({
    accountId: checking.id,
    categoryId: b.categoryId('Groceries'),
    payees: ['Green Basket', 'Corner Market', 'Fresh Fields'],
    min: 12000,
    max: 24000,
    step: 7,
    tags: ['weekly'],
  });
  b.addExpenseSeries({
    accountId: checking.id,
    categoryId: b.categoryId('Dining'),
    payees: ['Taverna Lucia', 'Sushi Corner', 'Pasta House'],
    min: 3200,
    max: 11000,
    step: 6,
    startOffset: 3,
  });
  b.addExpenseSeries({
    accountId: checking.id,
    categoryId: b.categoryId('Fuel'),
    payees: ['Metro Fuel', 'Route 9 Fuel'],
    min: 4200,
    max: 7800,
    step: 9,
    startOffset: 4,
  });

  b.addBudget({
    scopeType: 'category',
    scopeId: b.categoryId('Groceries'),
    amount: 90000,
    currency: 'USD',
  });
  b.addBudget({
    scopeType: 'category',
    scopeId: b.categoryId('Dining'),
    amount: 35000,
    currency: 'USD',
  });
  b.addBudget({
    scopeType: 'group',
    scopeId: 'Housing',
    amount: 260000,
    currency: 'USD',
  });
  b.addBudget({ scopeType: 'total', amount: 650000, currency: 'USD' });

  return b.finish('USD');
}

function buildFreelancer(b) {
  const business = b.addAccount({
    name: 'Business Checking',
    type: 'checking',
    currency: 'USD',
    initialBalance: 780000,
    color: '#c9951b',
    note: 'Invoice income and USD bills.',
  });
  const brlChecking = b.addAccount({
    name: 'Conta Corrente',
    type: 'checking',
    currency: 'BRL',
    initialBalance: 520000,
    color: '#1f9d6a',
    note: 'Everyday spending in Brazil.',
  });
  const brlSavings = b.addAccount({
    name: 'Poupanca Reserva',
    type: 'savings',
    currency: 'BRL',
    initialBalance: 1850000,
    color: '#2f9e8f',
  });
  const brlCard = b.addAccount({
    name: 'Cartao Viagem',
    type: 'credit',
    currency: 'BRL',
    initialBalance: -240000,
    color: '#d98b06',
    creditLimit: 800000,
    statementDay: 10,
    dueDay: 5,
    apr: 24.5,
  });
  const brokerage = b.addAccount({
    name: 'Brokerage',
    type: 'investment',
    currency: 'USD',
    initialBalance: 15000,
    color: '#7c5cd6',
  });

  const emergency = b.addGoal({
    name: 'Reserva de emergencia',
    targetAmount: 1200000,
    currency: 'BRL',
    linkedAccountId: brlSavings.id,
    targetDate: b.monthsAhead(12),
    color: '#1f9d6a',
    icon: 'shield-check',
    createdOffsetDays: 380,
  });
  const notebook = b.addGoal({
    name: 'Notebook fund',
    targetAmount: 250000,
    currency: 'USD',
    targetDate: b.monthsAhead(5),
    color: '#7c5cd6',
    icon: 'laptop',
    createdOffsetDays: 200,
  });
  const homeOffice = b.addGoal({
    name: 'Home office fund',
    targetAmount: 180000,
    currency: 'USD',
    targetDate: b.monthsAhead(9),
    color: '#3b82c4',
    icon: 'desk',
    createdOffsetDays: 150,
  });

  const retainer = b.addRecurring({
    type: 'income',
    name: 'Retainer',
    amount: 150000,
    startDate: b.windowStart,
    dayOfMonth: 5,
    accountId: business.id,
    categoryId: b.categoryId('Freelance'),
    payee: 'Northline Studio',
    allocations: [
      {
        id: b.nextId(),
        label: 'Notebook fund',
        mode: 'fixed',
        value: 10000,
        goalId: notebook.id,
      },
    ],
  });
  const exchangeRule = b.addRecurring({
    type: 'transfer',
    name: 'Transfer to Brazil',
    amount: 200000,
    startDate: b.windowStart,
    dayOfMonth: 5,
    accountId: business.id,
    toAccountId: brlChecking.id,
    toAmount: 1080000,
    toCurrency: 'BRL',
    payee: 'Transfer to Brazil',
  });
  b.addRecurring({
    type: 'bill',
    name: 'Estimated tax',
    amount: 120000,
    frequency: 'quarterly',
    startDate: b.windowStart,
    dayOfMonth: 15,
    accountId: business.id,
    categoryId: b.categoryId('Taxes'),
    payee: 'Federal Tax Office',
    notifyDaysBefore: 7,
  });
  b.addRecurring({
    type: 'bill',
    name: 'Aluguel',
    amount: 220000,
    startDate: b.windowStart,
    dayOfMonth: 10,
    accountId: brlChecking.id,
    categoryId: b.categoryId('Rent'),
    payee: 'Jardim Alameda',
  });
  b.addRecurring({
    type: 'bill',
    name: 'Internet',
    amount: 12000,
    startDate: b.windowStart,
    dayOfMonth: 8,
    accountId: brlChecking.id,
    categoryId: b.categoryId('Internet'),
    payee: 'Fiberline',
  });
  b.addRecurring({
    type: 'bill',
    name: 'Plano movel',
    amount: 9000,
    startDate: b.windowStart,
    dayOfMonth: 20,
    accountId: brlChecking.id,
    categoryId: b.categoryId('Utilities'),
    payee: 'Cellwave',
  });
  b.addRecurring({
    type: 'subscription',
    name: 'Streaming video',
    amount: 2990,
    startDate: b.windowStart,
    dayOfMonth: 3,
    accountId: brlChecking.id,
    categoryId: b.categoryId('Subscriptions'),
    payee: 'Streamly',
  });
  b.addRecurring({
    type: 'bill',
    name: 'Academia',
    amount: 12900,
    startDate: b.windowStart,
    dayOfMonth: 2,
    accountId: brlChecking.id,
    categoryId: b.categoryId('Fitness'),
    payee: 'Iron Yard Gym',
  });
  const brlSavingsRule = b.addRecurring({
    type: 'transfer',
    name: 'Reserva mensal',
    amount: 50000,
    startDate: b.windowStart,
    dayOfMonth: 15,
    accountId: brlChecking.id,
    toAccountId: brlSavings.id,
    toAmount: 50000,
    toCurrency: 'BRL',
    payee: 'Reserva mensal',
  });
  const brlCardRule = b.addRecurring({
    type: 'transfer',
    name: 'Pagamento cartao',
    amount: 80000,
    startDate: b.windowStart,
    dayOfMonth: 12,
    accountId: brlChecking.id,
    toAccountId: brlCard.id,
    toAmount: 80000,
    toCurrency: 'BRL',
    payee: 'Pagamento cartao',
  });

  const holdings = [
    {
      symbol: 'MESA',
      name: 'Mesa Index Fund',
      assetClass: 'etf',
      quantity: '18',
      avgCost: 6400,
      price: 7150,
      buy: '1',
    },
    {
      symbol: 'KITE',
      name: 'Kite Systems',
      assetClass: 'stock',
      quantity: '12',
      avgCost: 11800,
      price: 13200,
      buy: '0.5',
    },
  ].map((config) => ({
    ...b.holdingWithPrice({
      accountId: brokerage.id,
      symbol: config.symbol,
      name: config.name,
      assetClass: config.assetClass,
      quantity: config.quantity,
      avgCost: config.avgCost,
      price: config.price,
      since: addDays(b.today, -340),
    }),
    buy: config.buy,
  }));

  const savingsTransfers = [];
  b.monthIndexes.forEach((index) => {
    b.monthlyTransaction({
      index,
      day: 12,
      kind: 'income',
      accountId: business.id,
      categoryId: b.categoryId('Freelance'),
      amount: b.random.int(90000, 280000),
      payee: 'Client invoice',
      tags: ['invoice'],
    });
    b.monthlyTransaction({
      index,
      day: 5,
      kind: 'income',
      accountId: business.id,
      categoryId: b.categoryId('Freelance'),
      amount: retainer.amount,
      payee: 'Northline Studio',
      recurringId: retainer.id,
    });
    b.monthlyTransfer({
      index,
      day: 5,
      accountId: business.id,
      toAccountId: brlChecking.id,
      amount: 200000,
      toAmount: 1080000,
      payee: 'Transfer to Brazil',
      recurringId: exchangeRule.id,
    });
    if (index % 3 === 0) {
      b.monthlyTransaction({
        index,
        day: 15,
        kind: 'expense',
        accountId: business.id,
        categoryId: b.categoryId('Taxes'),
        amount: 120000,
        payee: 'Federal Tax Office',
      });
    }
    b.monthlyTransaction({
      index,
      day: 10,
      kind: 'expense',
      accountId: brlChecking.id,
      categoryId: b.categoryId('Rent'),
      amount: 220000,
      payee: 'Jardim Alameda',
    });
    b.monthlyTransaction({
      index,
      day: 8,
      kind: 'expense',
      accountId: brlChecking.id,
      categoryId: b.categoryId('Internet'),
      amount: 12000,
      payee: 'Fiberline',
    });
    b.monthlyTransaction({
      index,
      day: 20,
      kind: 'expense',
      accountId: brlChecking.id,
      categoryId: b.categoryId('Utilities'),
      amount: 9000,
      payee: 'Cellwave',
    });
    b.monthlyTransaction({
      index,
      day: 3,
      kind: 'expense',
      accountId: brlChecking.id,
      categoryId: b.categoryId('Subscriptions'),
      amount: 2990,
      payee: 'Streamly',
    });
    b.monthlyTransaction({
      index,
      day: 2,
      kind: 'expense',
      accountId: brlChecking.id,
      categoryId: b.categoryId('Fitness'),
      amount: 12900,
      payee: 'Iron Yard Gym',
    });
    b.monthlyTransaction({
      index,
      day: 6,
      kind: 'expense',
      accountId: brlCard.id,
      categoryId: b.categoryId('Dining'),
      amount: b.random.int(6000, 24000),
      payee: 'Sushi Corner',
    });
    b.monthlyTransaction({
      index,
      day: 18,
      kind: 'expense',
      accountId: brlCard.id,
      categoryId: b.categoryId('Shopping'),
      amount: b.random.int(8000, 32000),
      payee: 'Urban Goods',
    });

    b.monthlyTransfer({
      index,
      day: 12,
      accountId: brlChecking.id,
      toAccountId: brlCard.id,
      amount: b.random.int(40000, 90000),
      payee: 'Pagamento cartao',
      recurringId: brlCardRule.id,
    });

    const savingsDate = b.dateAt(index, 15);
    if (b.inWindow(savingsDate)) {
      savingsTransfers.push(
        b.addTransfer({
          date: savingsDate,
          accountId: brlChecking.id,
          toAccountId: brlSavings.id,
          amount: 50000,
          payee: 'Reserva mensal',
          recurringId: brlSavingsRule.id,
        }),
      );
    }

    if (index % 3 === 0) {
      const extraDate = b.dateAt(index, 22);
      if (b.inWindow(extraDate)) {
        b.addTransfer({
          date: extraDate,
          accountId: business.id,
          toAccountId: brlChecking.id,
          amount: 80000,
          toAmount: 432000,
          payee: 'Transfer to Brazil',
        });
      }
    }
  });

  for (const transfer of savingsTransfers) {
    b.addContribution({
      goalId: emergency.id,
      date: transfer.date,
      amount: transfer.toAmount,
      note: 'Reserva automatica',
      transactionId: transfer.id,
    });
  }
  b.monthIndexes.forEach((index) => {
    const date = b.dateAt(index, 8);
    if (!b.inWindow(date)) {
      return;
    }
    if (index % 2 === 0) {
      b.addContribution({
        goalId: notebook.id,
        date,
        amount: 10000,
        note: 'Notebook fund',
      });
    }
    if (index % 3 === 0) {
      b.addContribution({
        goalId: homeOffice.id,
        date,
        amount: 15000,
        note: 'Home office fund',
      });
    }
  });

  b.monthIndexes.forEach((index) => {
    const date = b.dateAt(index, 17);
    if (!b.inWindow(date)) {
      return;
    }
    const config = holdings[index % holdings.length];
    b.addActivity({
      holdingId: config.id,
      date,
      quantity: config.buy,
      price: config.avgCost + b.random.int(0, 400),
      fee: index % 2 === 0 ? 0 : 99,
    });
  });

  b.addExpenseSeries({
    accountId: brlChecking.id,
    categoryId: b.categoryId('Groceries'),
    payees: ['Feira do Bairro', 'Mercado Central', 'Horta Verde'],
    min: 8000,
    max: 22000,
    step: 7,
    tags: ['weekly'],
  });
  b.addExpenseSeries({
    accountId: brlChecking.id,
    categoryId: b.categoryId('Dining'),
    payees: ['Sushi Corner', 'Pasta House'],
    min: 3000,
    max: 12000,
    step: 5,
    startOffset: 2,
  });

  b.addBudget({
    scopeType: 'category',
    scopeId: b.categoryId('Groceries'),
    amount: 50000,
    currency: 'USD',
  });
  b.addBudget({
    scopeType: 'group',
    scopeId: 'Housing',
    amount: 180000,
    currency: 'USD',
  });
  b.addBudget({ scopeType: 'total', amount: 300000, currency: 'USD' });

  return b.finish('USD');
}

function buildDebtPayoffInvestor(b) {
  const checking = b.addAccount({
    name: 'Conta Corrente',
    type: 'checking',
    currency: 'BRL',
    initialBalance: 350000,
    color: '#c9951b',
    note: 'Salario e pagamentos.',
  });
  const savings = b.addAccount({
    name: 'Reserva',
    type: 'savings',
    currency: 'BRL',
    initialBalance: 900000,
    color: '#1f9d6a',
  });
  const cardA = b.addAccount({
    name: 'Cartao Aurora',
    type: 'credit',
    currency: 'BRL',
    initialBalance: -420000,
    color: '#d98b06',
    creditLimit: 600000,
    statementDay: 5,
    dueDay: 25,
    apr: 32.5,
  });
  const cardB = b.addAccount({
    name: 'Cartao Horizonte',
    type: 'credit',
    currency: 'BRL',
    initialBalance: -680000,
    color: '#3b82c4',
    creditLimit: 900000,
    statementDay: 12,
    dueDay: 8,
    apr: 29.9,
  });
  const cardC = b.addAccount({
    name: 'Cartao Solar',
    type: 'credit',
    currency: 'BRL',
    initialBalance: -950000,
    color: '#d9534f',
    creditLimit: 1200000,
    statementDay: 20,
    dueDay: 15,
    apr: 27.5,
  });
  const personalLoan = b.addAccount({
    name: 'Emprestimo Pessoal',
    type: 'loan',
    currency: 'BRL',
    initialBalance: -2500000,
    color: '#b8860b',
    apr: 28,
  });
  const brokerage = b.addAccount({
    name: 'Investimentos',
    type: 'investment',
    currency: 'BRL',
    initialBalance: 5000,
    color: '#7c5cd6',
  });

  const emergency = b.addGoal({
    name: 'Reserva de emergencia',
    targetAmount: 1800000,
    currency: 'BRL',
    linkedAccountId: savings.id,
    targetDate: b.monthsAhead(6),
    color: '#1f9d6a',
    icon: 'shield-check',
    createdOffsetDays: 360,
  });
  const payoff = b.addGoal({
    name: 'Quitar cartoes',
    targetAmount: 500000,
    currency: 'BRL',
    targetDate: b.monthsAhead(10),
    color: '#d9534f',
    icon: 'credit-card',
    createdOffsetDays: 240,
  });
  const trip = b.addGoal({
    name: 'Viagem',
    targetAmount: 400000,
    currency: 'BRL',
    targetDate: b.monthsAhead(14),
    color: '#3b82c4',
    icon: 'plane',
    createdOffsetDays: 180,
  });

  const salary = b.addRecurring({
    type: 'income',
    name: 'Salario',
    amount: 920000,
    startDate: b.windowStart,
    dayOfMonth: 5,
    accountId: checking.id,
    categoryId: b.categoryId('Salary'),
    payee: 'Cedro Tecnologia',
    allocations: [
      {
        id: b.nextId(),
        label: 'Reserva',
        mode: 'percent',
        value: 8,
        goalId: emergency.id,
      },
    ],
  });
  b.addRecurring({
    type: 'bill',
    name: 'Aluguel',
    amount: 180000,
    startDate: b.windowStart,
    dayOfMonth: 1,
    accountId: checking.id,
    categoryId: b.categoryId('Rent'),
    payee: 'Edificio Central',
  });
  b.addRecurring({
    type: 'bill',
    name: 'Energia',
    amount: 22000,
    variable: true,
    startDate: b.windowStart,
    dayOfMonth: 10,
    accountId: checking.id,
    categoryId: b.categoryId('Utilities'),
    payee: 'City Power',
  });
  b.addRecurring({
    type: 'bill',
    name: 'Internet',
    amount: 12000,
    startDate: b.windowStart,
    dayOfMonth: 8,
    accountId: checking.id,
    categoryId: b.categoryId('Internet'),
    payee: 'Fiberline',
  });
  b.addRecurring({
    type: 'bill',
    name: 'Plano movel',
    amount: 8000,
    startDate: b.windowStart,
    dayOfMonth: 20,
    accountId: checking.id,
    categoryId: b.categoryId('Utilities'),
    payee: 'Cellwave',
  });
  b.addRecurring({
    type: 'subscription',
    name: 'Streaming video',
    amount: 2990,
    startDate: b.windowStart,
    dayOfMonth: 3,
    accountId: checking.id,
    categoryId: b.categoryId('Subscriptions'),
    payee: 'Streamly',
  });
  const cardRules = [
    { account: cardA, day: 26, amount: 70000 },
    { account: cardB, day: 9, amount: 55000 },
    { account: cardC, day: 16, amount: 40000 },
  ].map((config) =>
    b.addRecurring({
      type: 'transfer',
      name: `Pagamento ${config.account.name}`,
      amount: config.amount,
      startDate: b.windowStart,
      dayOfMonth: config.day,
      accountId: checking.id,
      toAccountId: config.account.id,
      toAmount: config.amount,
      toCurrency: 'BRL',
      payee: 'Pagamento cartao',
    }),
  );
  const loanRule = b.addRecurring({
    type: 'transfer',
    name: 'Parcela emprestimo',
    amount: 85000,
    startDate: b.windowStart,
    dayOfMonth: 7,
    accountId: checking.id,
    toAccountId: personalLoan.id,
    toAmount: 85000,
    toCurrency: 'BRL',
    payee: 'Parcela emprestimo',
  });
  const savingsRule = b.addRecurring({
    type: 'transfer',
    name: 'Reserva mensal',
    amount: 60000,
    startDate: b.windowStart,
    dayOfMonth: 15,
    accountId: checking.id,
    toAccountId: savings.id,
    toAmount: 60000,
    toCurrency: 'BRL',
    payee: 'Reserva mensal',
  });
  const investmentRule = b.addRecurring({
    type: 'transfer',
    name: 'Aporte investimentos',
    amount: 30000,
    startDate: b.windowStart,
    dayOfMonth: 16,
    accountId: checking.id,
    toAccountId: brokerage.id,
    toAmount: 30000,
    toCurrency: 'BRL',
    payee: 'Aporte investimentos',
  });

  const holdings = [
    {
      symbol: 'BRISA',
      name: 'Brisa Energia',
      assetClass: 'stock',
      quantity: '30',
      avgCost: 4200,
      price: 4850,
      buy: '1',
    },
    {
      symbol: 'SOLAR',
      name: 'Solaris Fund',
      assetClass: 'fund',
      quantity: '15',
      avgCost: 8800,
      price: 9600,
      buy: '0.5',
    },
    {
      symbol: 'VERDE',
      name: 'Verde Agro',
      assetClass: 'stock',
      quantity: '25',
      avgCost: 3100,
      price: 3520,
      buy: '1',
    },
    {
      symbol: 'LUMEN',
      name: 'Lumen Tech ETF',
      assetClass: 'etf',
      quantity: '40',
      avgCost: 5200,
      price: 5680,
      buy: '2',
    },
  ].map((config) => ({
    ...b.holdingWithPrice({
      accountId: brokerage.id,
      symbol: config.symbol,
      name: config.name,
      assetClass: config.assetClass,
      quantity: config.quantity,
      avgCost: config.avgCost,
      price: config.price,
      since: addDays(b.today, -330),
    }),
    buy: config.buy,
  }));

  const savingsTransfers = [];
  b.monthIndexes.forEach((index) => {
    b.monthlyTransaction({
      index,
      day: 5,
      kind: 'income',
      accountId: checking.id,
      categoryId: b.categoryId('Salary'),
      amount: salary.amount,
      payee: 'Cedro Tecnologia',
      recurringId: salary.id,
      tags: ['salary'],
    });
    b.monthlyTransaction({
      index,
      day: 1,
      kind: 'expense',
      accountId: checking.id,
      categoryId: b.categoryId('Rent'),
      amount: 180000,
      payee: 'Edificio Central',
    });
    b.monthlyTransaction({
      index,
      day: 10,
      kind: 'expense',
      accountId: checking.id,
      categoryId: b.categoryId('Utilities'),
      amount: b.random.int(16000, 32000),
      payee: 'City Power',
      status: 'pending',
    });
    b.monthlyTransaction({
      index,
      day: 8,
      kind: 'expense',
      accountId: checking.id,
      categoryId: b.categoryId('Internet'),
      amount: 12000,
      payee: 'Fiberline',
    });
    b.monthlyTransaction({
      index,
      day: 20,
      kind: 'expense',
      accountId: checking.id,
      categoryId: b.categoryId('Utilities'),
      amount: 8000,
      payee: 'Cellwave',
    });
    b.monthlyTransaction({
      index,
      day: 3,
      kind: 'expense',
      accountId: checking.id,
      categoryId: b.categoryId('Subscriptions'),
      amount: 2990,
      payee: 'Streamly',
    });
    for (const config of [
      { account: cardA, day: 4, category: 'Dining', min: 6000, max: 22000 },
      { account: cardB, day: 11, category: 'Shopping', min: 8000, max: 30000 },
      { account: cardC, day: 19, category: 'Health', min: 5000, max: 18000 },
    ]) {
      b.monthlyTransaction({
        index,
        day: config.day,
        kind: 'expense',
        accountId: config.account.id,
        categoryId: b.categoryId(config.category),
        amount: b.random.int(config.min, config.max),
        payee: 'Loja do Bairro',
      });
    }

    cardRules.forEach((rule, cardIndex) => {
      const config = [
        { account: cardA, day: 26 },
        { account: cardB, day: 9 },
        { account: cardC, day: 16 },
      ][cardIndex];
      b.monthlyTransfer({
        index,
        day: config.day,
        accountId: checking.id,
        toAccountId: config.account.id,
        amount: rule.amount + b.random.int(5000, 25000),
        payee: 'Pagamento cartao',
        recurringId: rule.id,
      });
    });
    b.monthlyTransfer({
      index,
      day: 7,
      accountId: checking.id,
      toAccountId: personalLoan.id,
      amount: 85000,
      payee: 'Parcela emprestimo',
      recurringId: loanRule.id,
    });
    b.monthlyTransfer({
      index,
      day: 16,
      accountId: checking.id,
      toAccountId: brokerage.id,
      amount: 30000,
      payee: 'Aporte investimentos',
      recurringId: investmentRule.id,
    });

    const savingsDate = b.dateAt(index, 15);
    if (b.inWindow(savingsDate)) {
      savingsTransfers.push(
        b.addTransfer({
          date: savingsDate,
          accountId: checking.id,
          toAccountId: savings.id,
          amount: 60000,
          payee: 'Reserva mensal',
          recurringId: savingsRule.id,
        }),
      );
    }

    if (index % 2 === 0) {
      b.monthlyTransaction({
        index,
        day: 24,
        kind: 'expense',
        accountId: checking.id,
        categoryId: b.categoryId('Entertainment'),
        amount: b.random.int(4000, 15000),
        payee: 'Rialto Cinema',
      });
    }
  });

  for (const transfer of savingsTransfers) {
    b.addContribution({
      goalId: emergency.id,
      date: transfer.date,
      amount: transfer.toAmount,
      note: 'Reserva automatica',
      transactionId: transfer.id,
    });
  }
  b.monthIndexes.forEach((index) => {
    const date = b.dateAt(index, 22);
    if (!b.inWindow(date)) {
      return;
    }
    if (index % 2 === 0) {
      b.addContribution({
        goalId: payoff.id,
        date,
        amount: 30000,
        note: 'Pagamento extra',
      });
    }
    if (index % 3 === 0) {
      b.addContribution({
        goalId: trip.id,
        date,
        amount: 15000,
        note: 'Fundo viagem',
      });
    }
  });

  b.monthIndexes.forEach((index) => {
    holdings.forEach((config, holdingIndex) => {
      const date = b.dateAt(index, 17 + holdingIndex);
      if (!b.inWindow(date)) {
        return;
      }
      b.addActivity({
        holdingId: config.id,
        date,
        quantity: config.buy,
        price: config.avgCost + b.random.int(0, 300),
        fee: (index + holdingIndex) % 2 === 0 ? 0 : 49,
      });
    });
  });

  b.addExpenseSeries({
    accountId: checking.id,
    categoryId: b.categoryId('Groceries'),
    payees: ['Feira do Bairro', 'Mercado Central', 'Horta Verde'],
    min: 9000,
    max: 20000,
    step: 7,
    tags: ['weekly'],
  });
  b.addExpenseSeries({
    accountId: checking.id,
    categoryId: b.categoryId('Dining'),
    payees: ['Sushi Corner', 'Pasta House'],
    min: 2500,
    max: 9500,
    step: 5,
    startOffset: 2,
  });

  b.addBudget({
    scopeType: 'category',
    scopeId: b.categoryId('Groceries'),
    amount: 80000,
    currency: 'BRL',
  });
  b.addBudget({
    scopeType: 'group',
    scopeId: 'Housing',
    amount: 220000,
    currency: 'BRL',
  });
  b.addBudget({ scopeType: 'total', amount: 700000, currency: 'BRL' });

  return b.finish('BRL');
}

function buildRealWithDollars(b) {
  const checking = b.addAccount({
    name: 'Conta Corrente',
    type: 'checking',
    currency: 'BRL',
    initialBalance: 640000,
    color: '#1f9d6a',
    note: 'Salary in reais and day-to-day bills.',
  });
  const savings = b.addAccount({
    name: 'Reserva',
    type: 'savings',
    currency: 'BRL',
    initialBalance: 2150000,
    color: '#2f9e8f',
  });
  const card = b.addAccount({
    name: 'Cartao Nacional',
    type: 'credit',
    currency: 'BRL',
    initialBalance: -380000,
    color: '#d98b06',
    creditLimit: 900000,
    statementDay: 12,
    dueDay: 7,
    apr: 26.5,
  });
  const brlBrokerage = b.addAccount({
    name: 'Investimentos Brasil',
    type: 'investment',
    currency: 'BRL',
    initialBalance: 520000,
    color: '#7c5cd6',
  });
  const usdBrokerage = b.addAccount({
    name: 'US Brokerage',
    type: 'investment',
    currency: 'USD',
    initialBalance: 18000,
    color: '#3b82c4',
    note: 'Dollar holdings funded from Brazil.',
  });
  const usdCard = b.addAccount({
    name: 'USD Travel Card',
    type: 'credit',
    currency: 'USD',
    initialBalance: -95000,
    color: '#d9534f',
    creditLimit: 500000,
    statementDay: 20,
    dueDay: 15,
    apr: 22.9,
  });

  const emergency = b.addGoal({
    name: 'Reserva de emergencia',
    targetAmount: 1800000,
    currency: 'BRL',
    linkedAccountId: savings.id,
    targetDate: b.monthsAhead(8),
    color: '#1f9d6a',
    icon: 'shield-check',
    createdOffsetDays: 360,
  });
  const travel = b.addGoal({
    name: 'Viagem internacional',
    targetAmount: 500000,
    currency: 'USD',
    targetDate: b.monthsAhead(10),
    color: '#3b82c4',
    icon: 'plane',
    createdOffsetDays: 220,
  });
  const notebook = b.addGoal({
    name: 'Notebook',
    targetAmount: 900000,
    currency: 'BRL',
    targetDate: b.monthsAhead(6),
    color: '#7c5cd6',
    icon: 'laptop',
    createdOffsetDays: 160,
  });

  const salary = b.addRecurring({
    type: 'income',
    name: 'Salario',
    amount: 880000,
    startDate: b.windowStart,
    dayOfMonth: 5,
    accountId: checking.id,
    categoryId: b.categoryId('Salary'),
    payee: 'Cedro Tecnologia',
    allocations: [
      {
        id: b.nextId(),
        label: 'Reserva',
        mode: 'percent',
        value: 8,
        goalId: emergency.id,
      },
    ],
  });
  b.addRecurring({
    type: 'bill',
    name: 'Aluguel',
    amount: 190000,
    startDate: b.windowStart,
    dayOfMonth: 1,
    accountId: checking.id,
    categoryId: b.categoryId('Rent'),
    payee: 'Edificio Central',
  });
  b.addRecurring({
    type: 'bill',
    name: 'Internet',
    amount: 12000,
    startDate: b.windowStart,
    dayOfMonth: 8,
    accountId: checking.id,
    categoryId: b.categoryId('Internet'),
    payee: 'Fiberline',
  });
  b.addRecurring({
    type: 'bill',
    name: 'Plano movel',
    amount: 9000,
    startDate: b.windowStart,
    dayOfMonth: 20,
    accountId: checking.id,
    categoryId: b.categoryId('Utilities'),
    payee: 'Cellwave',
  });
  b.addRecurring({
    type: 'subscription',
    name: 'Streaming video',
    amount: 3490,
    startDate: b.windowStart,
    dayOfMonth: 3,
    accountId: checking.id,
    categoryId: b.categoryId('Subscriptions'),
    payee: 'Streamly',
  });
  const usdSubscription = b.addRecurring({
    type: 'subscription',
    name: 'Cloud storage',
    amount: 1299,
    startDate: b.windowStart,
    dayOfMonth: 9,
    accountId: usdCard.id,
    categoryId: b.categoryId('Subscriptions'),
    payee: 'Cloudbox',
  });
  const cardRule = b.addRecurring({
    type: 'transfer',
    name: 'Pagamento cartao',
    amount: 90000,
    startDate: b.windowStart,
    dayOfMonth: 10,
    accountId: checking.id,
    toAccountId: card.id,
    toAmount: 90000,
    toCurrency: 'BRL',
    payee: 'Pagamento cartao',
  });
  const usdCardRule = b.addRecurring({
    type: 'transfer',
    name: 'Pagamento cartao USD',
    amount: 54000,
    startDate: b.windowStart,
    dayOfMonth: 18,
    accountId: checking.id,
    toAccountId: usdCard.id,
    toAmount: 10000,
    toCurrency: 'USD',
    payee: 'Pagamento cartao USD',
  });
  const savingsRule = b.addRecurring({
    type: 'transfer',
    name: 'Reserva mensal',
    amount: 60000,
    startDate: b.windowStart,
    dayOfMonth: 15,
    accountId: checking.id,
    toAccountId: savings.id,
    toAmount: 60000,
    toCurrency: 'BRL',
    payee: 'Reserva mensal',
  });

  const holdings = [
    {
      accountId: brlBrokerage.id,
      symbol: 'VALE3',
      name: 'Vale Mineracao',
      assetClass: 'stock',
      quantity: '24',
      avgCost: 6100,
      price: 6750,
      buy: '1',
    },
    {
      accountId: usdBrokerage.id,
      symbol: 'QQQX',
      name: 'Global Equity ETF',
      assetClass: 'etf',
      quantity: '9',
      avgCost: 33500,
      price: 36200,
      buy: '0.5',
    },
  ].map((config) => ({
    ...b.holdingWithPrice({
      accountId: config.accountId,
      symbol: config.symbol,
      name: config.name,
      assetClass: config.assetClass,
      quantity: config.quantity,
      avgCost: config.avgCost,
      price: config.price,
      since: addDays(b.today, -350),
    }),
    buy: config.buy,
  }));

  const savingsTransfers = [];
  b.monthIndexes.forEach((index) => {
    b.monthlyTransaction({
      index,
      day: 5,
      kind: 'income',
      accountId: checking.id,
      categoryId: b.categoryId('Salary'),
      amount: salary.amount,
      payee: 'Cedro Tecnologia',
      recurringId: salary.id,
      tags: ['salary'],
    });
    b.monthlyTransaction({
      index,
      day: 1,
      kind: 'expense',
      accountId: checking.id,
      categoryId: b.categoryId('Rent'),
      amount: 190000,
      payee: 'Edificio Central',
    });
    b.monthlyTransaction({
      index,
      day: 8,
      kind: 'expense',
      accountId: checking.id,
      categoryId: b.categoryId('Internet'),
      amount: 12000,
      payee: 'Fiberline',
    });
    b.monthlyTransaction({
      index,
      day: 20,
      kind: 'expense',
      accountId: checking.id,
      categoryId: b.categoryId('Utilities'),
      amount: 9000,
      payee: 'Cellwave',
    });
    b.monthlyTransaction({
      index,
      day: 3,
      kind: 'expense',
      accountId: checking.id,
      categoryId: b.categoryId('Subscriptions'),
      amount: 3490,
      payee: 'Streamly',
    });
    b.monthlyTransaction({
      index,
      day: 9,
      kind: 'expense',
      accountId: usdCard.id,
      categoryId: b.categoryId('Subscriptions'),
      amount: 1299,
      payee: 'Cloudbox',
      recurringId: usdSubscription.id,
    });
    b.monthlyTransaction({
      index,
      day: 6,
      kind: 'expense',
      accountId: card.id,
      categoryId: b.categoryId('Dining'),
      amount: b.random.int(6000, 24000),
      payee: 'Sushi Corner',
    });
    b.monthlyTransaction({
      index,
      day: 17,
      kind: 'expense',
      accountId: card.id,
      categoryId: b.categoryId('Shopping'),
      amount: b.random.int(8000, 32000),
      payee: 'Urban Goods',
    });
    b.monthlyTransfer({
      index,
      day: 10,
      accountId: checking.id,
      toAccountId: card.id,
      amount: 90000,
      payee: 'Pagamento cartao',
      recurringId: cardRule.id,
    });
    b.monthlyTransfer({
      index,
      day: 18,
      accountId: checking.id,
      toAccountId: usdCard.id,
      amount: 54000,
      toAmount: 10000,
      payee: 'Pagamento cartao USD',
      recurringId: usdCardRule.id,
    });
    b.monthlyTransfer({
      index,
      day: 22,
      accountId: checking.id,
      toAccountId: usdBrokerage.id,
      amount: 108000,
      toAmount: 20000,
      payee: 'Aporte em dolares',
    });

    const savingsDate = b.dateAt(index, 15);
    if (b.inWindow(savingsDate)) {
      savingsTransfers.push(
        b.addTransfer({
          date: savingsDate,
          accountId: checking.id,
          toAccountId: savings.id,
          amount: 60000,
          payee: 'Reserva mensal',
          recurringId: savingsRule.id,
        }),
      );
    }
  });

  for (const transfer of savingsTransfers) {
    b.addContribution({
      goalId: emergency.id,
      date: transfer.date,
      amount: transfer.toAmount,
      note: 'Reserva automatica',
      transactionId: transfer.id,
    });
  }
  b.monthIndexes.forEach((index) => {
    const date = b.dateAt(index, 8);
    if (!b.inWindow(date)) {
      return;
    }
    if (index % 2 === 0) {
      b.addContribution({
        goalId: travel.id,
        date,
        amount: 2000,
        note: 'Fundo viagem',
      });
    }
    if (index % 3 === 0) {
      b.addContribution({
        goalId: notebook.id,
        date,
        amount: 30000,
        note: 'Notebook',
      });
    }
  });
  b.monthIndexes.forEach((index) => {
    const date = b.dateAt(index, 19);
    if (!b.inWindow(date)) {
      return;
    }
    const config = holdings[index % holdings.length];
    b.addActivity({
      holdingId: config.id,
      date,
      quantity: config.buy,
      price: config.avgCost + b.random.int(0, 400),
      fee: index % 2 === 0 ? 0 : 49,
    });
  });

  b.addExpenseSeries({
    accountId: checking.id,
    categoryId: b.categoryId('Groceries'),
    payees: ['Feira do Bairro', 'Mercado Central', 'Horta Verde'],
    min: 9000,
    max: 20000,
    step: 7,
    tags: ['weekly'],
  });
  b.addExpenseSeries({
    accountId: card.id,
    categoryId: b.categoryId('Dining'),
    payees: ['Sushi Corner', 'Pasta House'],
    min: 3000,
    max: 12000,
    step: 5,
    startOffset: 2,
  });

  b.addBudget({
    scopeType: 'category',
    scopeId: b.categoryId('Groceries'),
    amount: 80000,
    currency: 'BRL',
  });
  b.addBudget({
    scopeType: 'group',
    scopeId: 'Housing',
    amount: 230000,
    currency: 'BRL',
  });
  b.addBudget({ scopeType: 'total', amount: 720000, currency: 'BRL' });

  return b.finish('BRL');
}

const BUILDERS = Object.freeze({
  'young-professional': buildYoungProfessional,
  family: buildFamily,
  freelancer: buildFreelancer,
  'debt-payoff-investor': buildDebtPayoffInvestor,
  'real-with-dollars': buildRealWithDollars,
});

function assertToday(value) {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) {
    throw new TypeError(
      `today must be a calendar date (YYYY-MM-DD), received ${String(value)}.`,
    );
  }
  toDayNumber(value);
}

/**
 * Builds one sample dataset relative to `today`. Every id, timestamp and
 * amount comes from a mulberry32 stream seeded by a constant per dataset, so
 * the same arguments always produce deeply equal output and a different
 * `today` only moves dates.
 */
export function generateSampleDataset(id, { today = DEFAULT_TODAY } = {}) {
  if (!Object.hasOwn(DATASET_INFO, id)) {
    throw notFound(`Unknown sample dataset: ${String(id)}.`);
  }
  assertToday(today);
  const info = DATASET_INFO[id];
  const builder = createBuilder(today, info.seed);
  const dataset = BUILDERS[id](builder);
  // Illustrative manual observations move with the sample calendar.
  const currencies = new Set(
    dataset.accounts.map((account) => account.currency),
  );
  for (const currency of ['BRL', 'JPY']) {
    if (!currencies.has(currency) && dataset.settings.currency !== currency)
      continue;
    const values =
      currency === 'BRL'
        ? ['5.100000', '5.300000']
        : ['145.000000', '148.000000'];
    for (const [index, offset] of [-365, -30].entries()) {
      const date = addDays(today, offset);
      const timestamp = `${date}T12:00:00.000Z`;
      dataset.fxObservations.push({
        id: builder.nextId(),
        currency,
        date,
        rate: values[index],
        source: 'manual',
        createdAt: timestamp,
        updatedAt: timestamp,
      });
    }
  }
  const example = dataset.transactions.find(
    (transaction) =>
      transaction.kind !== 'transfer' && transaction.currency === 'BRL',
  );
  if (example) example.fxOverride = { from: 'BRL', to: 'USD', rate: '0.19' };
  return dataset;
}

/** Lists the sample datasets with their base and account currencies. */
export function sampleCatalog() {
  return SAMPLE_IDS.map((id) => {
    const info = DATASET_INFO[id];
    const store = generateSampleDataset(id);
    const currencies = [
      ...new Set(store.accounts.map((account) => account.currency)),
    ].sort();
    return {
      id,
      name: info.name,
      description: info.description,
      currency: store.settings.currency,
      currencies,
      mix: currencies.length === 1 ? currencies[0].toLowerCase() : 'mixed',
    };
  });
}
