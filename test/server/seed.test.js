import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { addDays, monthOf } from '../../server/domain/dates.js';
import { convertMinor } from '../../server/domain/money.js';
import { AppError } from '../../server/errors.js';
import { defaultCategories } from '../../server/store/default-categories.js';
import {
  DEMO_FX_RATES,
  DEMO_PROFILE_IDS,
} from '../../server/store/demo-profiles.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { exportData, importData } from '../../server/services/data.js';
import { validateStore } from '../../server/store/schema.js';
import { createDemoData } from '../../server/store/seed.js';

const TODAY = '2026-06-15';
const SEED = 7;
const MISSING_ID = '00000000-0000-4000-8000-000000000000';

function demoStore(seed = SEED) {
  return createDemoData({ today: TODAY, seed });
}

function expectUnprocessable(store) {
  try {
    validateStore(store);
  } catch (error) {
    assert.ok(error instanceof AppError, 'expected an AppError');
    assert.equal(error.code, 'UNPROCESSABLE');
    assert.equal(error.status, 422);
    assert.ok(Array.isArray(error.details), 'expected details');
    assert.ok(error.details.length > 0, 'expected at least one detail');
    return error;
  }
  assert.fail('Expected validateStore to throw.');
}

function detailFields(error) {
  return error.details.map((detail) => detail.field);
}

function indexByIds(items) {
  return new Map(items.map((item) => [item.id, item]));
}

describe('store defaults', () => {
  it('builds an empty store that passes validation', () => {
    const store = createEmptyStore();

    assert.deepEqual(validateStore(store), store);
    assert.equal(store.settings.currency, 'USD');
    assert.deepEqual(store.settings.fxRates, { USD: 1, BRL: 5.4, JPY: 150 });
    assert.equal(store.settings.locale, 'en-US');
    assert.equal(store.settings.theme, 'system');
    assert.equal(store.settings.accent, 'gold');
    assert.equal(store.settings.firstDayOfWeek, 0);
    assert.equal(store.settings.onboarded, false);
    assert.deepEqual(store.sampleBatches, []);
    assert.deepEqual(store.accounts, []);
    assert.deepEqual(store.transactions, []);
    assert.deepEqual(store.prices, {});
  });

  it('seeds at least 24 default categories of both kinds', () => {
    const store = createEmptyStore();
    assert.ok(store.categories.length >= 24);

    for (const category of store.categories) {
      assert.ok(['income', 'expense'].includes(category.kind));
      assert.ok(category.group.length > 0);
      assert.match(category.color, /^#[0-9a-f]{6}$/i);
      assert.ok(category.icon.length > 0);
      assert.equal(category.isDefault, true);
      assert.equal(category.archived, false);
    }

    assert.ok(store.categories.some((category) => category.kind === 'income'));
    assert.ok(store.categories.some((category) => category.kind === 'expense'));
  });

  it('derives stable category ids across factory calls', () => {
    const first = defaultCategories();
    const second = defaultCategories();

    assert.deepEqual(first, second);
    assert.notStrictEqual(first, second);
    assert.deepEqual(
      first.map((category) => category.id),
      second.map((category) => category.id),
    );
    assert.equal(
      new Set(first.map((category) => category.id)).size,
      first.length,
    );
  });

  it('rejects an unknown settings field', () => {
    const store = createEmptyStore();
    store.settings.priceRefresh = true;

    const error = expectUnprocessable(store);
    assert.ok(detailFields(error).includes('settings.priceRefresh'));
  });
});

describe('demo dataset', () => {
  it('passes store validation', () => {
    const store = demoStore();
    assert.deepEqual(validateStore(store), store);
  });

  it('holds USD accounts covering every account type', () => {
    const store = demoStore();
    const accounts = store.accounts;

    assert.ok(accounts.length >= 6);
    assert.ok(accounts.every((account) => account.currency === 'USD'));

    const types = new Set(accounts.map((account) => account.type));
    for (const type of ['checking', 'savings', 'cash', 'investment', 'loan']) {
      assert.ok(types.has(type), `expected a ${type} account`);
    }

    const credit = accounts.filter((account) => account.type === 'credit');
    assert.ok(credit.length >= 2);
    for (const account of credit) {
      assert.ok(Number.isInteger(account.creditLimit));
      assert.ok(account.statementDay >= 1 && account.statementDay <= 28);
      assert.ok(account.dueDay >= 1 && account.dueDay <= 28);
    }
    const pairs = new Set(
      credit.map((account) => `${account.statementDay}-${account.dueDay}`),
    );
    assert.equal(pairs.size, credit.length);
  });

  it('holds at least 400 transactions inside the trailing year', () => {
    const store = demoStore();
    const accounts = indexByIds(store.accounts);
    const categories = indexByIds(store.categories);
    const firstDate = addDays(TODAY, -365);

    assert.ok(store.transactions.length >= 400);

    for (const transaction of store.transactions) {
      assert.ok(
        transaction.date >= firstDate && transaction.date <= TODAY,
        `date out of range: ${transaction.date}`,
      );

      const account = accounts.get(transaction.accountId);
      assert.ok(account, 'transaction account must exist');
      assert.equal(transaction.currency, account.currency);

      if (transaction.kind !== 'transfer') {
        const category = categories.get(transaction.categoryId);
        assert.ok(category, 'transaction category must exist');
        assert.equal(category.kind, transaction.kind);
      }
    }
  });

  it('stores equal legs on every transfer', () => {
    const store = demoStore();
    const accounts = indexByIds(store.accounts);
    const transfers = store.transactions.filter(
      (transaction) => transaction.kind === 'transfer',
    );

    assert.ok(transfers.length > 0);
    for (const transfer of transfers) {
      const target = accounts.get(transfer.toAccountId);
      assert.ok(target, 'transfer destination must exist');
      assert.equal(transfer.toCurrency, target.currency);
      assert.equal(transfer.toAmount, transfer.amount);
    }
  });

  it('covers all four recurring types with account currencies', () => {
    const store = demoStore();
    const accounts = indexByIds(store.accounts);

    assert.ok(store.recurring.length >= 8);
    const types = new Set(store.recurring.map((rule) => rule.type));
    for (const type of ['income', 'bill', 'subscription', 'transfer']) {
      assert.ok(types.has(type), `expected a ${type} rule`);
    }

    for (const rule of store.recurring) {
      const account = accounts.get(rule.accountId);
      assert.ok(account, 'rule account must exist');
      assert.equal(rule.currency, account.currency);

      if (rule.type === 'transfer') {
        const target = accounts.get(rule.toAccountId);
        assert.ok(target, 'rule destination must exist');
        assert.equal(rule.toCurrency, target.currency);
        assert.equal(rule.toAmount, rule.amount);
      }
    }
  });

  it('budgets the current month across category, group and total scopes', () => {
    const store = demoStore();
    const month = monthOf(TODAY);
    const budgets = store.budgets.filter((budget) => budget.month === month);

    assert.ok(budgets.length >= 8);
    const scopes = new Set(budgets.map((budget) => budget.scopeType));
    assert.deepEqual([...scopes].sort(), ['category', 'group', 'total']);

    for (const budget of budgets) {
      assert.equal(budget.currency, 'USD');
    }

    const categoryIds = new Set(
      store.categories.map((category) => category.id),
    );
    const groups = new Set(store.categories.map((category) => category.group));
    for (const budget of budgets) {
      if (budget.scopeType === 'category') {
        assert.ok(
          categoryIds.has(budget.scopeId),
          `category budget ${budget.scopeId} must resolve`,
        );
      } else if (budget.scopeType === 'group') {
        assert.ok(
          groups.has(budget.scopeId),
          `group budget ${budget.scopeId} must resolve`,
        );
      }
    }

    const keys = new Set(
      budgets.map((budget) => `${budget.scopeType}:${budget.scopeId ?? ''}`),
    );
    assert.equal(keys.size, budgets.length);
  });

  it('goals carry contributions and match a linked account currency', () => {
    const store = demoStore();
    const accounts = indexByIds(store.accounts);

    assert.ok(store.goals.length >= 3);

    for (const goal of store.goals) {
      const contributions = store.contributions.filter(
        (contribution) => contribution.goalId === goal.id,
      );
      assert.ok(contributions.length > 0, `goal ${goal.name} has no savings`);
      if (goal.linkedAccountId) {
        const account = accounts.get(goal.linkedAccountId);
        assert.ok(account);
        assert.equal(goal.currency, account.currency);
      }
    }
  });

  it('holdings carry demo price history', () => {
    const store = demoStore();

    assert.ok(store.holdings.length >= 4);

    for (const holding of store.holdings) {
      const price = store.prices[holding.symbol];
      assert.ok(price, `missing price for ${holding.symbol}`);
      assert.equal(price.currency, 'USD');
      assert.equal(price.currency, holding.currency);
      assert.equal(price.source, 'demo');
      assert.ok(price.history.length >= 3);
      const dates = price.history.map((point) => point.date);
      assert.deepEqual(dates, [...dates].sort());
    }
  });

  it('produces identical output for the same seed and different output across seeds', () => {
    assert.deepEqual(demoStore(SEED), demoStore(SEED));
    assert.notDeepEqual(demoStore(SEED), demoStore(SEED + 1));
  });
});

describe('store validation references', () => {
  it('rejects a transaction that points at a missing account', () => {
    const store = demoStore();
    store.transactions[0].accountId = MISSING_ID;

    const error = expectUnprocessable(store);
    assert.ok(detailFields(error).includes('transactions[0].accountId'));
  });

  it('rejects a transaction currency that differs from its account', () => {
    const store = demoStore();
    store.transactions[0].currency = 'BRL';

    const error = expectUnprocessable(store);
    assert.ok(detailFields(error).includes('transactions[0].currency'));
  });

  it('rejects a cross-currency transfer without a destination amount', () => {
    const store = demoStore();
    const index = store.transactions.findIndex(
      (transaction) => transaction.kind === 'transfer',
    );
    assert.ok(index >= 0);

    const checking = store.accounts.find(
      (account) => account.type === 'checking',
    );
    assert.ok(checking);
    store.accounts.push({
      ...structuredClone(checking),
      id: '00000000-0000-4000-8000-000000000001',
      name: 'BRL Checking',
      currency: 'BRL',
    });

    const transfer = store.transactions[index];
    transfer.accountId = checking.id;
    transfer.currency = 'USD';
    transfer.toAccountId = '00000000-0000-4000-8000-000000000001';
    transfer.toCurrency = 'BRL';
    transfer.toAmount = null;

    const error = expectUnprocessable(store);
    assert.ok(detailFields(error).includes(`transactions[${index}].toAmount`));
  });

  it('rejects a goal whose currency differs from its linked account', () => {
    const store = demoStore();
    const goal = store.goals.find((entry) => entry.linkedAccountId);
    assert.ok(goal);
    goal.currency = 'BRL';
    const index = store.goals.indexOf(goal);

    const error = expectUnprocessable(store);
    assert.ok(detailFields(error).includes(`goals[${index}].currency`));
  });

  it('rejects a holding whose price entry uses another currency', () => {
    const store = demoStore();
    store.prices.VTI.currency = 'BRL';
    const index = store.holdings.findIndex(
      (holding) => holding.symbol === 'VTI',
    );
    assert.ok(index >= 0);

    const error = expectUnprocessable(store);
    assert.ok(detailFields(error).includes(`holdings[${index}].symbol`));
  });

  it('rejects a sample batch with an unknown sample id', () => {
    const store = demoStore();
    store.sampleBatches.push({
      id: '11111111-1111-4111-8111-111111111111',
      sampleId: 'unknown-sample',
      loadedAt: '2026-06-15T00:00:00.000Z',
      mode: 'append',
      records: {
        accounts: [],
        categories: [],
        transactions: [],
        recurring: [],
        budgets: [],
        goals: [],
        contributions: [],
        holdings: [],
        activities: [],
        prices: [],
      },
    });

    const error = expectUnprocessable(store);
    assert.ok(detailFields(error).includes('sampleBatches[0].sampleId'));
  });
});

describe('demo profiles', () => {
  const fixture = JSON.parse(
    readFileSync(new URL('./fixtures/demo-usd.json', import.meta.url), 'utf8'),
  );

  it('preserves the default USD dataset', () => {
    assert.deepEqual(createDemoData({ today: TODAY, seed: SEED }), {
      ...fixture,
      settings: { ...fixture.settings, bookType: 'personal' },
      business: null,
      financialScenarios: [],
      contributions: fixture.contributions.map((entry) => ({
        kind: 'contribution',
        ...entry,
      })),
      debtGoals: [],
      budgetCarryovers: [],
      monthlyReviews: [],
      customReports: [],
      creditInstallments: [],
      transactionTemplates: [],
      batchReceipts: [],
      recurringDismissals: [],
      planSettings: createEmptyStore().planSettings,
    });
  });

  it('generates a BRL dataset with BRL currency throughout', () => {
    const store = createDemoData({ today: TODAY, seed: SEED, profile: 'brl' });

    assert.equal(store.settings.currency, 'BRL');
    for (const collection of [
      store.accounts,
      store.goals,
      store.contributions,
      store.holdings,
      store.activities,
      Object.values(store.prices),
      store.budgets,
      store.recurring,
      store.transactions,
    ]) {
      assert.ok(collection.every((entity) => entity.currency === 'BRL'));
    }
  });

  it('generates the mixed account currency distribution', () => {
    const store = createDemoData({
      today: TODAY,
      seed: SEED,
      profile: 'mixed',
    });
    const usdAccounts = store.accounts.filter(
      (account) => account.currency === 'USD',
    );

    assert.equal(store.settings.currency, 'BRL');
    assert.equal(usdAccounts.length, 2);
    assert.equal(
      usdAccounts.filter((account) => account.type === 'investment').length,
      1,
    );
    assert.equal(
      usdAccounts.filter((account) => account.type === 'credit').length,
      1,
    );
    assert.ok(
      store.accounts.filter((account) => account.currency === 'BRL').length >=
        4,
    );
  });

  it('converts cross-currency destination legs', () => {
    const store = createDemoData({
      today: TODAY,
      seed: SEED,
      profile: 'mixed',
    });
    const accounts = indexByIds(store.accounts);

    for (const entry of [...store.transactions, ...store.recurring]) {
      if (entry.toCurrency && entry.toCurrency !== entry.currency) {
        assert.equal(
          entry.toAmount,
          convertMinor(
            entry.amount,
            entry.currency,
            entry.toCurrency,
            DEMO_FX_RATES,
          ),
        );
      }
    }

    const brokerageTransfer = store.transactions.find(
      (transaction) =>
        transaction.kind === 'transfer' &&
        transaction.amount === 50000 &&
        transaction.currency === 'BRL' &&
        accounts.get(transaction.toAccountId)?.currency === 'USD',
    );
    assert.ok(brokerageTransfer);
    assert.equal(brokerageTransfer.toAmount, 9259);
  });

  it('validates every profile and is deterministic', () => {
    for (const profile of DEMO_PROFILE_IDS) {
      const first = createDemoData({ today: TODAY, seed: SEED, profile });
      const second = createDemoData({ today: TODAY, seed: SEED, profile });
      assert.deepEqual(validateStore(first), first);
      assert.deepEqual(second, first);
    }
  });

  it('round-trips the demo dataset through export and import', async () => {
    const source = demoStore();
    const store = {
      data: createEmptyStore(),
      async replace(data) {
        this.data = structuredClone(data);
      },
    };
    const payload = exportData({
      store,
      now: () => new Date('2026-06-15T00:00:00.000Z'),
    });
    payload.data = source;
    await importData({ store }, payload);
    assert.deepEqual(validateStore(store.data), source);
  });

  it('rejects an unknown profile', () => {
    assert.throws(
      () => createDemoData({ today: TODAY, seed: SEED, profile: 'unknown' }),
      TypeError,
    );
  });
});
