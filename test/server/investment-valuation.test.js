import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  valueCdi,
  valueIpcaPlus,
  valueSelic,
  valueMarketPrice,
  valueBond,
  valueCoe,
  valueDeposit,
  valueFixedRate,
  valueManual,
} from '../../server/domain/investment-valuation.js';

const base = {
  principalMinor: 1_000_000,
  applicationDate: '2025-01-01',
  dayCount: '365',
};
const context = { currency: 'BRL' };

describe('fixed-income valuation', () => {
  it('applies lagged IPCA factors including negative inflation', () => {
    // 10,000.00 × (1 + 10% × 59/365) × 1.02 × 0.99 rounds to approximately 10,261.25.
    const result = valueIpcaPlus(
      {
        ...base,
        applicationDate: '2025-01-01',
        annualRate: '0.10',
        rateType: 'simple',
        index: 'IPCA',
      },
      [
        { index: 'IPCA', date: '2024-12-01', value: '2' },
        { index: 'IPCA', date: '2025-01-01', value: '-1' },
      ],
      '2025-03-01',
      context,
    );
    assert.ok(Math.abs(result.grossMinor - 1_026_125) <= 2);
  });

  it('requires an explicit IPCA carry-forward assumption for a missing release', () => {
    const terms = {
      ...base,
      annualRate: '0',
      rateType: 'simple',
      index: 'IPCA',
    };
    const observations = [{ index: 'IPCA', date: '2024-12-01', value: '1' }];
    const carried = valueIpcaPlus(terms, observations, '2025-03-01', {
      ...context,
      carryForwardMissingIpca: true,
    });
    assert.equal(carried.basis, 'estimated');
    assert.ok(
      carried.assumptions.some((item) => item.includes('carried forward')),
    );
    const missing = valueIpcaPlus(terms, observations, '2025-03-01', context);
    assert.equal(missing.basis, 'unavailable');
    assert.match(missing.warnings[0], /2025-01/);
  });

  it('applies annualized Selic observations as daily 252-day factors', () => {
    // 10,000.00 × (1 + ((1.10)^(1/252)-1)) = approximately 10,003.78.
    const result = valueSelic(
      {
        ...base,
        applicationDate: '2025-02-03',
        index: 'SELIC',
        dayCount: '252',
      },
      [{ index: 'SELIC', date: '2025-02-03', value: '0.10' }],
      '2025-02-04',
      context,
    );
    assert.ok(Math.abs(result.grossMinor - 1_000_378) <= 1);
    assert.match(result.explanation[1], /daily-factor/);
  });

  it('selects only a price on or before asOf and labels cost fallback', () => {
    const holding = {
      market: 'B3',
      symbol: 'ABC',
      quantity: '2',
      avgCost: 1000,
    };
    const stale = valueMarketPrice(
      holding,
      {
        'B3:ABC': {
          history: [
            { date: '2025-01-01', price: 1500 },
            { date: '2025-03-01', price: 900 },
          ],
        },
      },
      '2025-02-01',
    );
    assert.equal(stale.grossMinor, 3000);
    const missing = valueMarketPrice(holding, {}, '2025-02-01');
    assert.equal(missing.basis, 'estimated');
    assert.equal(missing.unpriced, true);
    assert.equal(missing.grossMinor, 2000);
  });

  it('separates bond clean price, accrued interest, and unpaid coupons', () => {
    // 1,000,000 clean + 10,000 accrued + 20,000 unpaid first coupon = 1,030,000; second coupon is future.
    const result = valueBond(
      {
        principalMinor: 1_000_000,
        quantity: '1',
        maturityDate: '2026-01-01',
        annualRate: '0.04',
        rateFrequency: 'semiannual',
        dayCount: '365',
        priceBasis: 'clean',
        couponSchedule: [
          { date: '2025-06-01', amountMinor: 20_000 },
          { date: '2025-12-01', amountMinor: 20_000 },
        ],
      },
      '2025-07-01',
      {
        recordedQuote: {
          date: '2025-07-01',
          valueMinor: 1_000_000,
          accruedInterestMinor: 10_000,
        },
      },
    );
    assert.equal(result.grossMinor, 1_030_000);
    assert.match(result.explanation[0], /accrued interest=10000/);
  });

  it('uses manual COE portfolio values and labels scenario outputs as estimates', () => {
    const result = valueCoe(
      { participation: '1.5', barrier: '80%', cap: '120%' },
      [{ date: '2025-01-01', valueMinor: 5000, source: 'manual' }],
      '2025-02-01',
    );
    assert.equal(result.grossMinor, 5000);
    assert.match(result.warnings[0], /not guaranteed/);
    assert.match(result.explanation[1], /Estimated scenario/);
  });

  it('values a compound fixed-rate contract over two exact years', () => {
    // Paper calculation: 10,000.00 × 1.1² = 12,100.00, or 1,210,000 BRL minor units.
    const result = valueFixedRate(
      {
        ...base,
        annualRate: '0.10',
        rateType: 'compound',
      },
      '2027-01-01',
      context,
    );
    assert.equal(result.grossMinor, 1_210_000);
    assert.equal(result.accruedIncomeMinor, 210_000);
    assert.equal(result.basis, 'actual');
  });

  it('values simple accrual over 180 days on a 365-day basis', () => {
    // Paper calculation: 10,000.00 × (1 + 0.10 × 180/365) = 10,493.150684..., rounded to 10,493.15.
    const result = valueFixedRate(
      {
        ...base,
        annualRate: '0.10',
        rateType: 'simple',
      },
      '2025-06-30',
      context,
    );
    assert.equal(result.grossMinor, 1_049_315);
    assert.equal(result.accruedIncomeMinor, 49_315);
  });

  it('multiplies two CDI daily factors from successive annual observations', () => {
    // Paper calculation: (1 + ((1.10)^(1/252)-1)) × (1 + ((1.20)^(1/252)-1)).
    // Applied to 10,000.00 this is approximately 10,011.02, with at most one minor unit root-rounding tolerance.
    const result = valueCdi(
      {
        ...base,
        applicationDate: '2025-02-03',
        index: 'DI',
        indexMultiplier: '1',
        dayCount: '252',
      },
      [
        { index: 'DI', date: '2025-02-03', value: '0.10', source: 'official' },
        { index: 'DI', date: '2025-02-04', value: '0.20', source: 'official' },
      ],
      '2025-02-05',
      context,
    );
    assert.ok(Math.abs(result.grossMinor - 1_001_102) <= 1);
    assert.equal(result.basis, 'actual');
  });

  it('deducts a specified percentage penalty on early deposit withdrawal', () => {
    // Paper calculation: 10,000 × (1 + 10% × 180/365) = 10,493.150684...;
    // 1% penalty = 104.931506..., rounded final gross to 10,493.15 and deduction to 104.93.
    const result = valueDeposit(
      {
        ...base,
        annualRate: '0.10',
        rateType: 'simple',
        maturityDate: '2026-01-01',
      },
      '2025-06-30',
      {
        ...context,
        withdrawal: {
          date: '2025-06-30',
          penalty: { kind: 'percentage', percent: '0.01' },
        },
      },
    );
    assert.equal(result.grossMinor, 1_049_315);
    assert.equal(result.deductionsMinor, 10_493);
    assert.equal(result.netMinor, 1_038_822);
  });

  it('uses a dated manual valuation and rejects a future record', () => {
    const result = valueManual(
      {
        date: '2025-02-01',
        valueMinor: 12345,
        source: 'manual',
      },
      '2025-02-02',
    );
    assert.equal(result.basis, 'actual');
    assert.equal(result.grossMinor, 12345);
    assert.throws(
      () =>
        valueManual(
          {
            date: '2025-02-03',
            valueMinor: 12345,
            source: 'manual',
          },
          '2025-02-02',
        ),
      /future valuation/,
    );
  });
});
