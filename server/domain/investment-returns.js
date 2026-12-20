import { currencyExponent } from './money.js';
import { diffDays, toDayNumber } from './dates.js';

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const RATE_SCALE = 1_000_000n;
const IRR_TOLERANCE = 1e-12;
const IRR_MAX_ITERATIONS = 256;

function assertMinor(value, field) {
  if (!Number.isSafeInteger(value)) {
    throw new TypeError(
      `${field} must be a safe integer number of minor units.`,
    );
  }
}

function safeNumber(value, field) {
  if (value > MAX_SAFE || value < -MAX_SAFE) {
    throw new RangeError(`${field} exceeds the safe integer range.`);
  }
  return Number(value);
}

function roundedDivision(numerator, denominator) {
  const negative = numerator < 0n;
  const absolute = negative ? -numerator : numerator;
  const quotient = absolute / denominator;
  const remainder = absolute % denominator;
  const rounded = quotient + (remainder * 2n >= denominator ? 1n : 0n);
  return negative ? -rounded : rounded;
}

function decimalFraction(value, field, rate = false) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new TypeError(`${field} must be a decimal string or finite number.`);
  }
  const text = String(value).trim();
  const match = /^([+-])?(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match || (typeof value === 'number' && !Number.isFinite(value))) {
    throw new TypeError(`${field} must be a plain decimal value.`);
  }
  const fraction = match[3] ?? '';
  if (rate && fraction.length > 6) {
    throw new TypeError(`${field} must have at most 6 decimal places.`);
  }
  return {
    numerator: BigInt(`${match[1] === '-' ? '-' : ''}${match[2]}${fraction}`),
    denominator: 10n ** BigInt(fraction.length),
  };
}

function unavailable(reason) {
  return { available: false, reason };
}

/**
 * Distributions are included once: reinvested distributions remain in ending
 * holdings value, while cash distributions are added separately. The caller
 * must choose one representation and never include the same distribution in
 * both places. Values are portfolio-boundary values.
 */
export function periodEconomicGain({
  startValueMinor,
  endValueMinor,
  externalContributionsMinor,
  externalWithdrawalsMinor,
  distributionsMinor,
}) {
  for (const [field, value] of Object.entries({
    startValueMinor,
    endValueMinor,
    externalContributionsMinor,
    externalWithdrawalsMinor,
    distributionsMinor,
  })) {
    assertMinor(value, field);
  }
  const netExternalFlowsMinor =
    BigInt(externalContributionsMinor) - BigInt(externalWithdrawalsMinor);
  safeNumber(
    BigInt(startValueMinor) + netExternalFlowsMinor,
    'intermediateValueMinor',
  );
  const distribution = BigInt(distributionsMinor);
  const economicGainMinor =
    BigInt(endValueMinor) -
    BigInt(startValueMinor) -
    netExternalFlowsMinor +
    distribution;
  const gain = safeNumber(economicGainMinor, 'economicGainMinor');
  return {
    economicGainMinor: gain,
    netExternalFlowsMinor: safeNumber(
      netExternalFlowsMinor,
      'netExternalFlowsMinor',
    ),
    boundary: 'portfolio',
    periodGainMinor: gain,
    warnings: [
      'Reinvested distributions are already included in ending value; set distributionsMinor to zero for them. Cash distributions are added separately.',
    ],
  };
}

/**
 * Flow valuations are post-flow boundary values. Calendar dates are explicit;
 * every flow date must have a valuation so returns are never interpolated.
 */
export function timeWeightedReturn({ valuations, flows }) {
  if (
    !Array.isArray(valuations) ||
    !Array.isArray(flows) ||
    valuations.length < 2
  ) {
    return unavailable(
      'At least two dated valuations and a flow list are required.',
    );
  }
  const values = new Map();
  for (const item of valuations) {
    if (!item || !Number.isSafeInteger(item.valueMinor)) {
      return unavailable('Every valuation must contain an integer valueMinor.');
    }
    toDayNumber(item.date);
    if (values.has(item.date))
      return unavailable(`Duplicate valuation date: ${item.date}.`);
    values.set(item.date, item.valueMinor);
  }
  const ordered = [...valuations].sort((a, b) => a.date.localeCompare(b.date));
  const flowByDate = new Map();
  for (const flow of flows) {
    if (!flow || !Number.isSafeInteger(flow.amountMinor)) {
      return unavailable('Every flow must contain an integer amountMinor.');
    }
    toDayNumber(flow.date);
    flowByDate.set(
      flow.date,
      (flowByDate.get(flow.date) ?? 0) + flow.amountMinor,
    );
    if (!Number.isSafeInteger(flowByDate.get(flow.date))) {
      return unavailable('Flows on a boundary exceed the safe integer range.');
    }
    if (flow.date <= ordered[0].date || flow.date > ordered.at(-1).date) {
      return unavailable(
        `Flow date ${flow.date} is outside the valuation period.`,
      );
    }
  }
  for (const date of flowByDate.keys()) {
    if (!values.has(date))
      return unavailable(`Missing valuation at flow boundary ${date}.`);
  }

  let growth = 1;
  let previous = ordered[0];
  const subperiodReturns = [];
  for (const boundary of ordered.slice(1)) {
    const start = previous.valueMinor;
    if (start <= 0)
      return unavailable(`Non-positive starting value at ${previous.date}.`);
    const flow = flowByDate.get(boundary.date) ?? 0;
    const periodReturn = (boundary.valueMinor - flow) / start - 1;
    if (!Number.isFinite(periodReturn) || periodReturn < -1) {
      return unavailable(`Invalid sub-period return ending ${boundary.date}.`);
    }
    growth *= 1 + periodReturn;
    if (!Number.isFinite(growth))
      return unavailable('Chained return is not finite.');
    subperiodReturns.push({
      startDate: previous.date,
      endDate: boundary.date,
      returnDecimal: periodReturn,
    });
    previous = boundary;
  }
  return { available: true, returnDecimal: growth - 1, subperiodReturns };
}

/**
 * Dated IRR uses actual calendar days and a 365-day exponent. Bisection stops
 * at 1e-12 absolute rate width or after 256 iterations.
 */
export function moneyWeightedReturn({ cashFlows, startDate, endDate }) {
  if (!Array.isArray(cashFlows) || cashFlows.length < 2) {
    return unavailable('At least two dated cash flows are required.');
  }
  const start = toDayNumber(startDate);
  const end = toDayNumber(endDate);
  if (end <= start)
    return unavailable('The investment period must be positive.');
  const dated = [];
  for (const flow of cashFlows) {
    if (!flow || !Number.isSafeInteger(flow.amountMinor)) {
      return unavailable(
        'Every cash flow must contain an integer amountMinor.',
      );
    }
    const day = toDayNumber(flow.date);
    if (day < start || day > end)
      return unavailable('Cash flow date is outside the investment period.');
    dated.push({ day, amountMinor: flow.amountMinor });
  }
  const hasPositive = dated.some((flow) => flow.amountMinor > 0);
  const hasNegative = dated.some((flow) => flow.amountMinor < 0);
  if (!hasPositive || !hasNegative)
    return unavailable('Cash flows have no positive and negative sign change.');

  const npv = (rate) =>
    dated.reduce((sum, flow) => {
      const years = (flow.day - start) / 365;
      return sum + flow.amountMinor / (1 + rate) ** years;
    }, 0);
  const lowLimit = -0.999999999;
  const highLimit = 1e6;
  const grid = [lowLimit];
  for (let exponent = -12; exponent <= 6; exponent += 1) {
    const magnitude = 10 ** exponent;
    grid.push(-1 + magnitude, magnitude);
  }
  grid.push(highLimit);
  const candidates = [...new Set(grid)]
    .filter((rate) => rate > -1 && rate <= highLimit)
    .sort((a, b) => a - b);
  let lower;
  let upper;
  let lowerValue;
  for (const rate of candidates) {
    const value = npv(rate);
    if (!Number.isFinite(value)) continue;
    if (value === 0) return { available: true, returnDecimal: rate };
    if (
      lowerValue !== undefined &&
      Math.sign(lowerValue) !== Math.sign(value)
    ) {
      upper = rate;
      break;
    }
    lower = rate;
    lowerValue = value;
  }
  if (upper === undefined)
    return unavailable(
      'No IRR root was bracketed in the supported rate range.',
    );
  for (let iteration = 0; iteration < IRR_MAX_ITERATIONS; iteration += 1) {
    const midpoint = (lower + upper) / 2;
    const middleValue = npv(midpoint);
    if (!Number.isFinite(middleValue))
      return unavailable('IRR calculation became non-finite.');
    if (Math.abs(upper - lower) <= IRR_TOLERANCE || middleValue === 0) {
      return { available: true, returnDecimal: midpoint };
    }
    if (Math.sign(middleValue) === Math.sign(lowerValue)) {
      lower = midpoint;
      lowerValue = middleValue;
    } else {
      upper = midpoint;
    }
  }
  return unavailable('IRR root finder did not converge within 256 iterations.');
}

/** Annualizes over 365 calendar days, not business days. */
export function annualizeReturn(returnDecimal, days) {
  if (
    !Number.isFinite(returnDecimal) ||
    !Number.isSafeInteger(days) ||
    days <= 0
  ) {
    return unavailable(
      'A finite return and a positive whole-calendar-day period are required.',
    );
  }
  if (returnDecimal <= -1)
    return unavailable('Returns at or below -100% cannot be annualized.');
  const annualized = (1 + returnDecimal) ** (365 / days) - 1;
  if (!Number.isFinite(annualized))
    return unavailable('Annualized return is undefined or non-finite.');
  return {
    available: true,
    returnDecimal: annualized,
    basis: '365-calendar-days',
  };
}

/**
 * Decomposition is reported in USD minor units. For local value change A =
 * endLocal - startLocal - flows and USD-per-local factors F = 1/rate, the
 * exact identity is A×Fstart + startLocal×(Fend-Fstart) +
 * A×(Fend-Fstart). Rates are quote per
 * USD with at most six decimals. Each exact term is converted to USD cents;
 * the cross term absorbs final-rounding residual so all reported terms sum
 * exactly to the independently rounded total, within one minor unit.
 */
export function fxDecomposition({
  startValueLocalMinor,
  endValueLocalMinor,
  startRate,
  endRate,
  flowsMinor,
  localCurrency = 'BRL',
}) {
  assertMinor(startValueLocalMinor, 'startValueLocalMinor');
  assertMinor(endValueLocalMinor, 'endValueLocalMinor');
  assertMinor(flowsMinor, 'flowsMinor');
  const exponent = currencyExponent(localCurrency);
  const start = decimalFraction(startRate, 'startRate', true);
  const end = decimalFraction(endRate, 'endRate', true);
  if (start.numerator <= 0n || end.numerator <= 0n) {
    throw new RangeError('FX rates must be greater than zero.');
  }
  const scale = 10n ** BigInt(exponent);
  const usdScale = 100n;
  if (startValueLocalMinor === 0) {
    const endingValueBaseMinor = safeNumber(
      roundedDivision(
        BigInt(endValueLocalMinor) * end.denominator * usdScale,
        scale * end.numerator,
      ),
      'endingValueBaseMinor',
    );
    const flowBaseMinor = safeNumber(
      roundedDivision(
        BigInt(flowsMinor) * end.denominator * usdScale,
        scale * end.numerator,
      ),
      'flowBaseMinor',
    );
    const totalBaseGainMinor = safeNumber(
      BigInt(endingValueBaseMinor) - BigInt(flowBaseMinor),
      'totalBaseGainMinor',
    );
    return {
      available: true,
      totalBaseGainMinor,
      assetLocalGainMinor: totalBaseGainMinor,
      fxImpactMinor: 0,
      crossTermMinor: 0,
      totalBaseReturnDecimal: null,
      returnReason:
        'A percentage return is undefined when the starting value is zero.',
      terms: {
        totalBaseGainMinor,
        assetLocalGainMinor: totalBaseGainMinor,
        fxImpactMinor: 0,
        crossTermMinor: 0,
      },
      warnings: [
        'The starting value is zero, so percentage return terms are unavailable.',
        'Flows are valued at the ending FX rate because flow dates and rates are not supplied.',
      ],
    };
  }
  if (startValueLocalMinor < 0) {
    return unavailable('A positive starting local-currency value is required.');
  }
  const localChange =
    BigInt(endValueLocalMinor) -
    BigInt(startValueLocalMinor) -
    BigInt(flowsMinor);
  const factorDeltaNumerator =
    start.numerator * end.denominator - end.numerator * start.denominator;
  const factorDeltaDenominator = start.numerator * end.numerator;
  const assetNumerator = localChange * start.denominator * usdScale;
  const assetDenominator = scale * start.numerator;
  const fxNumerator =
    BigInt(startValueLocalMinor) * factorDeltaNumerator * usdScale;
  const fxDenominator = scale * factorDeltaDenominator;
  const totalNumerator =
    BigInt(endValueLocalMinor) * end.denominator * start.numerator -
    BigInt(startValueLocalMinor) * start.denominator * end.numerator -
    BigInt(flowsMinor) * end.denominator * start.numerator;
  const totalDenominator = scale * start.numerator * end.numerator;
  const totalBaseGainMinor = safeNumber(
    roundedDivision(totalNumerator, totalDenominator),
    'totalBaseGainMinor',
  );
  const assetLocalGainMinor = safeNumber(
    roundedDivision(assetNumerator, assetDenominator),
    'assetLocalGainMinor',
  );
  const fxImpactMinor = safeNumber(
    roundedDivision(fxNumerator, fxDenominator),
    'fxImpactMinor',
  );
  const crossTermMinor =
    totalBaseGainMinor - assetLocalGainMinor - fxImpactMinor;
  safeNumber(BigInt(crossTermMinor), 'crossTermMinor');
  return {
    available: true,
    totalBaseGainMinor,
    assetLocalGainMinor,
    fxImpactMinor,
    crossTermMinor,
    totalBaseReturnDecimal:
      Number(totalBaseGainMinor) /
      Number(
        roundedDivision(
          BigInt(startValueLocalMinor) * start.denominator * usdScale,
          scale * start.numerator,
        ),
      ),
    terms: {
      totalBaseGainMinor,
      assetLocalGainMinor,
      fxImpactMinor,
      crossTermMinor,
    },
    warnings: [
      'Flows are valued at the ending FX rate because flow dates and rates are not supplied.',
    ],
  };
}
