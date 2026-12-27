import { randomUUID } from 'node:crypto';
import {
  addMonths,
  diffDays,
  monthOf,
  monthRange,
  today,
} from '../domain/dates.js';
import {
  applyBuy,
  applySell,
  holdingValuation,
  portfolioSummary,
  priceForHolding,
  productTypeForHolding,
  priceAt,
  quantityAt,
} from '../domain/investments.js';
import { accountBalances } from '../domain/ledger.js';
import { initializeLotAccounting } from '../domain/investment-opening.js';
import { defaultCategories } from '../store/default-categories.js';
import {
  fxDecomposition,
  moneyWeightedReturn,
  periodEconomicGain,
  timeWeightedReturn,
} from '../domain/investment-returns.js';
import { mulRound, toBase } from '../domain/money.js';
import {
  valueBond,
  valueCdi,
  valueCoe,
  valueFixedRate,
  valueIpcaPlus,
  valueManual,
  valueMarketPrice,
  valueSelic,
} from '../domain/investment-valuation.js';
import {
  InvestmentReplayError,
  orderEvents,
  quantityUnits,
  replayHolding,
} from '../domain/investment-portfolio.js';
import { AppError, notFound } from '../errors.js';
import {
  ACTIVITY_SCHEMA,
  HOLDING_SCHEMA,
  INVESTMENT_EVENT_SCHEMA,
  INVESTMENT_VALUATION_SCHEMA,
  validateInvestmentEvent,
  validateInvestmentValuation,
  validateActivity,
  validateHolding,
  validateStore,
} from '../store/schema.js';
import { validate } from '../validation.js';

const DEFAULT_HISTORY_MONTHS = 12;
const MAX_HISTORY_MONTHS = 36;
const MAX_AS_OF_YEARS = 10;

function lastFxObservation(data, currency, date) {
  return (
    (data.fxObservations ?? [])
      .filter((item) => item.currency === currency && item.date <= date)
      .sort((a, b) => b.date.localeCompare(a.date))[0] ?? null
  );
}

function investmentAccounts(data) {
  return (data.accounts ?? []).filter(
    (account) => account.type === 'investment',
  );
}

function investmentValueAt(data, date) {
  const accounts = investmentAccounts(data);
  const balances = accountBalances(data, { upTo: date });
  const settings = settingsAt(data, date);
  let total = 0;
  let available = true;
  for (const account of accounts) {
    total += toBase(balances[account.id] ?? 0, account.currency, settings);
  }
  for (const holding of data.holdings ?? []) {
    if (
      (holding.archivedAt && holding.archivedAt <= date) ||
      !accounts.some((item) => item.id === holding.accountId)
    )
      continue;
    const quantity = quantityAt(holding, date, data.activities ?? [], data);
    if (quantity === '0') continue;
    const result = datedHolding(data, holding, date).result;
    if (!Number.isSafeInteger(result.netMinor)) {
      available = false;
      continue;
    }
    total += toBase(result.netMinor, holding.currency, settings);
  }
  return { valueMinor: available ? total : null, available };
}

function investmentExternalFlows(data, startDate, endDate) {
  const accounts = investmentAccounts(data);
  const accountById = new Map(accounts.map((account) => [account.id, account]));
  const flows = [];
  const add = (date, currency, amountMinor) => {
    if (date <= startDate || date > endDate || amountMinor === 0) return;
    flows.push({
      date,
      currency,
      nativeAmountMinor: amountMinor,
      amountMinor: toBase(amountMinor, currency, settingsAt(data, date)),
    });
  };
  for (const transaction of data.transactions ?? []) {
    if (transaction.status !== 'cleared') continue;
    const source = accountById.get(transaction.accountId);
    const target = accountById.get(transaction.toAccountId);
    if (transaction.kind === 'transfer') {
      if (!source && target)
        add(transaction.date, target.currency, transaction.toAmount);
      else if (source && !target)
        add(transaction.date, source.currency, -transaction.amount);
    }
  }
  return flows;
}

function portfolioReturns(data, asOf, valued) {
  const startMonth = addMonths(`${monthOf(asOf)}-01`, -12).slice(0, 7);
  const startDate = monthRange(startMonth).end;
  const startValue = investmentValueAt(data, startDate);
  const endValue = {
    valueMinor:
      valued.reduce((sum, item) => sum + (item.valueBase ?? 0), 0) +
      investmentAccounts(data).reduce(
        (sum, account) =>
          sum +
          toBase(
            accountBalances(data, { upTo: asOf })[account.id] ?? 0,
            account.currency,
            settingsAt(data, asOf),
          ),
        0,
      ),
    available: valued.every((item) => Number.isSafeInteger(item.valueMinor)),
  };
  const flows = investmentExternalFlows(data, startDate, asOf);
  const netFlows = flows.reduce((sum, item) => sum + item.amountMinor, 0);
  const contributions = flows.reduce(
    (sum, item) => sum + Math.max(0, item.amountMinor),
    0,
  );
  const withdrawals = flows.reduce(
    (sum, item) => sum + Math.max(0, -item.amountMinor),
    0,
  );
  const gain =
    startValue.available && endValue.available
      ? periodEconomicGain({
          startValueMinor: startValue.valueMinor,
          endValueMinor: endValue.valueMinor,
          externalContributionsMinor: contributions,
          externalWithdrawalsMinor: withdrawals,
          distributionsMinor: 0,
        })
      : null;
  const valuationDates = new Set();
  let cursor = startDate;
  while (cursor < asOf) {
    const monthEnd = monthRange(monthOf(cursor)).end;
    cursor =
      monthEnd <= cursor ? addMonths(`${monthOf(cursor)}-01`, 1) : monthEnd;
    if (cursor > asOf) break;
    valuationDates.add(cursor);
  }
  valuationDates.add(asOf);
  for (const flow of flows) valuationDates.add(flow.date);
  const valuationPoints = [...valuationDates]
    .sort()
    .map((date) => ({ date, ...investmentValueAt(data, date) }));
  const first = investmentValueAt(data, startDate);
  const valuations = [{ date: startDate, ...first }, ...valuationPoints];
  const missingValuation = valuations.find(
    (item) => !Number.isSafeInteger(item.valueMinor),
  );
  const twr = missingValuation
    ? {
        available: false,
        reason: `Portfolio valuation is unavailable at ${missingValuation.date}.`,
      }
    : timeWeightedReturn({ valuations, flows });
  const mwrFlows = [
    { date: startDate, amountMinor: -startValue.valueMinor },
    ...flows.map((flow) => ({ ...flow, amountMinor: -flow.amountMinor })),
    { date: asOf, amountMinor: endValue.valueMinor },
  ];
  const mwr =
    startValue.available && endValue.available
      ? moneyWeightedReturn({ cashFlows: mwrFlows, startDate, endDate: asOf })
      : {
          available: false,
          reason: 'A period boundary valuation is unavailable.',
        };
  return {
    period: 'last-12-months',
    startDate,
    endDate: asOf,
    boundary:
      'Investment accounts: transfers crossing the account boundary are external; income and expenses within the account are internal.',
    economicGainMinor: gain?.economicGainMinor ?? null,
    netExternalFlowsMinor: gain?.netExternalFlowsMinor ?? netFlows,
    timeWeighted: {
      available: twr.available,
      value: twr.available ? twr.returnDecimal : null,
      reason: twr.available ? null : twr.reason,
    },
    moneyWeighted: {
      available: mwr.available,
      value: mwr.available ? mwr.returnDecimal : null,
      reason: mwr.available ? null : mwr.reason,
    },
  };
}

function portfolioFxEffects(data, asOf, startDate, valued) {
  const currencies = new Set(valued.map((item) => item.currency));
  for (const account of investmentAccounts(data))
    currencies.add(account.currency);
  const items = [];
  for (const currency of currencies) {
    if (currency === data.settings.currency) continue;
    const holdingsNative = valued
      .filter((item) => item.currency === currency)
      .reduce((sum, item) => sum + (item.valueMinor ?? 0), 0);
    const cashNative = investmentAccounts(data)
      .filter((account) => account.currency === currency)
      .reduce(
        (sum, account) =>
          sum + (accountBalances(data, { upTo: asOf })[account.id] ?? 0),
        0,
      );
    const nativeValueMinor = holdingsNative + cashNative;
    const currentObservation = lastFxObservation(data, currency, asOf);
    const rate =
      currentObservation?.rate ?? data.settings.fxRates[currency] ?? null;
    const baseValueMinor =
      rate === null
        ? null
        : toBase(nativeValueMinor, currency, {
            ...data.settings,
            fxRates: { ...data.settings.fxRates, [currency]: Number(rate) },
          });
    const startObservation = lastFxObservation(data, currency, startDate);
    const endObservation = currentObservation;
    let decomposition = {
      available: false,
      reason: `Historical FX observations are unavailable for both ${startDate} and ${asOf}.`,
    };
    if (startObservation && endObservation) {
      const startNative = investmentValueAtCurrency(data, currency, startDate);
      decomposition = fxDecomposition({
        startValueLocalMinor: startNative,
        endValueLocalMinor: nativeValueMinor,
        startRate: startObservation.rate,
        endRate: endObservation.rate,
        flowsMinor: investmentExternalFlows(data, startDate, asOf)
          .filter((flow) => flow.currency === currency)
          .reduce((sum, flow) => sum + flow.nativeAmountMinor, 0),
        localCurrency: currency,
      });
    }
    items.push({
      currency,
      nativeValueMinor,
      baseValueMinor,
      rate: rate === null ? null : Number(rate),
      observationDate: currentObservation?.date ?? null,
      source: currentObservation?.source ?? (rate === null ? null : 'settings'),
      effect: decomposition,
    });
  }
  return { items };
}

function investmentValueAtCurrency(data, currency, date) {
  const settings = settingsAt(data, date);
  let total = 0;
  const balances = accountBalances(data, { upTo: date });
  for (const account of investmentAccounts(data)) {
    if (account.currency === currency) total += balances[account.id] ?? 0;
  }
  for (const holding of data.holdings ?? []) {
    if (
      (holding.archivedAt && holding.archivedAt <= date) ||
      holding.currency !== currency
    )
      continue;
    const quantity = quantityAt(holding, date, data.activities ?? [], data);
    if (quantity === '0') continue;
    const result = datedHolding(data, holding, date).result;
    if (Number.isSafeInteger(result.netMinor)) total += result.netMinor;
  }
  return total;
}

function requestedAsOf(query, now) {
  const value = queryString(query.asOf);
  const current = today(now());
  const asOf = value ?? current;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) {
    throw fieldError('Query is not valid.', 'asOf', 'Expected YYYY-MM-DD.');
  }
  try {
    diffDays(asOf, asOf);
  } catch {
    throw fieldError(
      'Query is not valid.',
      'asOf',
      'Expected a valid calendar date.',
    );
  }
  if (asOf > current) {
    throw fieldError(
      'Query is not valid.',
      'asOf',
      'Future dates are not supported.',
    );
  }
  if (diffDays(current, asOf) > MAX_AS_OF_YEARS * 366) {
    throw fieldError(
      'Query is not valid.',
      'asOf',
      'Historical dates are limited to ten years.',
    );
  }
  return asOf;
}

function termsValuation(
  data,
  holding,
  asOf,
  principalMinor = holding.terms.principalMinor,
) {
  const terms = holding.terms;
  const manual = (data.investmentValuations ?? [])
    .filter((item) => item.holdingId === holding.id && item.date <= asOf)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  if (manual) return valueManual(manual, asOf);
  const index = data.indexObservations ?? [];
  const priceEntry = priceForHolding(holding, data.prices);
  const quote = (data.investmentValuations ?? [])
    .filter((item) => item.holdingId === holding.id && item.date <= asOf)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  const context = {
    currency: holding.currency,
    quantity: holding.quantity,
  };
  const valuationTerms = { ...terms, principalMinor };
  const estimated = (result) =>
    result.basis === 'unavailable' ? result : { ...result, basis: 'estimated' };
  switch (terms.valuationMode) {
    case 'fixed-rate':
      return estimated(valueFixedRate(valuationTerms, asOf, context));
    case 'cdi':
      return estimated(valueCdi(valuationTerms, index, asOf, context));
    case 'index-plus-spread':
      return estimated(
        valueCdi(
          { ...valuationTerms, spread: terms.spread ?? '0' },
          index,
          asOf,
          context,
        ),
      );
    case 'selic':
      return estimated(valueSelic(valuationTerms, index, asOf, context));
    case 'ipca':
      return estimated(valueIpcaPlus(valuationTerms, index, asOf, context));
    case 'market-price':
      return estimated(valueMarketPrice(holding, priceEntry, asOf));
    case 'bond':
      return estimated(
        valueBond(valuationTerms, asOf, { ...context, recordedQuote: quote }),
      );
    case 'coe':
      return valueCoe(terms, data.investmentValuations ?? [], asOf);
    case 'manual':
      return {
        asOf,
        basis: 'unavailable',
        grossMinor: null,
        netMinor: null,
        accruedIncomeMinor: null,
        deductionsMinor: null,
        warnings: [
          'No dated manual valuation exists on or before the as-of date.',
        ],
        assumptions: [],
        explanation: ['A dated manual valuation is required.'],
        calculationVersion: 'fixed-income-1',
      };
    default:
      return {
        asOf,
        basis: 'unavailable',
        grossMinor: null,
        netMinor: null,
        accruedIncomeMinor: null,
        deductionsMinor: null,
        warnings: ['The valuation mode is unsupported.'],
        assumptions: [],
        explanation: [],
        calculationVersion: 'fixed-income-1',
      };
  }
}

function settingsAt(data, asOf) {
  const fxRates = { ...data.settings.fxRates };
  for (const observation of data.fxObservations ?? []) {
    if (observation.date > asOf || observation.currency === 'USD') continue;
    const latest = (data.fxObservations ?? [])
      .filter(
        (item) => item.currency === observation.currency && item.date <= asOf,
      )
      .sort((a, b) => b.date.localeCompare(a.date))[0];
    if (latest) fxRates[observation.currency] = Number(latest.rate);
  }
  return { ...data.settings, fxRates };
}

function datedHolding(data, holding, asOf) {
  if (!holding.terms) {
    const priceEntry = priceForHolding(holding, data.prices);
    const price = priceAt(priceEntry, asOf) ?? holding.avgCost;
    const events = (data.investmentEvents ?? []).filter(
      (item) => item.holdingId === holding.id,
    );
    const lots = (data.investmentLots ?? []).filter(
      (item) => item.holdingId === holding.id,
    );
    if (holding.lotAccounting || events.length > 0 || lots.length > 0) {
      const replay = replayHolding({
        holding,
        lots,
        events,
        asOf,
        prices: data.prices,
      });
      const value = mulRound(replay.remainingQuantity, price);
      return {
        result: {
          asOf,
          basis: priceAt(priceEntry, asOf) === null ? 'estimated' : 'actual',
          grossMinor: value,
          netMinor: value,
          accruedIncomeMinor: 0,
          deductionsMinor: 0,
          warnings: [],
          assumptions: [],
          explanation: [
            'Legacy price valuation is combined with investment event replay.',
          ],
          calculationVersion: 'legacy',
        },
        quantity: replay.remainingQuantity,
        cost: replay.remainingCostMinor,
        realized: replay.realizedGainMinor,
        incomeNet: replay.incomeNetMinor,
        replay,
        unrealized: value - replay.remainingCostMinor,
      };
    }
    const quantity = quantityAt(holding, asOf, data.activities ?? [], data);
    const value = mulRound(quantity, price);
    const cost = mulRound(quantity, holding.avgCost);
    return {
      result: {
        asOf,
        basis: priceAt(priceEntry, asOf) === null ? 'estimated' : 'actual',
        grossMinor: value,
        netMinor: value,
        accruedIncomeMinor: 0,
        deductionsMinor: 0,
        warnings: [],
        assumptions: [],
        explanation: ['Legacy price and quantity valuation is retained.'],
        calculationVersion: 'legacy',
      },
      quantity,
      cost,
      realized: 0,
      incomeNet: 0,
      replay: null,
    };
  }
  const events = (data.investmentEvents ?? []).filter(
    (item) => item.holdingId === holding.id,
  );
  const lots = (data.investmentLots ?? []).filter(
    (item) => item.holdingId === holding.id,
  );
  const replay = replayHolding({
    holding,
    lots,
    events,
    asOf,
    prices: data.prices,
  });
  const replayedPrincipal =
    events.length > 0 || lots.length > 0
      ? replay.remainingCostMinor
      : holding.terms.principalMinor;
  const result = termsValuation(data, holding, asOf, replayedPrincipal);
  const gross = result.grossMinor;
  return {
    result,
    quantity: replay.remainingQuantity,
    cost: replay.remainingCostMinor,
    realized: replay.realizedGainMinor,
    incomeNet: replay.incomeNetMinor,
    replay,
    unrealized: gross === null ? null : gross - replay.remainingCostMinor,
  };
}

const CREATE_HOLDING_SCHEMA = Object.freeze({
  accountId: HOLDING_SCHEMA.accountId,
  symbol: HOLDING_SCHEMA.symbol,
  name: HOLDING_SCHEMA.name,
  assetClass: HOLDING_SCHEMA.assetClass,
  quantity: HOLDING_SCHEMA.quantity,
  avgCost: HOLDING_SCHEMA.avgCost,
  since: { ...HOLDING_SCHEMA.since, required: false },
  note: HOLDING_SCHEMA.note,
  productType: HOLDING_SCHEMA.productType,
  issuer: HOLDING_SCHEMA.issuer,
  custodian: HOLDING_SCHEMA.custodian,
  institution: HOLDING_SCHEMA.institution,
  market: HOLDING_SCHEMA.market,
  identifier: HOLDING_SCHEMA.identifier,
  quoteCurrency: HOLDING_SCHEMA.quoteCurrency,
  terms: HOLDING_SCHEMA.terms,
});

const UPDATE_HOLDING_SCHEMA = Object.freeze({
  name: { ...HOLDING_SCHEMA.name, required: false },
  assetClass: { ...HOLDING_SCHEMA.assetClass, required: false },
  note: HOLDING_SCHEMA.note,
  productType: HOLDING_SCHEMA.productType,
  issuer: HOLDING_SCHEMA.issuer,
  custodian: HOLDING_SCHEMA.custodian,
  institution: HOLDING_SCHEMA.institution,
  market: HOLDING_SCHEMA.market,
  identifier: HOLDING_SCHEMA.identifier,
  quoteCurrency: HOLDING_SCHEMA.quoteCurrency,
  terms: HOLDING_SCHEMA.terms,
});

const ACTIVITY_BODY_SCHEMA = Object.freeze({
  date: { ...ACTIVITY_SCHEMA.date, required: false },
  type: ACTIVITY_SCHEMA.type,
  quantity: ACTIVITY_SCHEMA.quantity,
  price: ACTIVITY_SCHEMA.price,
  fee: { ...ACTIVITY_SCHEMA.fee, required: false },
  note: ACTIVITY_SCHEMA.note,
});

function fieldError(message, field, detailMessage) {
  return new AppError('VALIDATION_ERROR', 400, message, [
    { field, message: detailMessage },
  ]);
}

function insufficientCash() {
  return new AppError('UNPROCESSABLE', 422, 'Insufficient cash.', [
    {
      field: 'amount',
      message: 'INSUFFICIENT_CASH: the account does not have enough cash.',
    },
  ]);
}

/** Uppercases a ticker symbol before it is validated. */
function normalizeSymbol(body) {
  if (body && typeof body === 'object' && typeof body.symbol === 'string') {
    return { ...body, symbol: body.symbol.trim().toUpperCase() };
  }
  return body;
}

function findAccount(store, id) {
  const account = (store.accounts ?? []).find((item) => item.id === id);
  if (!account) {
    throw fieldError(
      'Account is not valid.',
      'accountId',
      'Account does not exist.',
    );
  }
  return account;
}

function findHolding(store, id) {
  const holding = (store.holdings ?? []).find((item) => item.id === id);
  if (!holding) {
    throw notFound('Holding not found.');
  }
  return holding;
}

function holdingView(data, holding) {
  const account = (data.accounts ?? []).find(
    (item) => item.id === holding.accountId,
  );
  const priceEntry = priceForHolding(holding, data.prices);
  return {
    ...structuredClone(holding),
    productType: productTypeForHolding(holding),
    accountName: account?.name ?? null,
    ...holdingValuation(holding, priceEntry),
  };
}

function activityView(data, activity) {
  const holding = (data.holdings ?? []).find(
    (item) => item.id === activity.holdingId,
  );
  return {
    ...structuredClone(activity),
    holdingSymbol: holding?.symbol ?? null,
    holdingName: holding?.name ?? null,
  };
}

function firstValue(value) {
  return Array.isArray(value) ? value[0] : value;
}

function queryString(value) {
  const text = firstValue(value);
  return typeof text === 'string' && text.length > 0 ? text : undefined;
}

function queryMonths(value) {
  const text = queryString(value);
  if (text === undefined) {
    return DEFAULT_HISTORY_MONTHS;
  }
  if (!/^\d+$/.test(text)) {
    throw fieldError('Query is not valid.', 'months', 'Expected an integer.');
  }
  const months = Number.parseInt(text, 10);
  if (!Number.isSafeInteger(months) || months < 1) {
    throw fieldError(
      'Query is not valid.',
      'months',
      'Expected an integer of at least 1.',
    );
  }
  return Math.min(months, MAX_HISTORY_MONTHS);
}

/** Portfolio totals and every holding, in the base currency. */
export function listPortfolio({ store, now = () => new Date() }, query = {}) {
  const data = store.data;
  const asOf = requestedAsOf(query, now);
  const asOfSettings =
    asOf === today(now()) ? data.settings : settingsAt(data, asOf);
  const activeHoldings = (data.holdings ?? []).filter(
    (holding) => !holding.archivedAt || holding.archivedAt > asOf,
  );
  const projected = activeHoldings.map((holding) => {
    const dated = datedHolding(data, holding, asOf);
    return {
      ...holding,
      quantity: dated.quantity,
      costBasisMinor: dated.cost,
      valuationMinor: dated.result.netMinor ?? undefined,
    };
  });
  const summary = portfolioSummary(
    { ...data, holdings: projected },
    asOfSettings,
  );
  const summaryById = new Map(summary.holdings.map((item) => [item.id, item]));
  const archivedSummary = portfolioSummary(
    {
      ...data,
      holdings: (data.holdings ?? []).filter(
        (holding) => holding.archivedAt && holding.archivedAt <= asOf,
      ),
    },
    data.settings,
  );
  const archivedById = new Map(
    archivedSummary.holdings.map((item) => [item.id, item]),
  );
  const valued = activeHoldings.map((holding) => {
    const dated = datedHolding(data, holding, asOf);
    const result = dated.result;
    const valueMinor = result.netMinor;
    const valueBase =
      valueMinor === null
        ? null
        : toBase(valueMinor, holding.currency, asOfSettings);
    const current = summaryById.get(holding.id);
    const maturityDate = holding.terms?.maturityDate;
    const priceDate = (priceForHolding(holding, data.prices)?.history ?? [])
      .filter((item) => item.date <= asOf)
      .sort((a, b) => b.date.localeCompare(a.date))[0]?.date;
    const valuationDate = (data.investmentValuations ?? [])
      .filter((item) => item.holdingId === holding.id && item.date <= asOf)
      .sort((a, b) => b.date.localeCompare(a.date))[0]?.date;
    return {
      ...current,
      quantity: dated.quantity,
      value: valueMinor ?? current.value,
      valueBase: valueBase ?? current.valueBase,
      valueMinor,
      costMinor: dated.cost,
      basis: result.basis,
      asOf,
      grossMinor: result.grossMinor,
      netMinor: result.netMinor,
      incomeNetMinor: dated.incomeNet ?? 0,
      remainingCostMinor: dated.cost,
      realizedGainMinor: dated.realized ?? 0,
      unrealizedGainMinor:
        dated.unrealized ??
        (valueMinor === null ? null : valueMinor - dated.cost),
      warnings: result.warnings ?? [],
      explanation: result.explanation ?? [],
      assumptions: result.assumptions ?? [],
      calculationVersion: result.calculationVersion,
      freshness:
        [priceDate, valuationDate].filter(Boolean).sort().at(-1) ?? null,
      maturityDate: maturityDate ?? null,
    };
  });
  const perCurrency = {};
  for (const item of valued) {
    const current = perCurrency[item.currency] ?? {
      valueMinor: 0,
      costMinor: 0,
      holdings: 0,
    };
    if (Number.isSafeInteger(item.netMinor))
      current.valueMinor += item.netMinor;
    current.costMinor += item.costBasis;
    current.holdings += 1;
    perCurrency[item.currency] = current;
  }
  const maturities = valued
    .filter((item) => item.maturityDate && item.maturityDate >= asOf)
    .map((item) => ({
      holdingId: item.id,
      symbol: item.symbol,
      maturityDate: item.maturityDate,
      daysRemaining: diffDays(item.maturityDate, asOf),
    }))
    .sort((a, b) => a.maturityDate.localeCompare(b.maturityDate));
  const actual = valued.filter((item) => item.basis === 'actual').length;
  const estimated = valued.filter((item) => item.basis === 'estimated').length;
  const returns = portfolioReturns(data, asOf, valued);
  return {
    ...summary,
    asOf,
    holdings: valued,
    archived: (data.holdings ?? [])
      .filter((holding) => holding.archivedAt && holding.archivedAt <= asOf)
      .map((holding) => ({
        ...archivedById.get(holding.id),
        archivedAt: holding.archivedAt,
      })),
    basisSummary: {
      actual,
      estimated,
      unavailable: valued.length - actual - estimated,
    },
    perCurrency,
    returns,
    fxEffects: portfolioFxEffects(data, asOf, returns.startDate, valued),
    upcomingMaturities: maturities,
    missingData: valued.filter(
      (item) => item.basis === 'unavailable' || item.warnings.length > 0,
    ).length,
    freshness: valued.map(({ id, symbol, freshness: date }) => ({
      holdingId: id,
      symbol,
      date,
    })),
  };
}

export function holdingDetail(
  { store, now = () => new Date() },
  id,
  query = {},
) {
  const data = store.data;
  const holding = findHolding(data, id);
  const asOf = requestedAsOf(query, now);
  const dated = datedHolding(data, holding, asOf);
  const result = dated.result;
  const account = (data.accounts ?? []).find(
    (item) => item.id === holding.accountId,
  );
  const activities = (data.activities ?? []).filter(
    (item) => item.holdingId === id && item.date <= asOf,
  );
  const valuations = (data.investmentValuations ?? []).filter(
    (item) => item.holdingId === id && item.date <= asOf,
  );
  const history = [];
  for (let offset = 11; offset >= 0; offset -= 1) {
    const month = addMonths(`${monthOf(asOf)}-01`, -offset).slice(0, 7);
    const date = monthRange(month).end < asOf ? monthRange(month).end : asOf;
    const point = datedHolding(data, holding, date);
    history.push({
      date,
      valueMinor: point.result.netMinor,
      basis: point.result.basis,
    });
  }
  const replay = dated.replay;
  return {
    ...structuredClone(holding),
    productType: productTypeForHolding(holding),
    accountName: account?.name ?? null,
    asOf,
    terms: structuredClone(holding.terms ?? null),
    lots: replay?.lots ?? [],
    events: (data.investmentEvents ?? []).filter(
      (item) => item.holdingId === id && item.date <= asOf,
    ),
    valuations,
    activities,
    income: {
      grossMinor: replay?.incomeGrossMinor ?? 0,
      withholdingMinor: replay?.incomeWithholdingMinor ?? 0,
      netMinor: replay?.incomeNetMinor ?? 0,
    },
    realizedGainMinor: dated.realized ?? 0,
    unrealizedGainMinor: dated.unrealized ?? null,
    calculation: {
      asOf: result.asOf ?? asOf,
      grossMinor: result.grossMinor ?? null,
      accruedIncomeMinor: result.accruedIncomeMinor ?? null,
      deductionsMinor: result.deductionsMinor ?? null,
      netMinor: result.netMinor ?? null,
      explanation: result.explanation ?? [],
      assumptions: result.assumptions ?? [],
      warnings: result.warnings ?? [],
      calculationVersion: result.calculationVersion,
      basis: result.basis,
    },
    history,
  };
}

/**
 * Month-end portfolio history in the base currency. Each point values the
 * holdings as of the month end: the quantity at that date and the latest
 * price history entry on or before it, falling back to the average cost.
 */
export function portfolioHistory(
  { store, now = () => new Date() },
  query = {},
) {
  const months = queryMonths(query.months);
  const data = store.data;
  const settings = data.settings;
  const currentMonth = monthOf(today(now()));
  const items = [];

  for (let offset = months - 1; offset >= 0; offset -= 1) {
    const month = addMonths(`${currentMonth}-01`, -offset).slice(0, 7);
    const { end } = monthRange(month);
    let value = 0;
    let cost = 0;
    const bases = [];

    for (const holding of data.holdings ?? []) {
      const quantity = quantityAt(holding, end, data.activities ?? [], data);
      if (quantity === '0') {
        continue;
      }
      let basis = 'actual';
      if (holding.terms) {
        const result = datedHolding(data, holding, end).result;
        if (result.netMinor === null) basis = 'unavailable';
        else {
          value += toBase(result.netMinor, holding.currency, settings);
          basis = result.basis;
        }
      } else {
        const observedPrice = priceAt(
          priceForHolding(holding, data.prices),
          end,
        );
        const price = observedPrice ?? holding.avgCost;
        if (observedPrice === null) basis = 'estimated';
        value += toBase(mulRound(quantity, price), holding.currency, settings);
      }
      bases.push(basis);
      cost += toBase(
        datedHolding(data, holding, end).cost,
        holding.currency,
        settings,
      );
    }

    items.push({
      month,
      value,
      cost,
      gain: value - cost,
      basis: bases.includes('unavailable')
        ? 'unavailable'
        : bases.includes('estimated')
          ? 'estimated'
          : 'actual',
    });
  }

  return { currency: settings.currency, months, items };
}

/** Activity ledger, newest first, optionally filtered by account or holding. */
export function listActivities({ store }, query = {}) {
  const accountId = queryString(query.accountId);
  const holdingId = queryString(query.holdingId);
  const items = (store.data.activities ?? [])
    .filter(
      (activity) =>
        (!accountId || activity.accountId === accountId) &&
        (!holdingId || activity.holdingId === holdingId),
    )
    .slice()
    .sort((left, right) => {
      if (left.date !== right.date) {
        return left.date < right.date ? 1 : -1;
      }
      const created = (left.createdAt ?? '').localeCompare(
        right.createdAt ?? '',
      );
      if (created !== 0) {
        return -created;
      }
      return (right.id ?? '').localeCompare(left.id ?? '');
    });

  return { items: items.map((activity) => activityView(store.data, activity)) };
}

/**
 * Creates a holding with an initial position on an investment account. The
 * currency is copied from the account and no cash moves. When the symbol has
 * no price entry yet, one is created at the average cost; an existing entry in
 * another currency is rejected.
 */
export async function createHolding({ store, now = () => new Date() }, body) {
  const input = validate(normalizeSymbol(body ?? {}), CREATE_HOLDING_SCHEMA);
  const timestamp = now().toISOString();
  const since = input.since ?? today(now());
  let created;

  await store.update((draft) => {
    const account = findAccount(draft, input.accountId);
    if (account.type !== 'investment') {
      throw fieldError(
        'Holding is not valid.',
        'accountId',
        'A holding requires an investment account.',
      );
    }

    const priceKey = input.market
      ? `${input.market}:${input.symbol}`
      : input.symbol;
    const existing = draft.prices[priceKey] ?? draft.prices[input.symbol];
    if (existing && existing.currency !== account.currency) {
      throw fieldError(
        'Holding is not valid.',
        'symbol',
        `Expected a ${account.currency} price entry for ${input.symbol}.`,
      );
    }
    if (!existing) {
      draft.prices[priceKey] = {
        currency: account.currency,
        price: input.avgCost,
        updatedAt: timestamp,
        source: 'manual',
        history: [{ date: since, price: input.avgCost }],
      };
    }

    created = validateHolding({
      id: randomUUID(),
      accountId: input.accountId,
      currency: account.currency,
      symbol: input.symbol,
      name: input.name,
      assetClass: input.assetClass,
      productType: input.productType,
      issuer: input.issuer,
      custodian: input.custodian,
      institution: input.institution,
      market: input.market,
      identifier: input.identifier,
      quoteCurrency: input.quoteCurrency,
      terms: input.terms,
      quantity: input.quantity,
      avgCost: input.avgCost,
      since,
      note: input.note ?? null,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    draft.holdings.push(structuredClone(created));
    initializeLotAccounting(draft, draft.holdings.at(-1));
    validateStore(draft);
  });

  return holdingView(store.data, created);
}

/** Edits the name, asset class and note of a holding. */
export async function updateHolding(
  { store, now = () => new Date() },
  id,
  body,
) {
  const changes = validate(body ?? {}, UPDATE_HOLDING_SCHEMA);
  const timestamp = now().toISOString();
  let updated;

  await store.update((draft) => {
    const current = findHolding(draft, id);
    updated = validateHolding({
      ...structuredClone(current),
      ...changes,
      updatedAt: timestamp,
    });
    const index = draft.holdings.findIndex((item) => item.id === id);
    draft.holdings[index] = structuredClone(updated);
    validateStore(draft);
  });

  return holdingView(store.data, updated);
}

const TERMS_UPDATE_SCHEMA = Object.freeze({
  terms: { ...HOLDING_SCHEMA.terms, required: false, nullable: true },
  productType: HOLDING_SCHEMA.productType,
  issuer: HOLDING_SCHEMA.issuer,
  custodian: HOLDING_SCHEMA.custodian,
  institution: HOLDING_SCHEMA.institution,
  market: HOLDING_SCHEMA.market,
  identifier: HOLDING_SCHEMA.identifier,
  quoteCurrency: HOLDING_SCHEMA.quoteCurrency,
  expectedUpdatedAt: { type: 'string', required: true },
});

function conflict(message, field = 'expectedUpdatedAt') {
  return new AppError('CONFLICT', 409, message, [{ field, message }]);
}

function termsMatchHolding(holding, terms) {
  if (!terms) return;
  const fixed = new Set([
    'fixed-rate',
    'cdi',
    'index-plus-spread',
    'selic',
    'ipca',
    'bond',
    'coe',
  ]);
  if (
    terms.valuationMode === 'market-price' &&
    (holding.assetClass === 'fixed-income' || fixed.has(terms.valuationMode))
  ) {
    throw fieldError(
      'Terms are not valid.',
      'terms.valuationMode',
      'Market-price valuation contradicts this fixed-income holding.',
    );
  }
  if (
    fixed.has(terms.valuationMode) &&
    ['stock', 'etf', 'crypto'].includes(holding.assetClass)
  ) {
    throw fieldError(
      'Terms are not valid.',
      'terms.valuationMode',
      'Fixed-income valuation contradicts this market holding.',
    );
  }
  if (terms.valuationMode === 'cdi' && terms.index && terms.index !== 'CDI') {
    throw fieldError(
      'Terms are not valid.',
      'terms.index',
      'CDI valuation requires the CDI index.',
    );
  }
  if (terms.valuationMode === 'ipca' && terms.index && terms.index !== 'IPCA') {
    throw fieldError(
      'Terms are not valid.',
      'terms.index',
      'IPCA valuation requires the IPCA index.',
    );
  }
}

export async function updateHoldingTerms(
  { store, now = () => new Date() },
  id,
  body,
) {
  const input = validate(body ?? {}, TERMS_UPDATE_SCHEMA);
  let updated;
  await store.update((draft) => {
    const current = findHolding(draft, id);
    if (current.updatedAt !== input.expectedUpdatedAt) {
      throw conflict('Holding was changed by another request.');
    }
    const { expectedUpdatedAt, ...changes } = input;
    const next = {
      ...structuredClone(current),
      ...changes,
      updatedAt: now().toISOString(),
    };
    if (Object.hasOwn(changes, 'terms') && changes.terms === null)
      delete next.terms;
    termsMatchHolding(next, next.terms);
    updated = validateHolding(next);
    draft.holdings[draft.holdings.findIndex((item) => item.id === id)] =
      structuredClone(updated);
    validateStore(draft);
  });
  return holdingView(store.data, updated);
}

const VALUATION_BODY_SCHEMA = Object.freeze({
  date: INVESTMENT_VALUATION_SCHEMA.date,
  valueMinor: INVESTMENT_VALUATION_SCHEMA.valueMinor,
  currency: INVESTMENT_VALUATION_SCHEMA.currency,
  source: INVESTMENT_VALUATION_SCHEMA.source,
  note: INVESTMENT_VALUATION_SCHEMA.note,
});

export function listHoldingValuations({ store }, id) {
  findHolding(store.data, id);
  return {
    items: store.data.investmentValuations
      .filter((item) => item.holdingId === id)
      .sort((a, b) => b.date.localeCompare(a.date)),
  };
}

export async function createHoldingValuation(
  { store, now = () => new Date() },
  id,
  body,
) {
  return writeValuation({ store, now }, id, null, body);
}
export async function updateHoldingValuation(
  { store, now = () => new Date() },
  id,
  valuationId,
  body,
) {
  return writeValuation({ store, now }, id, valuationId, body);
}
async function writeValuation({ store, now }, id, valuationId, body) {
  const input = validate(body ?? {}, VALUATION_BODY_SCHEMA);
  const timestamp = now().toISOString();
  let result;
  await store.update((draft) => {
    const holding = findHolding(draft, id);
    if (input.currency !== holding.currency)
      throw fieldError(
        'Valuation is not valid.',
        'currency',
        `Expected ${holding.currency}.`,
      );
    if (input.date > today(now()))
      throw fieldError(
        'Valuation is not valid.',
        'date',
        'Future actual valuations are not supported.',
      );
    const existing = valuationId
      ? draft.investmentValuations.find(
          (item) => item.id === valuationId && item.holdingId === id,
        )
      : null;
    if (valuationId && !existing) throw notFound('Valuation not found.');
    if (
      draft.investmentValuations.some(
        (item) =>
          item.holdingId === id &&
          item.date === input.date &&
          item.id !== valuationId,
      )
    ) {
      throw conflict('A valuation already exists for this date.', 'date');
    }
    result = validateInvestmentValuation({
      id: existing?.id ?? randomUUID(),
      holdingId: id,
      accountId: holding.accountId,
      ...input,
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp,
    });
    if (existing)
      draft.investmentValuations[draft.investmentValuations.indexOf(existing)] =
        structuredClone(result);
    else draft.investmentValuations.push(structuredClone(result));
    validateStore(draft);
  });
  const basis = valueManual(result, result.date);
  return { ...result, basis };
}
export async function deleteHoldingValuation({ store }, id, valuationId) {
  await store.update((draft) => {
    findHolding(draft, id);
    const item = draft.investmentValuations.find(
      (record) => record.id === valuationId && record.holdingId === id,
    );
    if (!item) throw notFound('Valuation not found.');
    draft.investmentValuations = draft.investmentValuations.filter(
      (record) => record.id !== valuationId,
    );
    validateStore(draft);
  });
}

const EVENT_BODY_SCHEMA = Object.freeze({
  date: INVESTMENT_EVENT_SCHEMA.date,
  type: INVESTMENT_EVENT_SCHEMA.type,
  quantity: INVESTMENT_EVENT_SCHEMA.quantity,
  priceMinor: INVESTMENT_EVENT_SCHEMA.priceMinor,
  amountMinor: INVESTMENT_EVENT_SCHEMA.amountMinor,
  feeMinor: { ...INVESTMENT_EVENT_SCHEMA.feeMinor, required: false },
  taxMinor: { ...INVESTMENT_EVENT_SCHEMA.taxMinor, required: false },
  withholdingMinor: {
    ...INVESTMENT_EVENT_SCHEMA.withholdingMinor,
    required: false,
  },
  lotId: INVESTMENT_EVENT_SCHEMA.lotId,
  replacesEventId: INVESTMENT_EVENT_SCHEMA.replacesEventId,
  activityId: INVESTMENT_EVENT_SCHEMA.activityId,
  transactionId: INVESTMENT_EVENT_SCHEMA.transactionId,
  note: INVESTMENT_EVENT_SCHEMA.note,
});

export async function createInvestmentEvent(
  { store, now = () => new Date() },
  id,
  body,
) {
  const input = validate(body ?? {}, EVENT_BODY_SCHEMA);
  let created;
  await store.update((draft) => {
    const holding = findHolding(draft, id);
    ensureOpeningLot(draft, holding, now().toISOString());
    const eventId = randomUUID();
    if (input.date > today(now()))
      throw fieldError(
        'Event is not valid.',
        'date',
        'Future events are not supported.',
      );
    if (
      input.lotId &&
      !draft.investmentLots.some(
        (lot) => lot.id === input.lotId && lot.holdingId === id,
      )
    )
      throw fieldError(
        'Event is not valid.',
        'lotId',
        'Lot does not belong to this holding.',
      );
    if (
      input.replacesEventId &&
      !draft.investmentEvents.some(
        (event) => event.id === input.replacesEventId && event.holdingId === id,
      )
    )
      throw fieldError(
        'Event is not valid.',
        'replacesEventId',
        'Event does not belong to this holding.',
      );
    for (const field of ['activityId', 'transactionId']) {
      if (!input[field]) continue;
      const set =
        field === 'activityId' ? draft.activities : draft.transactions;
      const link = set.find((item) => item.id === input[field]);
      if (!link || link.accountId !== holding.accountId)
        throw fieldError(
          'Event is not valid.',
          field,
          'Linked cash record must belong to this account.',
        );
      if (draft.investmentEvents.some((event) => event[field] === input[field]))
        throw conflict('Cash record is already linked to an event.', field);
    }
    created = validateInvestmentEvent({
      id: eventId,
      holdingId: id,
      accountId: holding.accountId,
      currency: holding.currency,
      amountMinor: input.amountMinor ?? 0,
      feeMinor: input.feeMinor ?? 0,
      taxMinor: input.taxMinor ?? 0,
      withholdingMinor: input.withholdingMinor ?? 0,
      ...input,
      createdAt: now().toISOString(),
      updatedAt: now().toISOString(),
    });
    const events = [
      ...draft.investmentEvents.filter((event) => event.holdingId === id),
      created,
    ];
    let replay;
    try {
      replay = replayHolding({
        holding,
        lots: draft.investmentLots.filter((lot) => lot.holdingId === id),
        events,
        asOf: today(now()),
        prices: draft.prices,
      });
    } catch (error) {
      if (error instanceof InvestmentReplayError)
        throw new AppError(
          'UNPROCESSABLE',
          422,
          `${error.message} Event ${eventId}.`,
          [{ field: 'eventId', eventId, message: error.message }],
        );
      throw error;
    }
    holding.quantity = replay.remainingQuantity;
    if (Number(replay.remainingQuantity) > 0) {
      holding.avgCost = Math.max(
        1,
        Math.round(
          replay.remainingCostMinor / Number(replay.remainingQuantity),
        ),
      );
      delete holding.archivedAt;
    } else {
      holding.archivedAt = today(now());
    }
    holding.updatedAt = now().toISOString();
    draft.investmentEvents.push(structuredClone(created));
    validateStore(draft);
  });
  // Investment events record position changes; linked ledger records alone move account cash.
  return {
    ...created,
    cashEffect: 'none',
    explanation:
      'This event does not move account cash. Link one same-account activity or transaction to record the cash effect once.',
  };
}

export async function redeemHolding(
  { store, now = () => new Date() },
  id,
  body = {},
) {
  const input = validate(body, {
    quantity: { ...INVESTMENT_EVENT_SCHEMA.quantity, required: false },
    priceMinor: { ...INVESTMENT_EVENT_SCHEMA.priceMinor, required: false },
    date: { ...INVESTMENT_EVENT_SCHEMA.date, required: false },
  });
  const holding = findHolding(store.data, id);
  const quantity = input.quantity ?? holding.quantity;
  const before = holdingDetail({ store, now }, id);
  const activity = await createActivity({ store, now }, id, {
    type: 'sell',
    quantity,
    price: input.priceMinor ?? holding.avgCost,
    date: input.date ?? today(now()),
    fee: 0,
  });
  const after = holdingDetail({ store, now }, id);
  return {
    event: after.events.find((event) => event.activityId === activity.id),
    realizedGainMinor: after.realizedGainMinor - before.realizedGainMinor,
    remainingQuantity: after.quantity,
    archived: Boolean(after.archivedAt),
  };
}

function ensureOpeningLot(draft, holding) {
  initializeLotAccounting(draft, holding);
}

function replayPosition(draft, holding, date) {
  try {
    return replayHolding({
      holding,
      lots: draft.investmentLots.filter((lot) => lot.holdingId === holding.id),
      events: draft.investmentEvents.filter(
        (event) => event.holdingId === holding.id,
      ),
      asOf: date,
      prices: draft.prices,
    });
  } catch (error) {
    if (error instanceof InvestmentReplayError) {
      throw new AppError('UNPROCESSABLE', 422, error.message, [
        {
          field: 'quantity',
          eventId: error.eventId,
          message: 'INSUFFICIENT_QUANTITY: ' + error.message,
        },
      ]);
    }
    throw error;
  }
}

function syncPosition(draft, holding, date, timestamp) {
  const replay = replayPosition(draft, holding, date);
  holding.quantity = replay.remainingQuantity;
  const units = quantityUnits(replay.remainingQuantity);
  if (units > 0n) {
    const average =
      (BigInt(replay.remainingCostMinor) * 100000000n + units / 2n) / units;
    holding.avgCost = Math.max(1, Number(average));
    delete holding.archivedAt;
  } else {
    const lastSale = orderEvents(
      draft.investmentEvents.filter(
        (event) =>
          event.holdingId === holding.id &&
          event.type === 'sell' &&
          event.date <= date,
      ),
    ).at(-1);
    holding.archivedAt = lastSale?.date ?? date;
  }
  holding.updatedAt = timestamp;
  return replay;
}

function checkManagedCash(draft, accountId) {
  const buys = draft.investmentEvents.filter(
    (event) =>
      event.accountId === accountId &&
      event.managedCash &&
      event.type === 'buy',
  );
  for (const date of new Set(buys.map((event) => event.date))) {
    if ((accountBalances(draft, { upTo: date })[accountId] ?? 0) < 0)
      throw insufficientCash();
  }
}

function nextSequence(draft, holdingId) {
  return (
    1 +
    Math.max(
      0,
      ...draft.investmentEvents
        .filter((event) => event.holdingId === holdingId)
        .map((event) => event.sequence ?? 0),
    )
  );
}

function checkTradeDate(date, current) {
  if (date > current)
    throw fieldError(
      'Activity is not valid.',
      'date',
      'Future actual activity is not supported.',
    );
}

// The activity is the cash record and the event is the position record.
function appendTrade(draft, holding, input, timestamp, current, extra = {}) {
  ensureOpeningLot(draft, holding);
  const date = input.date ?? current;
  checkTradeDate(date, current);
  const fee = input.fee ?? 0;
  const tradeValue = mulRound(input.quantity, input.price);
  const amount = input.type === 'buy' ? tradeValue + fee : tradeValue - fee;
  if (amount < 1)
    throw fieldError(
      'Activity is not valid.',
      'amount',
      'Net trade amount must be positive.',
    );
  if (input.type === 'buy') {
    const balances = accountBalances(draft, { upTo: date });
    if (
      (balances[holding.accountId] ?? 0) < amount ||
      (accountBalances(draft)[holding.accountId] ?? 0) < amount
    )
      throw insufficientCash();
  }
  const activity = {
    id: randomUUID(),
    holdingId: holding.id,
    accountId: holding.accountId,
    date,
    type: input.type,
    currency: holding.currency,
    quantity: input.quantity,
    price: input.price,
    fee,
    amount,
    realizedGain: input.type === 'sell' ? 0 : null,
    note: input.note ?? null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const event = {
    id: randomUUID(),
    holdingId: holding.id,
    accountId: holding.accountId,
    date,
    type: input.type,
    quantity: input.quantity,
    priceMinor: input.price,
    amountMinor: tradeValue,
    feeMinor: fee,
    taxMinor: 0,
    withholdingMinor: 0,
    currency: holding.currency,
    activityId: activity.id,
    managedCash: true,
    sequence: nextSequence(draft, holding.id),
    note: input.note ?? null,
    ...extra,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  draft.investmentEvents.push(event);
  const replay = syncPosition(draft, holding, current, timestamp);
  if (input.type === 'sell') {
    const ordered = orderEvents(
      draft.investmentEvents.filter((item) => item.holdingId === holding.id),
    );
    const index = ordered.findIndex((item) => item.id === event.id);
    const before = replayHolding({
      holding,
      lots: draft.investmentLots.filter((lot) => lot.holdingId === holding.id),
      events: ordered.slice(0, index),
      asOf: date,
    });
    const after = replayHolding({
      holding,
      lots: draft.investmentLots.filter((lot) => lot.holdingId === holding.id),
      events: ordered.slice(0, index + 1),
      asOf: date,
    });
    activity.realizedGain = after.realizedGainMinor - before.realizedGainMinor;
  }
  draft.activities.push(validateActivity(activity));
  return { activity, event, replay };
}

/** Deletes a holding that no activity references. */
export async function deleteHolding({ store }, id) {
  await store.update((draft) => {
    findHolding(draft, id);
    const dependencies = [
      ['activities', draft.activities ?? []],
      [
        'investmentLots',
        (draft.investmentLots ?? []).filter((lot) => lot.origin !== 'opening'),
      ],
      ['investmentEvents', draft.investmentEvents ?? []],
      ['investmentValuations', draft.investmentValuations ?? []],
    ]
      .map(([field, records]) => ({
        field,
        count: records.filter((item) => item.holdingId === id).length,
      }))
      .filter((item) => item.count > 0);
    if (dependencies.length > 0) {
      throw new AppError('IN_USE', 409, 'Holding is in use.', [
        ...dependencies.map(({ field, count }) => ({
          field,
          count,
          message: `Referenced by ${count} investment record(s).`,
        })),
      ]);
    }
    draft.investmentLots = draft.investmentLots.filter(
      (lot) => lot.holdingId !== id,
    );
    draft.holdings = draft.holdings.filter((item) => item.id !== id);
    validateStore(draft);
  });
}

/** Records a trade and its FIFO event in one store update. */
export async function createActivity(
  { store, now = () => new Date() },
  holdingId,
  body,
) {
  const input = validate(body ?? {}, ACTIVITY_BODY_SCHEMA);
  const timestamp = now().toISOString();
  let created;
  await store.update((draft) => {
    const holding = findHolding(draft, holdingId);
    created = appendTrade(
      draft,
      holding,
      input,
      timestamp,
      today(now()),
    ).activity;
    refreshTradeGains(draft, holding, today(now()));
    checkManagedCash(draft, holding.accountId);
    validateStore(draft);
  });
  return activityView(store.data, created);
}

const DIVIDEND_SCHEMA = Object.freeze({
  date: ACTIVITY_SCHEMA.date,
  amountMinor: {
    type: 'number',
    required: true,
    int: true,
    min: 1,
    check: Number.isSafeInteger,
  },
  withholdingMinor: {
    type: 'number',
    int: true,
    min: 0,
    check: Number.isSafeInteger,
  },
  reinvest: {
    type: 'object',
    schema: {
      quantity: ACTIVITY_SCHEMA.quantity,
      price: ACTIVITY_SCHEMA.price,
      fee: { ...ACTIVITY_SCHEMA.fee, required: false },
    },
  },
  note: ACTIVITY_SCHEMA.note,
});

/** Records a net income transaction and optionally buys units with its proceeds. */
export async function createDividend(
  { store, now = () => new Date() },
  id,
  body,
) {
  const input = validate(body ?? {}, DIVIDEND_SCHEMA);
  const timestamp = now().toISOString();
  const current = today(now());
  checkTradeDate(input.date, current);
  const net = input.amountMinor - (input.withholdingMinor ?? 0);
  if (net < 0)
    throw fieldError(
      'Dividend is not valid.',
      'withholdingMinor',
      'Withholding cannot exceed gross income.',
    );
  if (
    input.reinvest &&
    mulRound(input.reinvest.quantity, input.reinvest.price) +
      (input.reinvest.fee ?? 0) >
      net
  )
    throw fieldError(
      'Dividend is not valid.',
      'reinvest',
      'Reinvestment cannot exceed net income.',
    );
  let result;
  await store.update((draft) => {
    const holding = findHolding(draft, id);
    ensureOpeningLot(draft, holding);
    let transactionId = null;
    if (net > 0) {
      let category =
        draft.categories.find(
          (item) =>
            item.kind === 'income' &&
            !item.archived &&
            item.name === 'Investment income',
        ) ??
        draft.categories.find(
          (item) => item.kind === 'income' && !item.archived,
        );
      if (!category) {
        category = {
          ...defaultCategories().find(
            (item) => item.name === 'Investment income',
          ),
          id: randomUUID(),
        };
        draft.categories.push(category);
      }
      transactionId = randomUUID();
      draft.transactions.push({
        id: transactionId,
        date: input.date,
        kind: 'income',
        amount: net,
        currency: holding.currency,
        accountId: holding.accountId,
        paymentMethod: null,
        toAccountId: null,
        toAmount: null,
        toCurrency: null,
        categoryId: category.id,
        payee: holding.name,
        note: input.note ?? null,
        status: 'cleared',
        recurringId: null,
        tags: [],
        createdAt: timestamp,
        updatedAt: timestamp,
      });
    }
    const event = validateInvestmentEvent({
      id: randomUUID(),
      holdingId: id,
      accountId: holding.accountId,
      date: input.date,
      type: 'income',
      amountMinor: input.amountMinor,
      currency: holding.currency,
      feeMinor: 0,
      taxMinor: 0,
      withholdingMinor: input.withholdingMinor ?? 0,
      transactionId,
      managedCash: true,
      sequence: nextSequence(draft, id),
      note: input.note ?? null,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    draft.investmentEvents.push(event);
    let purchase = null;
    if (input.reinvest) {
      purchase = appendTrade(
        draft,
        holding,
        {
          ...input.reinvest,
          type: 'buy',
          date: input.date,
          note: input.note,
        },
        timestamp,
        current,
        { reinvestmentOfEventId: event.id },
      ).event;
    }
    syncPosition(draft, holding, current, timestamp);
    checkManagedCash(draft, holding.accountId);
    validateStore(draft);
    result = { event, purchase };
  });
  return result;
}

function managedEvent(draft, holdingId, eventId) {
  const event = draft.investmentEvents.find(
    (item) => item.id === eventId && item.holdingId === holdingId,
  );
  if (!event) throw notFound('Investment event not found.');
  if (!event.managedCash)
    throw conflict(
      'This event is managed through its original cash record.',
      'eventId',
    );
  return event;
}

function refreshTradeGains(draft, holding, date) {
  replayPosition(draft, holding, date);
  const events = orderEvents(
    draft.investmentEvents.filter((item) => item.holdingId === holding.id),
  );
  const lots = draft.investmentLots.filter(
    (item) => item.holdingId === holding.id,
  );
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    if (event.type !== 'sell' || !event.managedCash || !event.activityId)
      continue;
    const activity = draft.activities.find(
      (item) => item.id === event.activityId,
    );
    if (!activity) continue;
    const before = replayHolding({
      holding,
      lots,
      events: events.slice(0, index),
      asOf: event.date,
    });
    const after = replayHolding({
      holding,
      lots,
      events: events.slice(0, index + 1),
      asOf: event.date,
    });
    activity.realizedGain = after.realizedGainMinor - before.realizedGainMinor;
  }
  return replayPosition(draft, holding, date);
}

const MANAGED_EDIT_SCHEMA = Object.freeze({
  date: ACTIVITY_SCHEMA.date,
  quantity: { ...ACTIVITY_SCHEMA.quantity, required: false },
  price: { ...ACTIVITY_SCHEMA.price, required: false },
  fee: { ...ACTIVITY_SCHEMA.fee, required: false },
  amountMinor: {
    type: 'number',
    int: true,
    min: 1,
    check: Number.isSafeInteger,
  },
  withholdingMinor: {
    type: 'number',
    int: true,
    min: 0,
    check: Number.isSafeInteger,
  },
  note: ACTIVITY_SCHEMA.note,
});

/** Edits a managed event and its cash record, then replays the entire history. */
export async function updateManagedEvent(
  { store, now = () => new Date() },
  id,
  eventId,
  body,
) {
  const input = validate(body ?? {}, MANAGED_EDIT_SCHEMA);
  const current = today(now());
  const timestamp = now().toISOString();
  checkTradeDate(input.date, current);
  let result;
  await store.update((draft) => {
    const holding = findHolding(draft, id);
    const event = managedEvent(draft, id, eventId);
    if (!['buy', 'sell', 'income'].includes(event.type))
      throw conflict('This event cannot be edited.');
    if (event.type === 'income') {
      if (!input.amountMinor)
        throw fieldError(
          'Dividend is not valid.',
          'amountMinor',
          'Enter a gross amount.',
        );
      const withholding = input.withholdingMinor ?? 0;
      if (withholding > input.amountMinor)
        throw fieldError(
          'Dividend is not valid.',
          'withholdingMinor',
          'Withholding cannot exceed gross income.',
        );
      const net = input.amountMinor - withholding;
      const children = draft.investmentEvents.filter(
        (item) => item.reinvestmentOfEventId === event.id,
      );
      if (
        children.reduce(
          (sum, item) => sum + item.amountMinor + item.feeMinor,
          0,
        ) > net ||
        children.some((item) => item.date < input.date)
      )
        throw conflict('Update the linked reinvestment first.', 'reinvest');
      event.amountMinor = input.amountMinor;
      event.withholdingMinor = withholding;
      const tx = draft.transactions.find(
        (item) => item.id === event.transactionId,
      );
      if ((tx && net === 0) || (!tx && net > 0))
        throw conflict(
          'Delete and record the dividend again to change a zero net payment.',
        );
      if (tx)
        Object.assign(tx, {
          amount: net,
          date: input.date,
          note: input.note ?? null,
          updatedAt: timestamp,
        });
    } else {
      if (!input.quantity || !input.price)
        throw fieldError(
          'Trade is not valid.',
          'quantity',
          'Quantity and price are required.',
        );
      const activity = draft.activities.find(
        (item) => item.id === event.activityId,
      );
      if (!activity) throw conflict('The linked activity is missing.');
      const fee = input.fee ?? 0;
      const gross = mulRound(input.quantity, input.price);
      const amount = event.type === 'buy' ? gross + fee : gross - fee;
      if (amount < 1)
        throw fieldError(
          'Trade is not valid.',
          'amount',
          'Net amount must be positive.',
        );
      Object.assign(activity, {
        date: input.date,
        quantity: input.quantity,
        price: input.price,
        fee,
        amount,
        note: input.note ?? null,
        updatedAt: timestamp,
      });
      Object.assign(event, {
        quantity: input.quantity,
        priceMinor: input.price,
        feeMinor: fee,
        amountMinor: gross,
      });
      if (event.reinvestmentOfEventId) {
        const parent = draft.investmentEvents.find(
          (item) => item.id === event.reinvestmentOfEventId,
        );
        const siblings = draft.investmentEvents.filter(
          (item) =>
            item.reinvestmentOfEventId === parent.id && item.id !== event.id,
        );
        if (
          input.date < parent.date ||
          amount +
            siblings.reduce(
              (sum, item) => sum + item.amountMinor + item.feeMinor,
              0,
            ) >
            parent.amountMinor - parent.withholdingMinor
        )
          throw conflict(
            'Reinvestment exceeds available dividend proceeds.',
            'reinvest',
          );
      }
    }
    Object.assign(event, {
      date: input.date,
      note: input.note ?? null,
      updatedAt: timestamp,
    });
    refreshTradeGains(draft, holding, current);
    syncPosition(draft, holding, current, timestamp);
    checkManagedCash(draft, holding.accountId);
    validateStore(draft);
    result = structuredClone(event);
  });
  return result;
}

/** Removes a managed event and its cash record, including linked reinvestments. */
export async function deleteManagedEvent(
  { store, now = () => new Date() },
  id,
  eventId,
) {
  await store.update((draft) => {
    const holding = findHolding(draft, id);
    const event = managedEvent(draft, id, eventId);
    const removed = [
      event,
      ...draft.investmentEvents.filter(
        (item) => item.reinvestmentOfEventId === event.id,
      ),
    ];
    const ids = new Set(removed.map((item) => item.id));
    if (
      draft.investmentEvents.some(
        (item) => !ids.has(item.id) && ids.has(item.replacesEventId),
      )
    )
      throw conflict('A correction references this event.');
    draft.investmentEvents = draft.investmentEvents.filter(
      (item) => !ids.has(item.id),
    );
    const activityIds = new Set(
      removed.filter((item) => item.managedCash).map((item) => item.activityId),
    );
    const transactionIds = new Set(
      removed
        .filter((item) => item.managedCash)
        .map((item) => item.transactionId),
    );
    draft.activities = draft.activities.filter(
      (item) => !activityIds.has(item.id),
    );
    draft.transactions = draft.transactions.filter(
      (item) => !transactionIds.has(item.id),
    );
    refreshTradeGains(draft, holding, today(now()));
    syncPosition(draft, holding, today(now()), now().toISOString());
    checkManagedCash(draft, holding.accountId);
    validateStore(draft);
  });
}
