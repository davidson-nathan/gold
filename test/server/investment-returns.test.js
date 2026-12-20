import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  annualizeReturn,
  fxDecomposition,
  moneyWeightedReturn,
  periodEconomicGain,
  timeWeightedReturn,
} from '../../server/domain/investment-returns.js';

describe('investment return calculations', () => {
  it('counts a cash distribution once and excludes a reinvested distribution', () => {
    // Cash: 1200 - 1000 - (100 - 30) + 20 = 150 minor units of gain.
    assert.equal(
      periodEconomicGain({
        startValueMinor: 1000,
        endValueMinor: 1200,
        externalContributionsMinor: 100,
        externalWithdrawalsMinor: 30,
        distributionsMinor: 20,
      }).economicGainMinor,
      150,
    );
    // Reinvested: the ending holdings already contain the 20 distribution.
    assert.equal(
      periodEconomicGain({
        startValueMinor: 1000,
        endValueMinor: 1220,
        externalContributionsMinor: 100,
        externalWithdrawalsMinor: 30,
        distributionsMinor: 0,
      }).economicGainMinor,
      150,
    );
  });

  it('chains time-weighted returns across a dated flow boundary', () => {
    // First interval: (1200 - 100 contribution) / 1000 - 1 = 10%.
    // Second interval: 1320 / 1200 - 1 = 10%, chained result = 21%.
    const result = timeWeightedReturn({
      valuations: [
        { date: '2025-01-01', valueMinor: 1000 },
        { date: '2025-02-01', valueMinor: 1200 },
        { date: '2025-03-01', valueMinor: 1320 },
      ],
      flows: [{ date: '2025-02-01', amountMinor: 100 }],
    });
    assert.equal(result.available, true);
    assert.ok(Math.abs(result.returnDecimal - 0.21) < 1e-12);
  });

  it('does not estimate a missing flow-boundary valuation', () => {
    const result = timeWeightedReturn({
      valuations: [
        { date: '2025-01-01', valueMinor: 1000 },
        { date: '2025-03-01', valueMinor: 1200 },
      ],
      flows: [{ date: '2025-02-01', amountMinor: 100 }],
    });
    assert.equal(result.available, false);
    assert.match(result.reason, /Missing valuation at flow boundary/);
  });

  it('solves a dated two-flow IRR with a known one-year answer', () => {
    // Investing 1000 and receiving 1100 exactly 365 days later implies 10%.
    const result = moneyWeightedReturn({
      cashFlows: [
        { date: '2024-01-01', amountMinor: -1000 },
        { date: '2024-12-31', amountMinor: 1100 },
      ],
      startDate: '2024-01-01',
      endDate: '2024-12-31',
    });
    assert.equal(result.available, true);
    assert.ok(Math.abs(result.returnDecimal - 0.1) < 1e-10);
  });

  it('annualizes a positive calendar-period return', () => {
    // 10% over 365 calendar days remains 10% annualized.
    const result = annualizeReturn(0.1, 365);
    assert.equal(result.available, true);
    assert.equal(result.basis, '365-calendar-days');
    assert.ok(Math.abs(result.returnDecimal - 0.1) < 1e-12);
  });

  it('decomposes BRL asset and FX effects into a base-currency total', () => {
    // R$1,000 to R$1,200 while BRL/USD moves 5 to 6 quote units per USD:
    // local asset +4000 cents, FX -3333 cents, cross -667 cents, total zero.
    const result = fxDecomposition({
      startValueLocalMinor: 100000,
      endValueLocalMinor: 120000,
      startRate: '5.000000',
      endRate: '6.000000',
      flowsMinor: 0,
      localCurrency: 'BRL',
    });
    assert.equal(result.totalBaseGainMinor, 0);
    assert.equal(result.assetLocalGainMinor, 4000);
    assert.equal(result.fxImpactMinor, -3333);
    assert.equal(result.crossTermMinor, -667);
    assert.equal(
      result.assetLocalGainMinor + result.fxImpactMinor + result.crossTermMinor,
      result.totalBaseGainMinor,
    );
  });

  it('converts a JPY amount using zero minor-unit decimals', () => {
    // Both ¥10,000 and ¥10,001 convert to 6,667 USD cents after half-up.
    const result = fxDecomposition({
      startValueLocalMinor: 10000,
      endValueLocalMinor: 10001,
      startRate: '150.000000',
      endRate: '150.000000',
      flowsMinor: 0,
      localCurrency: 'JPY',
    });
    assert.equal(result.totalBaseGainMinor, 0);
  });

  it('rounds half-up and guards unsafe monetary outputs', () => {
    // One cent at 2 quote units per USD is 0.5 USD minor units, rounded up.
    const rounded = fxDecomposition({
      startValueLocalMinor: 0,
      endValueLocalMinor: 1,
      startRate: '2.000000',
      endRate: '2.000000',
      flowsMinor: 0,
      localCurrency: 'BRL',
    });
    assert.equal(rounded.totalBaseGainMinor, 1);
    assert.equal(rounded.totalBaseReturnDecimal, null);
    assert.match(rounded.returnReason, /starting value is zero/);
    assert.equal(
      rounded.assetLocalGainMinor +
        rounded.fxImpactMinor +
        rounded.crossTermMinor,
      rounded.totalBaseGainMinor,
    );
    assert.throws(
      () =>
        periodEconomicGain({
          startValueMinor: Number.MAX_SAFE_INTEGER,
          endValueMinor: Number.MAX_SAFE_INTEGER,
          externalContributionsMinor: 1,
          externalWithdrawalsMinor: 0,
          distributionsMinor: 0,
        }),
      /safe integer range/,
    );
    assert.throws(
      () =>
        fxDecomposition({
          startValueLocalMinor: 1,
          endValueLocalMinor: Number.MAX_SAFE_INTEGER,
          startRate: '1.000000',
          endRate: '0.500000',
          flowsMinor: 0,
          localCurrency: 'JPY',
        }),
      /safe integer range/,
    );
  });
});
