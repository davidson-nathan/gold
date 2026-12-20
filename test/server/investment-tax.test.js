import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  FIXED_INCOME_IOF_RULE_V1,
  FIXED_INCOME_IR_RULE_V1,
  computeFees,
  computeFixedIncomeTax,
  computeForeignInvestmentTax,
  computeListedAssetTax,
} from '../../server/domain/investment-tax.js';

function fixedTax(days, options = {}) {
  const start = '2025-01-01';
  const end = new Date(Date.UTC(2025, 0, 1 + days)).toISOString().slice(0, 10);
  return computeFixedIncomeTax({
    principalMinor: 100000,
    grossMinor: 200000,
    applicationDate: start,
    redemptionDate: end,
    ruleVersion: FIXED_INCOME_IR_RULE_V1.version,
    taxMode: 'rule',
    ...options,
  });
}

describe('investment tax calculations', () => {
  it('applies inclusive IR bracket boundaries by calendar holding days', () => {
    for (const [days, expected] of [
      [180, 22500],
      [181, 20000],
      [360, 20000],
      [361, 17500],
      [720, 17500],
      [721, 15000],
    ]) {
      assert.equal(fixedTax(days).irMinor, expected);
    }
  });

  it('leaves IOF disabled by default and warns', () => {
    const result = fixedTax(29);
    assert.equal(FIXED_INCOME_IOF_RULE_V1.enabled, false);
    assert.equal(result.iofMinor, 0);
    assert.ok(
      result.warnings.some((warning) => warning.includes('IOF is disabled')),
    );
  });

  it('uses supplied table data only when an enabled IOF rule is explicit', () => {
    const enabledRule = { ...FIXED_INCOME_IOF_RULE_V1, enabled: true };
    assert.equal(fixedTax(29, { iofRuleVersion: enabledRule }).iofMinor, 12000);
    assert.equal(fixedTax(30, { iofRuleVersion: enabledRule }).iofMinor, 0);
  });

  it('supports exemption only with an explicitly supporting rule', () => {
    const base = {
      principalMinor: 1000,
      grossMinor: 2000,
      applicationDate: '2025-01-01',
      redemptionDate: '2025-01-02',
      ruleVersion: FIXED_INCOME_IR_RULE_V1.version,
      taxMode: 'exempt',
    };
    assert.equal(
      computeFixedIncomeTax({
        ...base,
        exemptRule: { supportsExemption: true },
      }).irMinor,
      0,
    );
    assert.ok(
      computeFixedIncomeTax(base).warnings.some((warning) =>
        warning.includes('supporting exemptRule'),
      ),
    );
  });

  it('supports fixed-rate and manual tax amounts with withholding capped at tax due', () => {
    const base = {
      principalMinor: 1000,
      grossMinor: 2000,
      applicationDate: '2025-01-01',
      redemptionDate: '2025-02-01',
      ruleVersion: 'manual-v1',
    };
    assert.equal(
      computeFixedIncomeTax({
        ...base,
        taxMode: 'fixed-rate',
        fixedRate: '0.1',
      }).irMinor,
      100,
    );
    const manual = computeFixedIncomeTax({
      ...base,
      taxMode: 'manual',
      manualTaxMinor: 100,
      withholdingMinor: 500,
    });
    assert.equal(manual.irMinor, 100);
    assert.equal(manual.withholdingMinor, 500);
    assert.equal(manual.netMinor, 2000);
  });

  it('calculates each lot with its own age and supports partial redemption amounts', () => {
    const result = computeFixedIncomeTax({
      ruleVersion: FIXED_INCOME_IR_RULE_V1.version,
      taxMode: 'rule',
      redemptionDate: '2025-12-31',
      lots: [
        {
          principalMinor: 100000,
          grossMinor: 110000,
          applicationDate: '2025-07-04',
        },
        {
          principalMinor: 50000,
          grossMinor: 55000,
          applicationDate: '2024-01-01',
        },
      ],
    });
    assert.equal(result.lots.length, 2);
    assert.equal(result.lots[0].irMinor, 2250);
    assert.equal(result.lots[1].irMinor, 750);
    assert.equal(result.totals.grossMinor, 165000);
  });

  it('does not tax zero or negative income', () => {
    assert.equal(fixedTax(20, { grossMinor: 100000 }).irMinor, 0);
    assert.equal(fixedTax(20, { grossMinor: 90000 }).irMinor, 0);
    assert.equal(fixedTax(20, { grossMinor: 90000 }).incomeMinor, -10000);
  });

  it('rounds percentage fees half-up and skips embedded fees already included in value', () => {
    const result = computeFees(
      [
        {
          id: 'rate',
          type: 'percentage',
          rate: '0.005',
          base: 'provided',
          timing: 'gross',
        },
        {
          id: 'embedded',
          type: 'fixed',
          amountMinor: 500,
          timing: 'gross',
          embedded: true,
          productValueIncludesEmbeddedFees: true,
        },
      ],
      1000,
      2,
    );
    assert.equal(result.fees[0].amountMinor, 5);
    assert.equal(result.fees[1].amountMinor, 0);
    assert.equal(result.totalMinor, 5);
    assert.ok(
      result.warnings.some((warning) => warning.includes('Embedded fee')),
    );
  });

  it('returns an unavailable result when fee totals exceed safe integer range', () => {
    const result = computeFees(
      [
        {
          id: 'a',
          type: 'fixed',
          amountMinor: Number.MAX_SAFE_INTEGER,
          timing: 'gross',
        },
        {
          id: 'b',
          type: 'fixed',
          amountMinor: Number.MAX_SAFE_INTEGER,
          timing: 'gross',
        },
      ],
      Number.MAX_SAFE_INTEGER,
      2,
    );
    assert.equal(result.unavailable, true);
    assert.equal(result.totalMinor, null);
  });

  it('keeps listed and foreign manual taxes separate from fixed-income IR', () => {
    for (const calculate of [
      computeListedAssetTax,
      computeForeignInvestmentTax,
    ]) {
      const result = calculate({
        grossMinor: 1200,
        costMinor: 1000,
        manualTaxMinor: 50,
        withholdingMinor: 10,
      });
      assert.equal(result.irMinor, 50);
      assert.equal(result.iofMinor, 0);
      assert.ok(
        result.warnings.some((warning) => warning.includes('not validated')),
      );
      assert.ok(
        result.warnings.some((warning) => warning.includes('never applied')),
      );
    }
  });
});
