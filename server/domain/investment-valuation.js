import { currencyExponent } from './money.js';
import { addDays, diffDays, fromDayNumber, toDayNumber } from './dates.js';
import {
  BR_EXCHANGE_CALENDAR_V1,
  businessDaysBetween,
  isBusinessDay,
} from './calendar.js';
import { holdingPriceKey } from './investments.js';

export const CALCULATION_VERSION = 'fixed-income-1';
const PRECISION_DIGITS = 40;
const SCALE = 10n ** BigInt(PRECISION_DIGITS);
const MAX_POWER = 100_000;
const MAX_SAFE_MINOR = BigInt(Number.MAX_SAFE_INTEGER);

const fraction = (numerator, denominator = 1n) => {
  if (denominator === 0n) throw new RangeError('Division by zero.');
  if (denominator < 0n)
    return { numerator: -numerator, denominator: -denominator };
  return { numerator, denominator };
};

function parseDecimal(value) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new TypeError('Expected a decimal string or finite number.');
  }
  const text = String(value).trim();
  const match = /^([+-])?(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) throw new TypeError('Expected a plain decimal value.');
  const digits = `${match[2]}${match[3] ?? ''}`;
  const sign = match[1] === '-' ? -1n : 1n;
  return fraction(
    sign * BigInt(digits),
    10n ** BigInt((match[3] ?? '').length),
  );
}

export const decimal = Object.freeze({
  parse: parseDecimal,
  add: (a, b) =>
    fraction(
      a.numerator * b.denominator + b.numerator * a.denominator,
      a.denominator * b.denominator,
    ),
  multiply: (a, b) =>
    fraction(a.numerator * b.numerator, a.denominator * b.denominator),
  divide: (a, b, precision = PRECISION_DIGITS) => {
    const scale = 10n ** BigInt(precision);
    return fraction(
      roundedInteger(
        a.numerator * b.denominator * scale,
        a.denominator * b.numerator,
      ),
      scale,
    );
  },
  precision: PRECISION_DIGITS,
});

function multiply(a, b) {
  return decimal.multiply(a, b);
}

function add(a, b) {
  return decimal.add(a, b);
}

function divide(a, b) {
  return fraction(a.numerator * b.denominator, a.denominator * b.numerator);
}

function powerInteger(value, exponent) {
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > MAX_POWER) {
    throw new RangeError('Integer power is outside the supported range.');
  }
  if (exponent < 0 && value.numerator === 0n)
    throw new RangeError('Zero cannot have a negative power.');
  let n = BigInt(Math.abs(exponent));
  let base = value;
  let result = fraction(1n);
  while (n > 0n) {
    if (n & 1n) result = multiply(result, base);
    n >>= 1n;
    if (n > 0n) base = multiply(base, base);
    if (
      result.numerator.toString().length > 100_000 ||
      result.denominator.toString().length > 100_000
    ) {
      throw new RangeError('Integer power exceeded the arithmetic size guard.');
    }
  }
  return exponent < 0 ? fraction(result.denominator, result.numerator) : result;
}

function integerRoot(value, degree) {
  if (value < 0n || !Number.isSafeInteger(degree) || degree < 1) {
    throw new RangeError('Invalid root arguments.');
  }
  if (value < 2n || degree === 1) return value;
  let x = 1n << BigInt(Math.ceil(value.toString(2).length / degree));
  while (true) {
    const next =
      (BigInt(degree - 1) * x + value / powerBigInt(x, degree - 1)) /
      BigInt(degree);
    if (next >= x) return x;
    x = next;
  }
}

function powerBigInt(value, exponent) {
  let result = 1n;
  for (let i = 0; i < exponent; i += 1) result *= value;
  return result;
}

function rationalPower(value, numerator, denominator) {
  if (
    !Number.isSafeInteger(numerator) ||
    !Number.isSafeInteger(denominator) ||
    denominator < 1 ||
    denominator > 10_000
  ) {
    throw new RangeError('Fractional power is outside the supported range.');
  }
  if (value.numerator < 0n && denominator % 2 === 0)
    throw new RangeError('Even root of a negative value.');
  const scaledRadicand =
    ((value.numerator < 0n ? -value.numerator : value.numerator) *
      powerBigInt(SCALE, denominator)) /
    value.denominator;
  const root = integerRoot(scaledRadicand, denominator);
  let result = fraction(root, SCALE);
  if (value.numerator < 0n) result.numerator = -result.numerator;
  return powerInteger(result, numerator);
}

function roundedInteger(numerator, denominator) {
  const negative = numerator < 0n;
  const abs = negative ? -numerator : numerator;
  const q = abs / denominator;
  const r = abs % denominator;
  const rounded = q + (r * 2n >= denominator ? 1n : 0n);
  const signed = negative ? -rounded : rounded;
  if (signed > MAX_SAFE_MINOR || signed < -MAX_SAFE_MINOR)
    throw new RangeError('Valuation exceeds safe minor-unit range.');
  return Number(signed);
}

function unavailable(asOf, message, assumptions = []) {
  return {
    asOf,
    basis: 'unavailable',
    grossMinor: null,
    accruedIncomeMinor: null,
    deductionsMinor: null,
    netMinor: null,
    warnings: [message],
    assumptions,
    explanation: [
      'No amount was fabricated because a required valuation input is unavailable.',
    ],
    calculationVersion: CALCULATION_VERSION,
  };
}

function complete(
  asOf,
  principal,
  factor,
  deductions,
  basis,
  warnings,
  assumptions,
  explanation,
) {
  const gross = roundedInteger(
    multiply(principal, factor).numerator,
    multiply(principal, factor).denominator,
  );
  const principalMinor = roundedInteger(
    principal.numerator,
    principal.denominator,
  );
  const accruedIncomeMinor = gross - principalMinor;
  const deductionsMinor = roundedInteger(
    deductions.numerator,
    deductions.denominator,
  );
  return {
    asOf,
    basis,
    grossMinor: gross,
    accruedIncomeMinor,
    deductionsMinor,
    netMinor: gross - deductionsMinor,
    warnings,
    assumptions,
    explanation: [
      ...explanation,
      'Monetary amounts were rounded half-up directly to integer minor units at final conversion.',
    ],
    calculationVersion: CALCULATION_VERSION,
  };
}

function yearFraction(start, end, convention, calendar) {
  if (end <= start) return fraction(0n);
  if (convention === '252')
    return fraction(BigInt(businessDaysBetween(start, end, calendar)), 252n);
  if (convention === '365' || convention === '360') {
    return fraction(BigInt(diffDays(end, start)), BigInt(convention));
  }
  if (convention === 'actual') {
    let current = start;
    let result = fraction(0n);
    while (current < end) {
      const year = Number(current.slice(0, 4));
      const nextYear = `${String(year + 1).padStart(4, '0')}-01-01`;
      const segmentEnd = end < nextYear ? end : nextYear;
      result = add(
        result,
        fraction(
          BigInt(diffDays(segmentEnd, current)),
          BigInt(
            (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
              ? 366
              : 365,
          ),
        ),
      );
      current = segmentEnd;
    }
    return result;
  }
  throw new TypeError('Unsupported day-count convention.');
}

function valuationDates(terms, asOf) {
  if (!terms?.applicationDate || !Number.isSafeInteger(terms.principalMinor))
    return null;
  let end = asOf;
  const assumptions = [];
  if (terms.maturityDate && end > terms.maturityDate) {
    end = terms.maturityDate;
    assumptions.push(
      'Accrual is capped at maturity because no explicit reinvestment terms were supplied.',
    );
  }
  if (end < terms.applicationDate)
    return {
      start: terms.applicationDate,
      end: terms.applicationDate,
      assumptions,
    };
  return { start: terms.applicationDate, end, assumptions };
}

function rateFactor(terms, start, end, context = {}) {
  const rate = parseDecimal(terms.annualRate);
  const onePlus = add(fraction(1n), rate);
  const convention = terms.dayCount;
  const yf = yearFraction(
    start,
    end,
    convention,
    context.calendar ?? BR_EXCHANGE_CALENDAR_V1,
  );
  if (terms.rateType === 'simple') return add(fraction(1n), multiply(rate, yf));
  if (terms.rateType !== 'compound')
    throw new TypeError('Unsupported rate type.');
  if (convention === '252') {
    const days = businessDaysBetween(
      start,
      end,
      context.calendar ?? BR_EXCHANGE_CALENDAR_V1,
    );
    return rationalPower(onePlus, days, 252);
  }
  return rationalPower(onePlus, Number(yf.numerator), Number(yf.denominator));
}

function currencyAndPrincipal(terms, context) {
  if (!Number.isSafeInteger(terms?.principalMinor) || !context?.currency)
    return null;
  currencyExponent(context.currency);
  return {
    principal: fraction(BigInt(terms.principalMinor)),
  };
}

export function valueFixedRate(terms, asOf, context = {}) {
  try {
    const base = currencyAndPrincipal(terms, context);
    const dates = valuationDates(terms, asOf);
    if (!base || !dates || terms.annualRate === undefined || !terms.dayCount) {
      return unavailable(
        asOf,
        'Principal, application date, annual rate, day count, or currency is missing.',
      );
    }
    const factor = rateFactor(terms, dates.start, dates.end, context);
    return complete(
      asOf,
      base.principal,
      factor,
      fraction(0n),
      dates.assumptions.length ? 'estimated' : 'actual',
      [],
      dates.assumptions,
      [
        `Inputs: principalMinor=${terms.principalMinor}, annual effective rate=${terms.annualRate}, dayCount=${terms.dayCount}, rateType=${terms.rateType}.`,
        `Formula: ${terms.rateType === 'simple' ? 'P × (1 + r × yearFraction)' : '(annual factor) raised to the agreed year fraction'}, with accrued income reported separately from principal.`,
      ],
    );
  } catch (error) {
    if (error.code === 'CALENDAR_OUT_OF_COVERAGE') throw error;
    return unavailable(
      asOf,
      `Fixed-rate valuation inputs are unsupported: ${error.message}`,
    );
  }
}

export function valueCdi(terms, indexObservations, asOf, context = {}) {
  try {
    const base = currencyAndPrincipal(terms, context);
    const dates = valuationDates(terms, asOf);
    if (
      !base ||
      !dates ||
      !Array.isArray(indexObservations) ||
      !terms.indexMultiplier
    ) {
      return unavailable(
        asOf,
        'Principal, application date, observations, index multiplier, or currency is missing.',
      );
    }
    const calendar = context.calendar ?? BR_EXCHANGE_CALENDAR_V1;
    const multiplier = parseDecimal(terms.indexMultiplier);
    const observations = indexObservations
      .filter((item) => item.index === terms.index && item.date <= dates.end)
      .sort((a, b) => a.date.localeCompare(b.date));
    let factor = fraction(1n);
    const warnings = [];
    let estimated = false;
    for (let day = dates.start; day < dates.end; day = addDays(day, 1)) {
      if (!isBusinessDay(day, calendar)) continue;
      let observation;
      for (const candidate of observations) {
        if (candidate.date <= day) observation = candidate;
        else break;
      }
      if (!observation) {
        warnings.push(
          `No ${terms.index} observation exists on or before business day ${day}.`,
        );
        return unavailable(asOf, warnings[0], dates.assumptions);
      }
      if (observation.source === 'estimated') estimated = true;
      const annual = parseDecimal(observation.value);
      const dailyRoot = rationalPower(add(fraction(1n), annual), 1, 252);
      const dailyRate = multiply(multiplier, add(dailyRoot, fraction(-1n)));
      factor = multiply(factor, add(fraction(1n), dailyRate));
    }
    let spreadRule = 'none';
    if (terms.spread !== undefined) {
      const spread = parseDecimal(terms.spread);
      factor = multiply(
        factor,
        rationalPower(
          add(fraction(1n), spread),
          Number(
            yearFraction(dates.start, dates.end, '252', calendar).numerator,
          ),
          252,
        ),
      );
      spreadRule = 'index factor multiplied by (1 + spread)^(businessDays/252)';
    }
    if (estimated)
      warnings.push('At least one index observation is marked estimated.');
    return complete(
      asOf,
      base.principal,
      factor,
      fraction(0n),
      estimated || dates.assumptions.length ? 'estimated' : 'actual',
      warnings,
      dates.assumptions,
      [
        `Inputs: index=${terms.index}, multiplier=${terms.indexMultiplier}, business-day annual DI observations; each day uses the latest observation on or before that day.`,
        `Formula: product of 1 + multiplier × ((1 + annualDI)^(1/252) − 1); contractual spread rule: ${spreadRule}.`,
      ],
    );
  } catch (error) {
    if (error.code === 'CALENDAR_OUT_OF_COVERAGE') throw error;
    return unavailable(
      asOf,
      `CDI valuation inputs are unsupported: ${error.message}`,
    );
  }
}

function monthKey(date) {
  return date.slice(0, 7);
}

function shiftMonth(month, amount) {
  const [year, monthNumber] = month.split('-').map(Number);
  const next = new Date(Date.UTC(year, monthNumber - 1 + amount, 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}`;
}

function effectiveMaturity(terms, asOf, assumptions) {
  if (terms.maturityDate && asOf > terms.maturityDate) {
    assumptions.push(
      'Accrual is capped at maturity because no reinvestment terms were supplied.',
    );
    return terms.maturityDate;
  }
  return asOf;
}

export function valueIpcaPlus(terms, indexObservations, asOf, context = {}) {
  try {
    const base = currencyAndPrincipal(terms, context);
    if (
      !base ||
      !terms.applicationDate ||
      !terms.annualRate ||
      !terms.dayCount ||
      !Array.isArray(indexObservations)
    )
      return unavailable(
        asOf,
        'Principal, application date, real rate, day count, IPCA observations, or currency is missing.',
      );
    const assumptions = [];
    const end = effectiveMaturity(terms, asOf, assumptions);
    const lag = context.referenceLagMonths ?? 1;
    if (!Number.isSafeInteger(lag) || lag < 0 || lag > 24)
      return unavailable(asOf, 'IPCA reference lag is unsupported.');
    const startMonth = monthKey(terms.applicationDate);
    const completedMonth = monthKey(end);
    const releaseByMonth = new Map(
      indexObservations
        .filter(
          (item) => item.index === (terms.index ?? 'IPCA') && item.date <= end,
        )
        .map((item) => [monthKey(item.date), item]),
    );
    let factor = rateFactor(
      { ...terms, rateType: terms.rateType ?? 'compound' },
      terms.applicationDate,
      end,
      context,
    );
    let month = startMonth;
    let estimated = assumptions.length > 0;
    const carry = context.carryForwardMissingIpca === true;
    let previous;
    while (month < completedMonth) {
      const referenceMonth = shiftMonth(month, -lag);
      const observation = releaseByMonth.get(referenceMonth);
      if (observation) {
        previous = observation;
        if (observation.source === 'estimated') estimated = true;
      } else if (carry && previous) {
        estimated = true;
        if (
          !assumptions.includes(
            'Missing IPCA releases were carried forward from the latest earlier observation.',
          )
        )
          assumptions.push(
            'Missing IPCA releases were carried forward from the latest earlier observation.',
          );
      } else {
        return unavailable(
          asOf,
          `No IPCA release is available for reference month ${referenceMonth}.`,
          assumptions,
        );
      }
      if (observation || (carry && previous)) {
        const value = parseDecimal((observation ?? previous).value);
        factor = multiply(
          factor,
          add(fraction(1n), divide(value, fraction(100n))),
        );
      }
      month = shiftMonth(month, 1);
    }
    return complete(
      asOf,
      base.principal,
      factor,
      fraction(0n),
      estimated ? 'estimated' : 'actual',
      [],
      assumptions,
      [
        `Inputs: real annual rate=${terms.annualRate}, IPCA monthly percentage observations, reference lag=${lag} month(s), dayCount=${terms.dayCount}.`,
        'Formula: annual real-rate factor over the contract year fraction multiplied by each completed lagged-month factor (1 + monthly IPCA percentage / 100); negative inflation is retained.',
      ],
    );
  } catch (error) {
    if (error.code === 'CALENDAR_OUT_OF_COVERAGE') throw error;
    return unavailable(
      asOf,
      `IPCA+ valuation inputs are unsupported: ${error.message}`,
    );
  }
}

export function valueSelic(terms, indexObservations, asOf, context = {}) {
  const selicTerms = {
    ...terms,
    index: terms.index ?? 'SELIC',
    indexMultiplier: terms.indexMultiplier ?? '1',
  };
  const result = valueCdi(selicTerms, indexObservations, asOf, context);
  if (result.basis === 'unavailable') return result;
  return {
    ...result,
    explanation: [
      `Inputs: applicable Selic observations are annualized rates on a 252-business-day basis; latest observation on or before each business day is used.`,
      'Formula: same daily-factor method as CDI, product of 1 + multiplier × ((1 + annual Selic)^(1/252) − 1).',
      ...result.explanation.slice(2),
    ],
  };
}

export function valueMarketPrice(holding, prices, asOf) {
  const key = holdingPriceKey(holding, prices ?? {});
  const entry = prices?.[key];
  const history = Array.isArray(entry?.history) ? entry.history : [];
  const dated = history
    .filter((item) => item.date <= asOf)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  const quantity = parseDecimal(holding.quantity);
  const price = dated?.price;
  const fallback = !Number.isSafeInteger(price);
  const unitPrice = fallback ? holding.avgCost : price;
  if (
    !Number.isSafeInteger(unitPrice) ||
    !Number.isSafeInteger(holding.avgCost)
  )
    return unavailable(
      asOf,
      'A dated market price or valid average-cost fallback is required.',
    );
  const gross = roundedInteger(
    multiply(quantity, fraction(BigInt(unitPrice))).numerator,
    multiply(quantity, fraction(BigInt(unitPrice))).denominator,
  );
  const cost = roundedInteger(
    multiply(quantity, fraction(BigInt(holding.avgCost))).numerator,
    multiply(quantity, fraction(BigInt(holding.avgCost))).denominator,
  );
  const income = (holding.incomeRecords ?? [])
    .filter((item) => item.date <= asOf)
    .reduce((sum, item) => sum + item.amountMinor, 0);
  return {
    asOf,
    basis: fallback ? 'estimated' : 'actual',
    grossMinor: gross + income,
    accruedIncomeMinor: gross - cost + income,
    deductionsMinor: 0,
    netMinor: gross + income,
    unpriced: fallback,
    warnings: fallback
      ? [
          `No price for ${key} exists on or before ${asOf}; average cost is used as a fallback.`,
        ]
      : [],
    assumptions: [],
    explanation: [
      dated
        ? `Price history entry dated ${dated.date} is used; price changes are separate from recorded distribution income.`
        : 'Average cost is used as a labeled fallback; no future price is used.',
      `Price change=${gross - cost} minor units; recorded distribution income=${income} minor units.`,
      'Recorded integer minor units are used without recalculation or rounding.',
    ],
    calculationVersion: CALCULATION_VERSION,
  };
}

function quantityFactor(value) {
  return parseDecimal(value ?? '1');
}

export function valueBond(terms, asOf, context = {}) {
  try {
    const face = terms?.principalMinor;
    const quantity = quantityFactor(terms?.quantity ?? context.quantity ?? '1');
    if (!Number.isSafeInteger(face) || !terms.maturityDate || !terms.dayCount)
      return unavailable(
        asOf,
        'Bond face value, maturity, or day-count convention is missing.',
      );
    const schedule = terms.couponSchedule;
    if (!Array.isArray(schedule))
      return unavailable(
        asOf,
        'A supported coupon payment schedule is required.',
      );
    const quote = context.recordedQuote;
    const priceBasis = terms.priceBasis ?? context.priceBasis ?? 'dirty';
    if (!['clean', 'dirty'].includes(priceBasis))
      return unavailable(asOf, 'Bond price basis must be clean or dirty.');
    let coupons = schedule
      .filter((item) => item.date <= asOf)
      .reduce((sum, item) => sum + item.amountMinor, 0);
    const paidCoupons = context.paidCouponDates ?? [];
    coupons = schedule
      .filter((item) => item.date <= asOf && !paidCoupons.includes(item.date))
      .reduce((sum, item) => sum + item.amountMinor, 0);
    const principal = multiply(fraction(BigInt(face)), quantity);
    let clean =
      quote && quote.date <= asOf
        ? fraction(BigInt(quote.valueMinor))
        : principal;
    if (quote && quote.date > asOf)
      return unavailable(
        asOf,
        'Recorded bond quote is dated after the valuation date.',
      );
    let accrued =
      quote?.accruedInterestMinor !== undefined
        ? fraction(BigInt(quote.accruedInterestMinor))
        : fraction(0n);
    if (!quote && priceBasis === 'clean' && terms.annualRate !== undefined) {
      const previousDate =
        schedule
          .filter((item) => item.date <= asOf)
          .sort((a, b) => b.date.localeCompare(a.date))[0]?.date ??
        terms.applicationDate;
      if (previousDate && asOf > previousDate) {
        const elapsed = yearFraction(
          previousDate,
          asOf,
          terms.dayCount,
          context.calendar ?? BR_EXCHANGE_CALENDAR_V1,
        );
        accrued = multiply(
          multiply(principal, parseDecimal(terms.annualRate)),
          elapsed,
        );
      }
    }
    const dirty = priceBasis === 'clean' ? add(clean, accrued) : clean;
    const gross = add(dirty, fraction(BigInt(coupons)));
    const rounded = roundedInteger(gross.numerator, gross.denominator);
    return {
      asOf,
      basis: quote ? 'actual' : 'estimated',
      grossMinor: rounded,
      accruedIncomeMinor:
        rounded - roundedInteger(principal.numerator, principal.denominator),
      deductionsMinor: 0,
      netMinor: rounded,
      warnings: [],
      assumptions: quote
        ? []
        : [
            'No recorded quote was supplied; face value is used as the clean-price estimate.',
          ],
      explanation: [
        `Price basis=${priceBasis}; clean price=${roundedInteger(clean.numerator, clean.denominator)}, accrued interest=${roundedInteger(accrued.numerator, accrued.denominator)}, dirty value=${roundedInteger(dirty.numerator, dirty.denominator)} minor units.`,
        `Unpaid scheduled coupons through ${asOf}=${coupons} minor units; coupons in paidCouponDates are excluded to prevent double counting.`,
        `Coupon rate=${terms.annualRate ?? 'not supplied'}, frequency=${terms.rateFrequency ?? 'schedule-defined'}, dayCount=${terms.dayCount}; no unsupported coupon schedule is extrapolated.`,
        'Monetary amounts were rounded half-up directly to integer minor units at final conversion.',
      ],
      calculationVersion: CALCULATION_VERSION,
    };
  } catch (error) {
    return unavailable(
      asOf,
      `Bond valuation inputs are unsupported: ${error.message}`,
    );
  }
}

export function valueCoe(terms, valuations, asOf) {
  const valid = (Array.isArray(valuations) ? valuations : [valuations])
    .filter(
      (item) => item?.date <= asOf && Number.isSafeInteger(item.valueMinor),
    )
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  if (!valid)
    return unavailable(
      asOf,
      'A dated manual COE valuation on or before the as-of date is required.',
    );
  const result = valueManual(
    { ...valid, source: valid.source ?? 'manual' },
    asOf,
  );
  const scenarios =
    terms && (terms.participation !== undefined || terms.barrier || terms.cap);
  return {
    ...result,
    basis: valid.source === 'manual' ? 'actual' : 'estimated',
    warnings: scenarios
      ? [
          'COE scenario outputs are estimates, not guaranteed returns; principal protection does not guarantee an early-sale price.',
        ]
      : [],
    explanation: [
      `Portfolio value uses dated ${valid.source ?? 'manual'} valuation only; no scenario payoff is included in portfolio value.`,
      ...(scenarios
        ? [
            `Estimated scenario terms: participation=${terms.participation ?? 'unspecified'}, barrier=${terms.barrier ?? 'unspecified'}, cap=${terms.cap ?? 'unspecified'}. These are not guaranteed outcomes.`,
          ]
        : []),
      ...result.explanation.slice(1),
    ],
  };
}

export function valueDeposit(terms, asOf, context = {}) {
  const manual = context.manualValuation;
  if (manual) return valueManual(manual, asOf);
  const result = valueFixedRate(terms, asOf, context);
  if (result.basis === 'unavailable') return result;
  const withdrawal = context.withdrawal;
  if (
    !withdrawal ||
    !terms.maturityDate ||
    withdrawal.date >= terms.maturityDate
  )
    return result;
  try {
    const base = currencyAndPrincipal(terms, context);
    const dates = valuationDates(terms, asOf);
    const factor = rateFactor(terms, dates.start, dates.end, context);
    const gross = multiply(base.principal, factor);
    const penalty = withdrawal.penalty;
    if (!penalty)
      return {
        ...result,
        warnings: [
          ...result.warnings,
          'Early withdrawal has no specified penalty; penalty was not assumed.',
        ],
      };
    let deduction;
    if (penalty.kind === 'fixed')
      deduction = fraction(BigInt(penalty.amountMinor));
    else if (penalty.kind === 'percentage')
      deduction = multiply(gross, parseDecimal(penalty.percent));
    else
      return unavailable(
        asOf,
        'Early-withdrawal penalty type or amount is unsupported.',
      );
    return complete(
      asOf,
      base.principal,
      factor,
      deduction,
      result.basis,
      result.warnings,
      result.assumptions,
      [
        ...result.explanation,
        `Early-withdrawal deduction: ${penalty.kind} penalty, applied to gross value.`,
      ],
    );
  } catch (error) {
    return unavailable(
      asOf,
      `Deposit penalty inputs are unsupported: ${error.message}`,
    );
  }
}

export function valueManual(valuation, asOf) {
  if (
    !valuation ||
    !Number.isSafeInteger(valuation.valueMinor) ||
    !valuation.date ||
    !valuation.source
  ) {
    return unavailable(
      asOf,
      'A dated manual valuation with value and source is required.',
    );
  }
  if (valuation.date > asOf)
    throw new RangeError(
      'A future valuation cannot be used for this as-of date.',
    );
  return {
    asOf,
    basis: 'actual',
    grossMinor: valuation.valueMinor,
    accruedIncomeMinor: 0,
    deductionsMinor: 0,
    netMinor: valuation.valueMinor,
    warnings: [],
    assumptions: [],
    explanation: [
      `Recorded valuation dated ${valuation.date}; source=${valuation.source}.`,
      'Recorded integer minor units are used without recalculation or rounding.',
    ],
    calculationVersion: CALCULATION_VERSION,
  };
}

export { integerRoot, powerInteger, rationalPower };
