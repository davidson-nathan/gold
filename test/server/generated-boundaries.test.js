import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { describe, it } from 'node:test';
import {
  addDays,
  addMonths,
  daysInMonth,
  diffDays,
} from '../../server/domain/dates.js';
import { accountBalances } from '../../server/domain/ledger.js';
import { convertMinor, mulRound, toMinor } from '../../server/domain/money.js';
import { cashFlowReport, spendingReport } from '../../server/domain/reports.js';
import { transactionsCsv } from '../../server/services/export.js';
import { createDemoData } from '../../server/store/seed.js';

function randomIntegers(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state;
  };
}

describe('fixed-seed financial boundaries', () => {
  it('rounds signed ties away from zero and converts currencies exactly', () => {
    const next = randomIntegers(0x5eed);
    const rates = { USD: 1, BRL: 5, JPY: 150 };
    for (let i = 0; i < 2000; i += 1) {
      const odd = (next() % 1000000) * 2 + 1;
      const sign = (next() >>> 16) % 2 ? 1 : -1;
      assert.equal(mulRound('0.5', sign * odd), sign * ((odd + 1) / 2));
      assert.equal(
        convertMinor(sign * odd, 'USD', 'BRL', rates),
        sign * odd * 5,
      );
      const jpy = Math.floor((odd * 3 + 5) / 10);
      assert.equal(convertMinor(sign * odd, 'BRL', 'JPY', rates), sign * jpy);
    }
    assert.equal(toMinor('90071992547409.91', 'USD'), Number.MAX_SAFE_INTEGER);
    assert.throws(() => toMinor('90071992547409.92', 'USD'));
    assert.throws(() => mulRound(2, Number.MAX_SAFE_INTEGER));
  });

  it('clamps month ends and round-trips days across Gregorian leap years', () => {
    const next = randomIntegers(0xda7e);
    for (let i = 0; i < 1000; i += 1) {
      const year = 1900 + (next() % 250);
      const month = 1 + (next() % 12);
      const prefix = `${year}-${String(month).padStart(2, '0')}`;
      const last = `${prefix}-${daysInMonth(year, month)}`;
      const delta = (next() % 801) - 400;
      assert.equal(addDays(addDays(last, delta), -delta), last);
      assert.equal(diffDays(addDays(last, delta), last), delta);
      const shifted = addMonths(last, delta);
      assert.ok(Number(shifted.slice(-2)) <= daysInMonth(shifted.slice(0, 7)));
    }
    assert.equal(addMonths('2000-01-31', 1), '2000-02-29');
    assert.equal(addMonths('1900-01-31', 1), '1900-02-28');
  });

  it('keeps calendar days stable across daylight-saving changes', () => {
    const result = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "import {addDays,diffDays} from './server/domain/dates.js'; console.log(addDays('2026-03-08',1),diffDays('2026-11-02','2026-11-01'))",
      ],
      {
        cwd: process.cwd(),
        env: { ...process.env, TZ: 'America/New_York' },
        encoding: 'utf8',
      },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), '2026-03-09 1');
  });

  it('posts both transfer legs and excludes transfers and pending items from reports', () => {
    const data = {
      settings: { currency: 'USD', fxRates: { USD: 1, BRL: 5, JPY: 150 } },
      accounts: [
        { id: 'usd', currency: 'USD', initialBalance: 10000 },
        { id: 'brl', currency: 'BRL', initialBalance: 0 },
      ],
      categories: [],
      transactions: [
        {
          kind: 'transfer',
          accountId: 'usd',
          toAccountId: 'brl',
          amount: 1000,
          toAmount: 5000,
          date: '2026-06-10',
          status: 'cleared',
        },
        {
          kind: 'income',
          accountId: 'usd',
          amount: 2000,
          date: '2026-06-11',
          status: 'cleared',
        },
        {
          kind: 'expense',
          accountId: 'brl',
          amount: 500,
          date: '2026-06-12',
          status: 'cleared',
        },
        {
          kind: 'expense',
          accountId: 'usd',
          amount: 999,
          date: '2026-06-12',
          status: 'pending',
        },
      ],
    };
    assert.deepEqual(accountBalances(data), { usd: 11000, brl: 4500 });
    const flow = cashFlowReport(data, {
      months: 1,
      now: new Date(2026, 5, 15, 12),
    }).items[0];
    assert.equal(flow.income, 2000);
    assert.equal(flow.expenses, 100);
    assert.equal(flow.net, 1900);
    assert.equal(
      spendingReport(data, { from: '2026-06-01', to: '2026-06-15' }).total,
      100,
    );
  });

  it('exports stable CSV with escaped user text and a fixed date', () => {
    const data = createDemoData({ today: '2026-06-15', seed: 7 });
    data.transactions[0].payee = '=SUM(1,2)';
    const now = () => new Date(2026, 5, 15, 12);
    const first = transactionsCsv({ data }, {}, now);
    assert.deepEqual(first, transactionsCsv({ data }, {}, now));
    assert.equal(first.mimeType, 'text/csv');
    assert.equal(first.fileName, 'transactions-2026-06-15.csv');
    assert.ok(
      first.content.startsWith(
        'date,kind,payee,account,category,amount,currency,status,note\r\n',
      ),
    );
    assert.ok(first.content.includes(JSON.stringify("'=SUM(1,2)")));
  });
});
