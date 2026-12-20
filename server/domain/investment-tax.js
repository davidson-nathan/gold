import { diffDays } from './dates.js';

/*
 * Tax presets are not release-ready until reviewed against dated official
 * sources. These calculators are pure estimates, not tax advice.
 */
export const FIXED_INCOME_IR_RULE_V1 = Object.freeze({
  version: 'fixed-income-ir-br-v1',
  jurisdiction: 'BR',
  effectiveFrom: '2005-01-01',
  effectiveTo: null,
  sourceReferences: Object.freeze([
    'Lei 11.033/2004, artigo 1, source date and current applicability require review',
  ]),
  reviewStatus: 'unreviewed',
  brackets: Object.freeze([
    Object.freeze({ maxDays: 180, numerator: 225, denominator: 1000 }),
    Object.freeze({ maxDays: 360, numerator: 200, denominator: 1000 }),
    Object.freeze({ maxDays: 720, numerator: 175, denominator: 1000 }),
    Object.freeze({ maxDays: null, numerator: 150, denominator: 1000 }),
  ]),
});

// This schedule must be checked against the current Receita Federal table before enabling.
export const FIXED_INCOME_IOF_RULE_V1 = Object.freeze({
  version: 'fixed-income-iof-br-v1',
  jurisdiction: 'BR',
  effectiveFrom: null,
  effectiveTo: null,
  sourceReferences: Object.freeze([
    'Receita Federal IOF regressivo table, dated official source required before use',
  ]),
  reviewStatus: 'unreviewed',
  enabled: false,
  dailyRates: Object.freeze(
    Array.from({ length: 30 }, (_, index) => ({
      day: index + 1,
      numerator: Math.max(0, 96 - index * 3),
      denominator: 100,
    })),
  ),
});

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE = BigInt(Number.MIN_SAFE_INTEGER);

function amount(value) {
  return Number.isSafeInteger(value);
}

function asSafeNumber(value) {
  if (value > MAX_SAFE || value < MIN_SAFE) {
    throw new RangeError('Calculated amount exceeds the safe integer range.');
  }
  return Number(value);
}

function roundHalfUp(numerator, denominator) {
  const negative = numerator < 0n;
  const absolute = negative ? -numerator : numerator;
  const quotient = absolute / denominator;
  const remainder = absolute % denominator;
  const rounded = remainder * 2n >= denominator ? quotient + 1n : quotient;
  return negative ? -rounded : rounded;
}

function rateFraction(value) {
  if (
    value &&
    Number.isSafeInteger(value.numerator) &&
    Number.isSafeInteger(value.denominator) &&
    value.denominator > 0
  ) {
    return [BigInt(value.numerator), BigInt(value.denominator)];
  }
  const text = typeof value === 'number' ? String(value) : value;
  if (typeof text !== 'string' || !/^\d+(?:\.\d+)?$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  return [BigInt(`${whole}${fraction}`), 10n ** BigInt(fraction.length)];
}

function applyRate(baseMinor, rate) {
  const fraction = rateFraction(rate);
  if (!fraction || fraction[0] < 0n) return null;
  return asSafeNumber(
    roundHalfUp(BigInt(baseMinor) * fraction[0], fraction[1]),
  );
}

function unavailableResult(warning, ruleVersion, taxMode, grossMinor = 0) {
  return {
    unavailable: true,
    grossMinor,
    incomeMinor: 0,
    iofMinor: 0,
    irMinor: 0,
    withholdingMinor: 0,
    netMinor: grossMinor,
    ruleVersion: ruleVersion ?? null,
    taxMode: taxMode ?? null,
    assumptions: [],
    warnings: [warning],
  };
}

function resolveIrRule(version) {
  if (
    version === FIXED_INCOME_IR_RULE_V1.version ||
    version === FIXED_INCOME_IR_RULE_V1
  ) {
    return FIXED_INCOME_IR_RULE_V1;
  }
  return null;
}

function resolveIofRule(version) {
  if (
    version === FIXED_INCOME_IOF_RULE_V1.version ||
    version === FIXED_INCOME_IOF_RULE_V1
  ) {
    return FIXED_INCOME_IOF_RULE_V1;
  }
  if (
    version &&
    typeof version === 'object' &&
    Array.isArray(version.dailyRates)
  ) {
    return version;
  }
  return null;
}

function taxForBracket(baseMinor, days, rule) {
  const bracket = rule.brackets.find(
    (entry) => entry.maxDays === null || days <= entry.maxDays,
  );
  return asSafeNumber(
    roundHalfUp(
      BigInt(Math.max(0, baseMinor)) * BigInt(bracket.numerator),
      BigInt(bracket.denominator),
    ),
  );
}

function taxForIof(baseMinor, days, rule) {
  const entry = rule.dailyRates.find((rate) => rate.day === days);
  if (!entry || days >= 30) return 0;
  return asSafeNumber(
    roundHalfUp(
      BigInt(Math.max(0, baseMinor)) * BigInt(entry.numerator),
      BigInt(entry.denominator),
    ),
  );
}

function computeLot(input, options) {
  const {
    principalMinor,
    grossMinor,
    applicationDate,
    redemptionDate,
    ruleVersion,
    iofRuleVersion,
    taxMode,
    exemptRule,
    withholdingMinor = 0,
    manualTaxMinor,
    jurisdiction = 'BR',
  } = { ...options, ...input };
  const warnings = [];
  const assumptions = [];
  if (
    ![principalMinor, grossMinor, withholdingMinor].every(amount) ||
    (manualTaxMinor !== undefined && !amount(manualTaxMinor))
  ) {
    return unavailableResult(
      'Amounts must be safe integer minor units.',
      ruleVersion,
      taxMode,
    );
  }
  if (grossMinor < 0 || principalMinor < 0 || withholdingMinor < 0) {
    return unavailableResult(
      'Amounts cannot be negative.',
      ruleVersion,
      taxMode,
      grossMinor,
    );
  }
  if (!applicationDate || !redemptionDate || !ruleVersion || !taxMode) {
    return unavailableResult(
      'Dates, ruleVersion, and taxMode are required.',
      ruleVersion,
      taxMode,
      grossMinor,
    );
  }
  let days;
  try {
    days = diffDays(redemptionDate, applicationDate);
  } catch {
    return unavailableResult(
      'Application or redemption date is invalid.',
      ruleVersion,
      taxMode,
      grossMinor,
    );
  }
  if (days < 0)
    return unavailableResult(
      'Redemption date precedes application date.',
      ruleVersion,
      taxMode,
      grossMinor,
    );
  const incomeMinor = grossMinor - principalMinor;
  let irMinor = 0;
  let iofMinor = 0;
  let unavailable = false;
  if (!['none', 'exempt', 'fixed-rate', 'rule', 'manual'].includes(taxMode)) {
    return unavailableResult(
      'Tax mode is unsupported.',
      ruleVersion,
      taxMode,
      grossMinor,
    );
  }
  if (taxMode !== 'none' && taxMode !== 'manual' && jurisdiction !== 'BR') {
    warnings.push(
      'Fixed-income rules are not applied outside jurisdiction BR.',
    );
    unavailable = true;
  } else if (taxMode === 'exempt') {
    if (exemptRule?.supportsExemption === true) {
      assumptions.push(
        `Exemption applied by ${exemptRule.version ?? 'provided rule'}.`,
      );
    } else {
      warnings.push(
        'Exemption is unavailable without a supporting exemptRule.',
      );
    }
  } else if (taxMode === 'manual') {
    if (manualTaxMinor === undefined || manualTaxMinor < 0) {
      return unavailableResult(
        'A non-negative manualTaxMinor is required.',
        ruleVersion,
        taxMode,
        grossMinor,
      );
    }
    irMinor = manualTaxMinor;
  } else if (taxMode === 'fixed-rate') {
    let rateTax;
    try {
      rateTax = applyRate(
        Math.max(0, incomeMinor),
        input.fixedRate ?? options.fixedRate,
      );
    } catch {
      return unavailableResult(
        'Calculated amount exceeds the safe integer range.',
        ruleVersion,
        taxMode,
        grossMinor,
      );
    }
    if (rateTax === null) {
      warnings.push('A valid fixedRate is required.');
      unavailable = true;
    } else irMinor = rateTax;
  } else if (taxMode === 'rule') {
    const rule = resolveIrRule(ruleVersion);
    if (!rule) {
      warnings.push(
        'The requested fixed-income IR rule version is unavailable.',
      );
      unavailable = true;
    } else {
      irMinor = taxForBracket(incomeMinor, days, rule);
      if (rule.reviewStatus !== 'reviewed')
        warnings.push(
          'The selected IR preset has not been reviewed against dated official sources.',
        );
    }
  }

  const iofRule = resolveIofRule(iofRuleVersion);
  if (iofRule?.enabled) {
    if (iofRule.jurisdiction !== jurisdiction) {
      warnings.push(
        'IOF rule jurisdiction does not match the investment jurisdiction.',
      );
      unavailable = true;
    } else {
      iofMinor = taxForIof(incomeMinor, days, iofRule);
      if (iofRule.reviewStatus !== 'reviewed')
        warnings.push(
          'The enabled IOF table has not been reviewed against a dated official source.',
        );
    }
  } else if (days < 30) {
    warnings.push('IOF is disabled or unavailable; zero IOF is used.');
  }
  const withholdingApplied = withholdingMinor;
  try {
    const taxTotal = BigInt(irMinor) + BigInt(iofMinor);
    const dueMinor = taxTotal - BigInt(withholdingMinor);
    const netMinor = BigInt(grossMinor) - (dueMinor > 0n ? dueMinor : 0n);
    return {
      unavailable,
      grossMinor,
      incomeMinor,
      iofMinor,
      irMinor,
      withholdingMinor: withholdingApplied,
      netMinor: asSafeNumber(netMinor),
      ruleVersion,
      taxMode,
      assumptions,
      warnings,
    };
  } catch {
    return unavailableResult(
      'Calculated amount exceeds the safe integer range.',
      ruleVersion,
      taxMode,
      grossMinor,
    );
  }
}

/** Calculates tax independently for each redemption lot. */
export function computeFixedIncomeTax(input = {}) {
  const lots = Array.isArray(input.lots) ? input.lots : [input];
  const results = lots.map((lot) => computeLot(lot, input));
  const totals = {};
  for (const key of [
    'grossMinor',
    'incomeMinor',
    'iofMinor',
    'irMinor',
    'withholdingMinor',
    'netMinor',
  ]) {
    try {
      totals[key] = asSafeNumber(
        results.reduce((sum, result) => sum + BigInt(result[key] ?? 0), 0n),
      );
    } catch {
      totals[key] = null;
    }
  }
  return {
    ...results[0],
    lots: results,
    totals,
    unavailable:
      results.some((result) => result.unavailable) ||
      Object.values(totals).includes(null),
    warnings: [...new Set(results.flatMap((result) => result.warnings))],
  };
}

function computeNonFixedTax({
  grossMinor,
  costMinor = 0,
  withholdingMinor = 0,
  manualTaxMinor,
  taxMode = 'manual',
  ruleVersion = null,
}) {
  const warnings = [
    'Jurisdiction rules and offsets are not validated.',
    'Fixed-income IR rules are never applied to listed or foreign investments.',
  ];
  if (
    ![grossMinor, costMinor, withholdingMinor].every(amount) ||
    (manualTaxMinor !== undefined && !amount(manualTaxMinor)) ||
    grossMinor < 0 ||
    costMinor < 0 ||
    withholdingMinor < 0
  ) {
    return unavailableResult(
      'Amounts must be non-negative safe integer minor units.',
      ruleVersion,
      taxMode,
    );
  }
  const incomeMinor = grossMinor - costMinor;
  const irMinor =
    manualTaxMinor === undefined ? 0 : Math.max(0, manualTaxMinor);
  if (manualTaxMinor === undefined)
    warnings.push(
      'No jurisdiction tax calculation is provided; tax is zero unless entered manually.',
    );
  const withholdingApplied = withholdingMinor;
  return {
    unavailable: false,
    grossMinor,
    incomeMinor,
    iofMinor: 0,
    irMinor,
    withholdingMinor: withholdingApplied,
    netMinor: grossMinor - Math.max(0, irMinor - withholdingApplied),
    ruleVersion,
    taxMode,
    assumptions: [],
    warnings,
  };
}

/** Estimates realized listed-asset gains without applying unverified rules. */
export function computeListedAssetTax(input = {}) {
  return computeNonFixedTax(input);
}

/** Estimates foreign-investment gains without applying unverified rules. */
export function computeForeignInvestmentTax(input = {}) {
  return computeNonFixedTax(input);
}

/** Calculates specified fees while skipping embedded fees already in product value. */
export function computeFees(fees = [], baseMinor, currencyExponent) {
  const warnings = [];
  if (
    !Array.isArray(fees) ||
    !amount(baseMinor) ||
    baseMinor < 0 ||
    !Number.isInteger(currencyExponent) ||
    currencyExponent < 0 ||
    currencyExponent > 12
  ) {
    return {
      unavailable: true,
      fees: [],
      totalMinor: 0,
      warnings: ['Fees, baseMinor, or currencyExponent are invalid.'],
    };
  }
  const seen = new Set();
  const results = [];
  let total = 0n;
  for (const [index, fee] of fees.entries()) {
    const id = fee?.id ?? `fee-${index}`;
    if (seen.has(id)) {
      warnings.push(`Fee ${id} was already applied and was skipped.`);
      continue;
    }
    seen.add(id);
    if (fee?.embedded && fee.productValueIncludesEmbeddedFees) {
      warnings.push(
        `Embedded fee ${id} was skipped because product value includes it.`,
      );
      results.push({ id, amountMinor: 0, skipped: true });
      continue;
    }
    let feeMinor;
    if (fee?.type === 'fixed') {
      if (!['gross', 'net', 'principal', 'base'].includes(fee.timing)) {
        warnings.push(`Fee ${id} requires an explicit timing.`);
        continue;
      }
      feeMinor = fee.amountMinor;
      if (!amount(feeMinor) || feeMinor < 0) {
        warnings.push(`Fee ${id} has an invalid fixed amount.`);
        continue;
      }
    } else if (fee?.type === 'percentage') {
      if (
        !['gross', 'net', 'principal', 'base'].includes(fee.timing) ||
        fee.base !== 'provided'
      ) {
        warnings.push(
          `Fee ${id} requires an explicit provided base and timing.`,
        );
        continue;
      }
      const value = applyRate(baseMinor, fee.rate);
      if (value === null) {
        warnings.push(`Fee ${id} has an invalid percentage rate.`);
        continue;
      }
      feeMinor = value;
    } else {
      warnings.push(`Fee ${id} has an unsupported fee type.`);
      continue;
    }
    total += BigInt(feeMinor);
    try {
      results.push({
        id,
        amountMinor: asSafeNumber(BigInt(feeMinor)),
        timing: fee.timing ?? 'once',
      });
    } catch {
      return {
        unavailable: true,
        fees: results,
        totalMinor: null,
        warnings: [...warnings, 'Fee total exceeds the safe integer range.'],
      };
    }
  }
  try {
    return {
      unavailable: false,
      fees: results,
      totalMinor: asSafeNumber(total),
      currencyExponent,
      warnings,
    };
  } catch {
    return {
      unavailable: true,
      fees: results,
      totalMinor: null,
      currencyExponent,
      warnings: [...warnings, 'Fee total exceeds the safe integer range.'],
    };
  }
}
