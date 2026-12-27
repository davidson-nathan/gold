import {
  addDays,
  addMonths,
  monthOf,
  monthRange,
  toDayNumber,
  today as localToday,
} from '../domain/dates.js';
import { convertMinor, mulRound } from '../domain/money.js';
import {
  DEMO_FX_RATES,
  DEMO_PROFILE_IDS,
  DEMO_PROFILES,
} from './demo-profiles.js';
import { isValidDate } from '../validation.js';
import { defaultCategories } from './default-categories.js';

const MS_PER_DAY = 86_400_000;
const ACCOUNT_START_OFFSET_DAYS = 420;
const WINDOW_DAYS = 365;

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

const HOLDING_SEEDS = [
  {
    symbol: 'VTI',
    name: 'Broad Market ETF',
    assetClass: 'etf',
    quantity: '42.5',
    buyQuantity: '1.5',
    avgCost: 24800,
    price: 27950,
    sinceOffsetDays: -400,
  },
  {
    symbol: 'VXUS',
    name: 'Global ex-US ETF',
    assetClass: 'etf',
    quantity: '120',
    buyQuantity: '6',
    avgCost: 6100,
    price: 6850,
    sinceOffsetDays: -380,
  },
  {
    symbol: 'AAPL',
    name: 'Arcadia Computing',
    assetClass: 'stock',
    quantity: '18',
    buyQuantity: '0.5',
    avgCost: 18200,
    price: 21450,
    sinceOffsetDays: -320,
  },
  {
    symbol: 'MSFT',
    name: 'Northstar Systems',
    assetClass: 'stock',
    quantity: '9.5',
    buyQuantity: '0.25',
    avgCost: 37200,
    price: 42800,
    sinceOffsetDays: -300,
  },
];

/**
 * Builds the deterministic demo dataset relative to `today`. Every id and
 * timestamp comes from a mulberry32 stream seeded by `seed`, so the same
 * arguments always produce deeply equal output.
 */
export function createDemoData({
  today: todayValue = localToday(),
  seed = 1,
  profile: profileId = 'usd',
} = {}) {
  if (!DEMO_PROFILE_IDS.includes(profileId)) {
    throw new TypeError(`Unknown demo profile: ${String(profileId)}.`);
  }
  const profile = DEMO_PROFILES[profileId];
  const scale = (amount, currency) =>
    convertMinor(amount, 'USD', currency, DEMO_FX_RATES);

  if (!isValidDate(todayValue)) {
    throw new TypeError(
      `today must be a valid date (YYYY-MM-DD), received ${String(todayValue)}.`,
    );
  }
  if (!Number.isSafeInteger(seed)) {
    throw new TypeError('seed must be an integer.');
  }

  const random = createRandom(seed >>> 0);
  const nextId = createIdFactory(random);
  const timestampOn = createTimestampFactory(random);

  const windowStart = addDays(todayValue, -WINDOW_DAYS);
  const inWindow = (date) => date >= windowStart && date <= todayValue;
  const months = monthSequence(monthOf(windowStart), monthOf(todayValue));

  const categories = defaultCategories();
  const categoryByName = new Map(
    categories.map((category) => [category.name, category]),
  );
  function categoryId(name) {
    const category = categoryByName.get(name);
    if (!category) {
      throw new Error(`Unknown demo category: ${name}.`);
    }
    return category.id;
  }

  const accountStart = addDays(todayValue, -ACCOUNT_START_OFFSET_DAYS);
  const accounts = [];
  function addAccount(config) {
    const createdAt = timestampOn(accountStart);
    const account = {
      id: nextId(),
      name: config.name,
      type: config.type,
      currency: profile.accountCurrency[config.role],
      initialBalance: scale(
        config.initialBalance,
        profile.accountCurrency[config.role],
      ),
      color: config.color,
      note: config.note ?? null,
      archived: false,
      createdAt,
      updatedAt: createdAt,
    };
    if (config.type === 'credit') {
      account.creditLimit = scale(
        config.creditLimit,
        profile.accountCurrency[config.role],
      );
      account.statementDay = config.statementDay;
      account.dueDay = config.dueDay;
      account.minPaymentRate = config.minPaymentRate ?? 0.02;
      account.minPaymentFloor = scale(
        config.minPaymentFloor ?? 2500,
        profile.accountCurrency[config.role],
      );
      account.apr = config.apr ?? null;
    } else if (config.apr !== undefined) {
      account.apr = config.apr;
    }
    accounts.push(account);
    return account;
  }

  const checking = addAccount({
    name: 'Everyday Checking',
    role: 'checking',
    type: 'checking',
    initialBalance: 284500,
    color: '#c9951b',
    note: 'Primary account for income and bills.',
  });
  const savings = addAccount({
    name: 'High-Yield Savings',
    role: 'savings',
    type: 'savings',
    initialBalance: 1925000,
    color: '#1f9d6a',
    note: 'Emergency fund and short-term savings.',
  });
  const wallet = addAccount({
    name: 'Wallet Cash',
    role: 'cash',
    type: 'cash',
    initialBalance: 18000,
    color: '#667085',
  });
  const rewardsCard = addAccount({
    name: 'Gold Rewards Card',
    role: 'rewardsCard',
    type: 'credit',
    initialBalance: -128400,
    color: '#d98b06',
    creditLimit: 900000,
    statementDay: 5,
    dueDay: 25,
    minPaymentRate: 0.02,
    minPaymentFloor: 2500,
    apr: 21.99,
  });
  const travelCard = addAccount({
    name: 'Travel Rewards Card',
    role: 'travelCard',
    type: 'credit',
    initialBalance: -64200,
    color: '#3b82c4',
    creditLimit: 650000,
    statementDay: 18,
    dueDay: 12,
    minPaymentRate: 0.02,
    minPaymentFloor: 2500,
    apr: 19.99,
  });
  const brokerage = addAccount({
    name: 'Brokerage',
    role: 'brokerage',
    type: 'investment',
    initialBalance: 35000,
    color: '#7c5cd6',
    note: 'Cash held for purchases and dividends.',
  });
  addAccount({
    name: 'Auto Loan',
    role: 'loan',
    type: 'loan',
    initialBalance: -1480000,
    color: '#d9534f',
    apr: 6.4,
  });

  const accountById = new Map(accounts.map((account) => [account.id, account]));

  const goals = [];
  function addGoal(config) {
    const createdAt = timestampOn(
      addDays(todayValue, -config.createdOffsetDays),
    );
    const linkedAccount = config.linkedAccountId
      ? accountById.get(config.linkedAccountId)
      : null;
    const goal = {
      id: nextId(),
      name: config.name,
      targetAmount: scale(
        config.targetAmount,
        linkedAccount?.currency ?? profile.baseCurrency,
      ),
      currency: linkedAccount?.currency ?? profile.baseCurrency,
      targetDate: config.targetDate ?? null,
      linkedAccountId: config.linkedAccountId ?? null,
      color: config.color,
      icon: config.icon,
      archived: false,
      createdAt,
      updatedAt: createdAt,
    };
    goals.push(goal);
    return goal;
  }

  const emergencyGoal = addGoal({
    name: 'Emergency fund',
    targetAmount: 1200000,
    targetDate: addMonths(todayValue, 12),
    linkedAccountId: savings.id,
    color: '#1f9d6a',
    icon: 'shield-check',
    createdOffsetDays: 400,
  });
  const tripGoal = addGoal({
    name: 'Summer trip',
    targetAmount: 450000,
    targetDate: addMonths(todayValue, 5),
    color: '#3b82c4',
    icon: 'plane',
    createdOffsetDays: 280,
  });
  const laptopGoal = addGoal({
    name: 'New laptop',
    targetAmount: 220000,
    targetDate: addMonths(todayValue, 3),
    color: '#7c5cd6',
    icon: 'laptop',
    createdOffsetDays: 180,
  });

  const recurring = [];
  function addRecurring(config) {
    const account = accountById.get(config.accountId);
    if (!account) {
      throw new Error('Unknown demo account for a recurring rule.');
    }
    const targetAccount = config.toAccountId
      ? accountById.get(config.toAccountId)
      : null;
    const createdAt = timestampOn(config.startDate);
    const days = config.secondDayOfMonth
      ? [config.dayOfMonth, config.secondDayOfMonth]
      : [config.dayOfMonth];
    let nextDue;
    let lastPostedDate;
    let postedCount;

    if (config.frequency === 'yearly') {
      let cursor = config.startDate;
      let count = 0;
      lastPostedDate = null;
      while (cursor <= todayValue) {
        count += 1;
        lastPostedDate = cursor;
        cursor = addMonths(cursor, 12);
      }
      nextDue = cursor;
      postedCount = count;
    } else {
      nextDue = nextOccurrence(days, todayValue);
      lastPostedDate = previousOccurrence(days, todayValue);
      postedCount = countOccurrences(days, config.startDate, lastPostedDate);
    }

    const amount = scale(config.amount, account.currency);
    const rule = {
      id: nextId(),
      type: config.type,
      name: config.name,
      amount,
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
      toAmount: targetAccount
        ? convertMinor(
            amount,
            account.currency,
            targetAccount.currency,
            DEMO_FX_RATES,
          )
        : null,
      toCurrency: targetAccount?.currency ?? null,
      categoryId: config.categoryId ?? null,
      payee: config.payee,
      note: config.note ?? null,
      url: config.url ?? null,
      allocations: config.allocations ?? [],
      amountHistory: (
        config.amountHistory ?? [
          { date: config.startDate, amount: config.amount },
        ]
      ).map((entry) => ({
        ...entry,
        amount: scale(entry.amount, account.currency),
      })),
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

  const salaryRule = addRecurring({
    type: 'income',
    name: 'Semi-monthly salary',
    amount: 425000,
    frequency: 'semimonthly',
    startDate: windowStart,
    dayOfMonth: 15,
    secondDayOfMonth: 31,
    accountId: checking.id,
    categoryId: categoryId('Salary'),
    payee: 'Northwind Studio',
    note: 'Paid on the 15th and the last day of the month.',
    notifyDaysBefore: 1,
    allocations: [
      {
        id: nextId(),
        label: 'Emergency fund',
        mode: 'percent',
        value: 10,
        goalId: emergencyGoal.id,
      },
      {
        id: nextId(),
        label: 'Summer trip',
        mode: 'fixed',
        value: 25000,
        goalId: tripGoal.id,
      },
    ],
  });

  const rentRule = addRecurring({
    type: 'bill',
    name: 'Rent',
    amount: 165000,
    startDate: windowStart,
    dayOfMonth: 1,
    accountId: checking.id,
    categoryId: categoryId('Rent'),
    payee: 'Maple Court Apartments',
    notifyDaysBefore: 5,
  });
  addRecurring({
    type: 'bill',
    name: 'Electricity',
    amount: 9800,
    variable: true,
    startDate: windowStart,
    dayOfMonth: 12,
    accountId: checking.id,
    categoryId: categoryId('Utilities'),
    payee: 'City Power',
    notifyDaysBefore: 3,
  });
  addRecurring({
    type: 'bill',
    name: 'Internet',
    amount: 6500,
    startDate: windowStart,
    dayOfMonth: 8,
    accountId: checking.id,
    categoryId: categoryId('Internet'),
    payee: 'Fiberline',
    url: null,
  });
  addRecurring({
    type: 'bill',
    name: 'Mobile plan',
    amount: 4500,
    startDate: windowStart,
    dayOfMonth: 20,
    accountId: checking.id,
    categoryId: categoryId('Utilities'),
    payee: 'Cellwave',
  });
  addRecurring({
    type: 'subscription',
    name: 'Streaming video',
    amount: 1599,
    startDate: windowStart,
    dayOfMonth: 3,
    accountId: checking.id,
    categoryId: categoryId('Subscriptions'),
    payee: 'Streamflix',
  });
  addRecurring({
    type: 'subscription',
    name: 'Music streaming',
    amount: 1099,
    startDate: windowStart,
    dayOfMonth: 7,
    accountId: checking.id,
    categoryId: categoryId('Subscriptions'),
    payee: 'TuneBox',
  });
  addRecurring({
    type: 'subscription',
    name: 'Note taking app',
    amount: 899,
    startDate: windowStart,
    dayOfMonth: 11,
    accountId: checking.id,
    categoryId: categoryId('Subscriptions'),
    payee: 'Cloudnote',
  });
  addRecurring({
    type: 'subscription',
    name: 'Workout app',
    amount: 2499,
    startDate: windowStart,
    dayOfMonth: 16,
    accountId: checking.id,
    categoryId: categoryId('Subscriptions'),
    payee: 'FitTrack',
  });
  addRecurring({
    type: 'subscription',
    name: 'News membership',
    amount: 600,
    startDate: windowStart,
    dayOfMonth: 22,
    accountId: checking.id,
    categoryId: categoryId('Subscriptions'),
    payee: 'Newsstand',
    amountHistory: [
      { date: addDays(todayValue, -300), amount: 500 },
      { date: addDays(todayValue, -40), amount: 600 },
    ],
  });
  addRecurring({
    type: 'subscription',
    name: 'Design suite',
    amount: 9900,
    frequency: 'yearly',
    startDate: addDays(todayValue, -150),
    dayOfMonth: 14,
    accountId: checking.id,
    categoryId: categoryId('Subscriptions'),
    payee: 'Design Suite',
    notifyDaysBefore: 7,
  });
  addRecurring({
    type: 'bill',
    name: 'Gym membership',
    amount: 3900,
    startDate: windowStart,
    dayOfMonth: 2,
    accountId: checking.id,
    categoryId: categoryId('Fitness'),
    payee: 'Iron Yard Gym',
  });
  addRecurring({
    type: 'bill',
    name: 'Renters insurance',
    amount: 12800,
    startDate: windowStart,
    dayOfMonth: 5,
    accountId: checking.id,
    categoryId: categoryId('Insurance'),
    payee: 'Safe Harbor Insurance',
    notifyDaysBefore: 7,
  });
  const savingsRule = addRecurring({
    type: 'transfer',
    name: 'Savings transfer',
    amount: 40000,
    frequency: 'semimonthly',
    startDate: windowStart,
    dayOfMonth: 15,
    secondDayOfMonth: 31,
    accountId: checking.id,
    toAccountId: savings.id,
    payee: 'Savings transfer',
  });
  addRecurring({
    type: 'transfer',
    name: 'Brokerage transfer',
    amount: 50000,
    startDate: windowStart,
    dayOfMonth: 16,
    accountId: checking.id,
    toAccountId: brokerage.id,
    payee: 'Brokerage transfer',
  });

  const transactions = [];
  function addTransaction(config) {
    const account = accountById.get(config.accountId);
    if (!account) {
      throw new Error('Unknown demo account for a transaction.');
    }
    const targetAccount = config.toAccountId
      ? accountById.get(config.toAccountId)
      : null;
    const createdAt = timestampOn(config.date);
    const amount = config.amountCurrency
      ? convertMinor(
          config.amount,
          config.amountCurrency,
          account.currency,
          DEMO_FX_RATES,
        )
      : scale(config.amount, account.currency);
    const transaction = {
      id: nextId(),
      date: config.date,
      kind: config.kind,
      amount,
      currency: account.currency,
      accountId: config.accountId,
      toAccountId: config.toAccountId ?? null,
      toAmount: targetAccount
        ? convertMinor(
            amount,
            account.currency,
            targetAccount.currency,
            DEMO_FX_RATES,
          )
        : null,
      toCurrency: targetAccount?.currency ?? null,
      categoryId: config.categoryId ?? null,
      payee: config.payee,
      note: config.note ?? null,
      status: config.status ?? 'cleared',
      recurringId: config.recurringId ?? null,
      tags: config.tags ?? [],
      createdAt,
      updatedAt: createdAt,
    };
    transactions.push(transaction);
    return transaction;
  }

  function addTransfer(config) {
    const target = accountById.get(config.toAccountId);
    if (!target) {
      throw new Error('Unknown demo transfer destination.');
    }
    return addTransaction({
      date: config.date,
      kind: 'transfer',
      accountId: config.accountId,
      amount: config.amount,
      amountCurrency: config.amountCurrency,
      toAccountId: config.toAccountId,
      payee: config.payee,
      note: config.note ?? null,
      recurringId: config.recurringId ?? null,
    });
  }

  function monthlyTransaction(config) {
    const date = dayInMonth(config.month, config.day);
    if (!inWindow(date)) {
      return null;
    }
    return addTransaction({
      date,
      kind: config.kind,
      accountId: config.accountId,
      categoryId: config.categoryId,
      amount: config.amount,
      payee: config.payee,
      status: config.status ?? 'cleared',
      recurringId: config.recurringId ?? null,
      note: config.note ?? null,
    });
  }

  const savingsTransfers = [];
  const designMonth = monthOf(addDays(todayValue, -150));

  for (const [index, month] of months.entries()) {
    for (const day of [15, 31]) {
      const date = dayInMonth(month, day);
      if (!inWindow(date)) {
        continue;
      }
      addTransaction({
        date,
        kind: 'income',
        accountId: checking.id,
        categoryId: categoryId('Salary'),
        amount: 425000,
        payee: 'Northwind Studio',
        note: 'Semi-monthly salary',
        recurringId: salaryRule.id,
        tags: ['salary'],
      });
    }

    monthlyTransaction({
      month,
      day: 1,
      kind: 'expense',
      accountId: checking.id,
      categoryId: categoryId('Rent'),
      amount: 165000,
      payee: 'Maple Court Apartments',
      recurringId: rentRule.id,
    });

    monthlyTransaction({
      month,
      day: 12,
      kind: 'expense',
      accountId: checking.id,
      categoryId: categoryId('Utilities'),
      amount: random.int(7200, 14800),
      payee: 'City Power',
      status: 'pending',
    });
    monthlyTransaction({
      month,
      day: 8,
      kind: 'expense',
      accountId: checking.id,
      categoryId: categoryId('Internet'),
      amount: 6500,
      payee: 'Fiberline',
    });
    monthlyTransaction({
      month,
      day: 20,
      kind: 'expense',
      accountId: checking.id,
      categoryId: categoryId('Utilities'),
      amount: 4500,
      payee: 'Cellwave',
    });

    monthlyTransaction({
      month,
      day: 2,
      kind: 'expense',
      accountId: checking.id,
      categoryId: categoryId('Fitness'),
      amount: 3900,
      payee: 'Iron Yard Gym',
    });
    monthlyTransaction({
      month,
      day: 5,
      kind: 'expense',
      accountId: checking.id,
      categoryId: categoryId('Insurance'),
      amount: 12800,
      payee: 'Safe Harbor Insurance',
    });
    monthlyTransaction({
      month,
      day: 9,
      kind: 'expense',
      accountId: checking.id,
      categoryId: categoryId('Shopping'),
      amount: random.int(4500, 22000),
      payee: random.pick(profile.payees.shopping),
    });
    monthlyTransaction({
      month,
      day: 17,
      kind: 'expense',
      accountId: checking.id,
      categoryId: categoryId('Health'),
      amount: 4500,
      payee: 'Wellness Clinic',
    });
    monthlyTransaction({
      month,
      day: 19,
      kind: 'income',
      accountId: brokerage.id,
      categoryId: categoryId('Investment income'),
      amount: random.int(900, 4200),
      payee: 'Brokerage distribution',
    });
    monthlyTransaction({
      month,
      day: 28,
      kind: 'expense',
      accountId: checking.id,
      categoryId: categoryId('Bank fees'),
      amount: 1200,
      payee: 'Gold Bank',
    });

    for (const [day, amount, payee] of [
      [3, 1599, 'Streamflix'],
      [7, 1099, 'TuneBox'],
      [11, 899, 'Cloudnote'],
      [16, 2499, 'FitTrack'],
      [22, 600, 'Newsstand'],
    ]) {
      monthlyTransaction({
        month,
        day,
        kind: 'expense',
        accountId: checking.id,
        categoryId: categoryId('Subscriptions'),
        amount,
        payee,
      });
    }

    if (month === designMonth) {
      monthlyTransaction({
        month,
        day: 14,
        kind: 'expense',
        accountId: checking.id,
        categoryId: categoryId('Subscriptions'),
        amount: 9900,
        payee: 'Design Suite',
      });
    }

    for (const day of [6, 21]) {
      monthlyTransaction({
        month,
        day,
        kind: 'expense',
        accountId: checking.id,
        categoryId: categoryId('Fuel'),
        amount: random.int(3800, 7200),
        payee: random.pick(profile.payees.fuel),
      });
    }

    monthlyTransaction({
      month,
      day: 6,
      kind: 'expense',
      accountId: rewardsCard.id,
      categoryId: categoryId('Card interest'),
      amount: 1250,
      payee: 'Gold Bank',
    });
    monthlyTransaction({
      month,
      day: 19,
      kind: 'expense',
      accountId: travelCard.id,
      categoryId: categoryId('Card interest'),
      amount: 890,
      payee: 'Gold Bank',
    });

    const rewardsPayment = dayInMonth(month, 10);
    if (inWindow(rewardsPayment)) {
      addTransfer({
        date: rewardsPayment,
        accountId: checking.id,
        toAccountId: rewardsCard.id,
        amount: random.int(18000, 62000),
        payee: 'Card payment',
      });
    }
    const travelPayment = dayInMonth(month, 23);
    if (inWindow(travelPayment)) {
      addTransfer({
        date: travelPayment,
        accountId: checking.id,
        toAccountId: travelCard.id,
        amount: random.int(12000, 46000),
        payee: 'Card payment',
      });
    }

    for (const day of [15, 31]) {
      const date = dayInMonth(month, day);
      if (!inWindow(date)) {
        continue;
      }
      const transfer = addTransfer({
        date,
        accountId: checking.id,
        toAccountId: savings.id,
        amount: 40000,
        payee: 'Savings transfer',
        recurringId: savingsRule.id,
      });
      if (day === 15) {
        savingsTransfers.push(transfer);
      }
    }

    const brokerageTransfer = dayInMonth(month, 16);
    if (inWindow(brokerageTransfer)) {
      addTransfer({
        date: brokerageTransfer,
        accountId: checking.id,
        toAccountId: brokerage.id,
        amount: 50000,
        ...(checking.currency === 'BRL' && brokerage.currency === 'USD'
          ? { amountCurrency: 'BRL' }
          : {}),
        payee: 'Brokerage transfer',
      });
    }

    if (index % 4 === 0) {
      monthlyTransaction({
        month,
        day: 24,
        kind: 'expense',
        accountId: checking.id,
        categoryId: categoryId('Electronics'),
        amount: random.int(8900, 24900),
        payee: 'Circuit House',
      });
    }
    if (index % 3 === 1) {
      monthlyTransaction({
        month,
        day: 11,
        kind: 'expense',
        accountId: checking.id,
        categoryId: categoryId('Education'),
        amount: 9900,
        payee: 'Skillworks',
      });
    }
    if (index % 3 === 2) {
      monthlyTransaction({
        month,
        day: 24,
        kind: 'income',
        accountId: checking.id,
        categoryId: categoryId('Freelance'),
        amount: random.int(60000, 140000),
        payee: 'Riverside Design Co',
      });
    }
    if (index % 3 === 0) {
      monthlyTransaction({
        month,
        day: 27,
        kind: 'expense',
        accountId: checking.id,
        categoryId: categoryId('Taxes'),
        amount: 38000,
        payee: 'State Tax Office',
      });
    }
    if (index % 6 === 3) {
      monthlyTransaction({
        month,
        day: 5,
        kind: 'expense',
        accountId: checking.id,
        categoryId: categoryId('Travel'),
        amount: 42000,
        payee: 'Skyline Air',
      });
      monthlyTransaction({
        month,
        day: 6,
        kind: 'expense',
        accountId: checking.id,
        categoryId: categoryId('Travel'),
        amount: 38000,
        payee: 'Harbor Inn',
      });
    }
    const monthNumber = Number(month.slice(5, 7));
    if (monthNumber === 6 || monthNumber === 12) {
      monthlyTransaction({
        month,
        day: 21,
        kind: 'expense',
        accountId: checking.id,
        categoryId: categoryId('Gifts and donations'),
        amount: 8500,
        payee: 'Community Fund',
      });
    }
  }

  for (let offset = 0; ; offset += 1) {
    const date = addDays(windowStart, offset * 7);
    if (date > todayValue) {
      break;
    }
    addTransaction({
      date,
      kind: 'expense',
      accountId: checking.id,
      categoryId: categoryId('Groceries'),
      amount: random.int(6500, 14500),
      payee: random.pick(profile.payees.grocery),
      tags: ['weekly'],
    });
  }

  for (let offset = 0; ; offset += 1) {
    const date = addDays(windowStart, 2 + offset * 5);
    if (date > todayValue) {
      break;
    }
    addTransaction({
      date,
      kind: 'expense',
      accountId: checking.id,
      categoryId: categoryId('Dining'),
      amount: random.int(2200, 8600),
      payee: random.pick(profile.payees.dining),
    });
  }

  for (let offset = 0; ; offset += 1) {
    const date = addDays(windowStart, 1 + offset * 4);
    if (date > todayValue) {
      break;
    }
    addTransaction({
      date,
      kind: 'expense',
      accountId: wallet.id,
      categoryId: categoryId('Coffee'),
      amount: random.int(350, 850),
      payee: random.pick(profile.payees.coffee),
    });
  }

  const contributions = [];
  function addContribution(config) {
    const createdAt = timestampOn(config.date);
    contributions.push({
      id: nextId(),
      goalId: config.goalId,
      date: config.date,
      kind: 'contribution',
      amount: config.transactionId
        ? transactions.find(
            (transaction) => transaction.id === config.transactionId,
          ).toAmount
        : scale(
            config.amount,
            goals.find((goal) => goal.id === config.goalId).currency,
          ),
      currency: goals.find((goal) => goal.id === config.goalId).currency,
      note: config.note ?? null,
      transactionId: config.transactionId ?? null,
      createdAt,
      updatedAt: createdAt,
    });
  }

  for (const transfer of savingsTransfers) {
    addContribution({
      goalId: emergencyGoal.id,
      date: transfer.date,
      amount: transfer.toAmount,
      note: 'Automatic savings',
      transactionId: transfer.id,
    });
  }

  for (const [index, month] of months.entries()) {
    if (index % 3 !== 0) {
      continue;
    }
    const date = dayInMonth(month, 10);
    if (!inWindow(date)) {
      continue;
    }
    addContribution({
      goalId: tripGoal.id,
      date,
      amount: 25000,
      note: 'Travel fund',
    });
  }

  for (const offset of [-180, -45]) {
    addContribution({
      goalId: laptopGoal.id,
      date: addDays(todayValue, offset),
      amount: 30000,
      note: 'Laptop fund',
    });
  }

  const holdings = HOLDING_SEEDS.map((holdingSeed) => {
    const since = addDays(todayValue, holdingSeed.sinceOffsetDays);
    const createdAt = timestampOn(since);
    return {
      id: nextId(),
      accountId: brokerage.id,
      currency: brokerage.currency,
      symbol: holdingSeed.symbol,
      name: holdingSeed.name,
      assetClass: holdingSeed.assetClass,
      quantity: holdingSeed.quantity,
      avgCost: scale(holdingSeed.avgCost, brokerage.currency),
      since,
      note: null,
      createdAt,
      updatedAt: createdAt,
    };
  });
  const holdingBySymbol = new Map(
    holdings.map((holding) => [holding.symbol, holding]),
  );

  const activities = [];
  for (const [index, month] of months.entries()) {
    const date = dayInMonth(month, 18);
    if (!inWindow(date)) {
      continue;
    }
    const holdingSeed = HOLDING_SEEDS[index % HOLDING_SEEDS.length];
    const holding = holdingBySymbol.get(holdingSeed.symbol);
    const price = holdingSeed.price - random.int(0, 900);
    const fee = scale(index % 2 === 0 ? 0 : 99, holding.currency);
    const scaledPrice = scale(price, holding.currency);
    const createdAt = timestampOn(date);
    activities.push({
      id: nextId(),
      holdingId: holding.id,
      accountId: brokerage.id,
      date,
      type: 'buy',
      currency: holding.currency,
      quantity: holdingSeed.buyQuantity,
      price: scaledPrice,
      fee,
      amount: mulRound(holdingSeed.buyQuantity, scaledPrice) + fee,
      note: null,
      createdAt,
      updatedAt: createdAt,
    });
  }

  const prices = {};
  for (const seed of HOLDING_SEEDS) {
    const history = [];
    for (let step = 5; step >= 1; step -= 1) {
      const date = dayInMonth(monthOf(addMonths(todayValue, -step)), 28);
      const price = Math.max(100, seed.price + random.int(-700, 700));
      history.push({ date, price: scale(price, brokerage.currency) });
    }
    history.push({
      date: todayValue,
      price: scale(seed.price, brokerage.currency),
    });
    prices[seed.symbol] = {
      currency: brokerage.currency,
      price: scale(seed.price, brokerage.currency),
      updatedAt: timestampOn(todayValue),
      source: 'demo',
      history,
    };
  }

  const budgetMonth = monthOf(todayValue);
  const budgetSpecs = [
    ['category', 'Groceries', 60000],
    ['category', 'Dining', 25000],
    ['group', 'Transport', 20000],
    ['category', 'Shopping', 15000],
    ['category', 'Entertainment', 12000],
    ['category', 'Health', 10000],
    ['category', 'Utilities', 15000],
    ['group', 'Housing', 180000],
    ['total', null, 350000],
  ];
  const budgets = budgetSpecs.map(([scopeType, name, amount]) => {
    const createdAt = timestampOn(addDays(todayValue, -20));
    let scopeId = null;
    if (scopeType === 'category') {
      scopeId = categoryId(name);
    } else if (scopeType === 'group') {
      scopeId = name;
    }
    return {
      id: nextId(),
      month: budgetMonth,
      scopeType,
      scopeId,
      amount: scale(amount, profile.baseCurrency),
      currency: profile.baseCurrency,
      createdAt,
      updatedAt: createdAt,
    };
  });

  const settings = {
    bookType: 'personal',
    currency: profile.baseCurrency,
    locale: 'en-US',
    theme: 'system',
    accent: 'gold',
    firstDayOfWeek: 0,
    fxRates: DEMO_FX_RATES,
    onboarded: true,
  };

  return {
    settings,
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
      cashBuffer: { amount: 0, currency: profile.baseCurrency },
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
