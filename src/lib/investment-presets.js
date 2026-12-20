/**
 * Editable bank and product presets for the investment registration form.
 *
 * A preset is a convenience that fills form fields with plausible starting
 * values. It is never authoritative: every field stays editable and the user
 * confirms the terms with the institution before saving. Presets carry no
 * credentials, authentication data, scraping or account access details.
 */

/**
 * Redemption labels shared by the presets. The label describes the expected
 * redemption window; maturity and liquidity restrictions stay in the preset
 * fields and notes.
 */
export const REDEMPTION_LABELS = Object.freeze({
  immediate: 'Immediate',
  daily: 'Daily',
  planned: 'Planned',
});

const CONFIRM_TERMS =
  'Terms are confirmed by the user; this preset only fills editable fields.';

/**
 * Adds the standard confirmation sentence to a preset description.
 *
 * @param {object} definition preset definition without the final sentence
 * @returns {object} preset with the confirmation sentence appended
 */
function definePreset(definition) {
  return {
    ...definition,
    description: `${definition.description} ${CONFIRM_TERMS}`,
  };
}

/**
 * Exchange-cost fee entry used by the international presets. The amount and
 * percentage stay empty so the user records the actual broker charge.
 */
function exchangeFee() {
  return {
    kind: 'exchange',
    amountMinor: null,
    percent: null,
    base: 'notional',
    timing: 'trade',
  };
}

const PRESET_LIST = [
  definePreset({
    id: 'nubank-caixinha-rdb',
    label: 'Caixinha backed by RDB',
    institution: 'Nubank',
    productType: 'rdb',
    assetClass: 'fixed-income',
    description:
      'A Caixinha linked to a bank RDB. The CDI index and multiplier are starting values, and promotional rate periods apply only from their effective dates.',
    fields: {
      valuationMode: 'cdi',
      index: 'CDI',
      indexMultiplier: '1',
      rateType: 'compound',
      dayCount: '252',
      liquidity: REDEMPTION_LABELS.immediate,
      redemptionTerms:
        'Immediate redemption while the Caixinha is available; confirm any settlement window.',
      taxMode: 'rule',
      notes:
        'The multiplier and promotional periods are editable defaults, not quoted rates.',
    },
    notes: [
      'Record each promotional-rate period with its own effective date and multiplier.',
      'Do not treat an advertised target as a guaranteed CDI return.',
    ],
  }),
  definePreset({
    id: 'nubank-caixinha-fund',
    label: 'Caixinha backed by a fund',
    institution: 'Nubank',
    productType: 'fund',
    assetClass: 'fund',
    description:
      'A Caixinha linked to an investment fund. Unit values and distributions are recorded from the fund documents.',
    fields: {
      valuationMode: 'market-price',
      underlying: 'Caixinha fund',
      liquidity: REDEMPTION_LABELS.daily,
      redemptionTerms:
        'Confirm the fund redemption window and any lock-up before recording.',
      taxMode: 'rule',
      notes: 'Record unit values and distributions as they are published.',
    },
    notes: [
      'Never infer a guaranteed CDI return from a target or advertised rate.',
      'Use the published unit value and distribution records for the fund.',
    ],
  }),
  definePreset({
    id: 'nubank-cdb',
    label: 'Nubank CDB',
    institution: 'Nubank',
    productType: 'cdb',
    assetClass: 'fixed-income',
    description:
      'A bank CDB. The index and multiplier are defaults, and the redemption window depends on the specific issue.',
    fields: {
      valuationMode: 'cdi',
      index: 'CDI',
      indexMultiplier: '1',
      rateType: 'compound',
      dayCount: '252',
      liquidity: REDEMPTION_LABELS.planned,
      redemptionTerms:
        'At maturity unless the issue offers daily liquidity; confirm the restriction.',
      taxMode: 'rule',
      notes:
        'Check the issue sheet for the multiplier, maturity and liquidity.',
    },
    notes: [
      'Redemption: planned. Confirm maturity and liquidity restrictions before saving.',
      'The CDI multiplier is editable and may change per issue.',
    ],
  }),
  definePreset({
    id: 'nubank-tesouro-selic',
    label: 'Tesouro Selic',
    institution: 'Nubank',
    productType: 'tesouro-selic',
    assetClass: 'bond',
    description:
      'A floating-rate Treasury bond tracked against the Selic rate. The default terms follow the Selic valuation mode.',
    fields: {
      valuationMode: 'selic',
      index: 'Selic',
      rateType: 'compound',
      dayCount: '252',
      liquidity: REDEMPTION_LABELS.planned,
      redemptionTerms:
        'Redemption follows the Treasury calendar; confirm maturity and liquidity.',
      taxMode: 'rule',
      notes:
        'Use the published Treasury price and the dated Selic observations.',
    },
    notes: [
      'Redemption: planned. The Treasury calendar and any fee are confirmed by the user.',
      'Record the custody fee separately when the broker charges one.',
    ],
  }),
  definePreset({
    id: 'nubank-tesouro-ipca',
    label: 'Tesouro IPCA+',
    institution: 'Nubank',
    productType: 'tesouro-ipca',
    assetClass: 'bond',
    description:
      'An inflation-linked Treasury bond. The IPCA index and spread are editable defaults.',
    fields: {
      valuationMode: 'ipca',
      index: 'IPCA',
      spread: '0',
      rateType: 'compound',
      dayCount: '252',
      liquidity: REDEMPTION_LABELS.planned,
      redemptionTerms:
        'At maturity unless the Treasury offers an early redemption window.',
      taxMode: 'rule',
      notes:
        'Confirm the real rate, spread and maturity in the Treasury sheet.',
    },
    notes: [
      'Redemption: planned. Confirm maturity and liquidity restrictions.',
      'Record the custody fee separately when the broker charges one.',
    ],
  }),
  definePreset({
    id: 'nubank-fund',
    label: 'Nu Invest fund',
    institution: 'Nu Invest',
    productType: 'fund',
    assetClass: 'fund',
    description:
      'A fund offered through Nu Invest. The preset leaves the market valuation mode and records the fund label only.',
    fields: {
      valuationMode: 'market-price',
      underlying: 'Nu Invest fund',
      liquidity: REDEMPTION_LABELS.daily,
      redemptionTerms: 'Confirm the fund redemption window and any lock-up.',
      taxMode: 'rule',
      notes: 'Use the fund unit value and distribution records.',
    },
    notes: [
      'Nu Invest is a convenience label; confirm the actual fund documents.',
      'Redemption: daily. The fund rules may add a settlement delay.',
    ],
  }),
  definePreset({
    id: 'nubank-stock',
    label: 'Nu Invest stock',
    institution: 'Nu Invest',
    productType: 'stock',
    assetClass: 'stock',
    description:
      'A listed stock held at Nu Invest. The preset uses the market-price valuation mode.',
    fields: {
      valuationMode: 'market-price',
      liquidity: REDEMPTION_LABELS.daily,
      redemptionTerms:
        'Exchange settlement applies; confirm the settlement cycle.',
      taxMode: 'rule',
      notes: 'Record the traded price and the broker fee separately.',
    },
    notes: [
      'Nu Invest is the broker label; the exchange and settlement terms are confirmed by the user.',
      'Redemption: daily on the exchange, subject to settlement.',
    ],
  }),
  definePreset({
    id: 'nubank-etf',
    label: 'Nu Invest ETF',
    institution: 'Nu Invest',
    productType: 'etf',
    assetClass: 'etf',
    description:
      'A listed exchange-traded fund held at Nu Invest. The preset uses the market-price valuation mode.',
    fields: {
      valuationMode: 'market-price',
      liquidity: REDEMPTION_LABELS.daily,
      redemptionTerms:
        'Exchange settlement applies; confirm the settlement cycle.',
      taxMode: 'rule',
      notes: 'Record the traded price and the broker fee separately.',
    },
    notes: [
      'Nu Invest is the broker label; confirm the exchange and settlement terms.',
      'Redemption: daily on the exchange, subject to settlement.',
    ],
  }),
  definePreset({
    id: 'nubank-fii',
    label: 'Nu Invest real-estate fund',
    institution: 'Nu Invest',
    productType: 'fii',
    assetClass: 'fund',
    description:
      'A listed Brazilian real-estate fund held at Nu Invest. The preset uses the market-price valuation mode.',
    fields: {
      valuationMode: 'market-price',
      liquidity: REDEMPTION_LABELS.daily,
      redemptionTerms:
        'Exchange settlement applies; confirm the settlement cycle.',
      taxMode: 'rule',
      notes: 'Record distributions and the traded price separately.',
    },
    notes: [
      'Confirm the fund documents and the exchange settlement terms.',
      'Redemption: daily on the exchange, subject to settlement.',
    ],
  }),
  definePreset({
    id: 'inter-cdb',
    label: 'Banco Inter CDB',
    institution: 'Banco Inter',
    productType: 'cdb',
    assetClass: 'fixed-income',
    description:
      'A Banco Inter CDB. The CDI index and multiplier are editable defaults.',
    fields: {
      valuationMode: 'cdi',
      index: 'CDI',
      indexMultiplier: '1',
      rateType: 'compound',
      dayCount: '252',
      liquidity: REDEMPTION_LABELS.planned,
      redemptionTerms:
        'At maturity unless the issue offers daily liquidity; confirm the restriction.',
      taxMode: 'rule',
      notes: 'Confirm the issue rate, maturity and liquidity.',
    },
    notes: [
      'Redemption: planned. Confirm maturity and liquidity restrictions.',
      'The CDI multiplier is editable and may change per issue.',
    ],
  }),
  definePreset({
    id: 'inter-lci',
    label: 'Banco Inter LCI',
    institution: 'Banco Inter',
    productType: 'lci',
    assetClass: 'fixed-income',
    description:
      'A Banco Inter real-estate letter of credit. The exempt tax mode is a default, not tax advice.',
    fields: {
      valuationMode: 'cdi',
      index: 'CDI',
      indexMultiplier: '1',
      rateType: 'compound',
      dayCount: '252',
      liquidity: REDEMPTION_LABELS.planned,
      redemptionTerms:
        'LCI issues usually have a waiting period; confirm the restriction and maturity.',
      taxMode: 'exempt',
      notes: 'Confirm the issue rate, waiting period and maturity.',
    },
    notes: [
      'Redemption: planned. Confirm maturity and liquidity restrictions.',
      'Tax treatment is confirmed by the user and the institution.',
    ],
  }),
  definePreset({
    id: 'inter-lca',
    label: 'Banco Inter LCA',
    institution: 'Banco Inter',
    productType: 'lca',
    assetClass: 'fixed-income',
    description:
      'A Banco Inter agribusiness letter of credit. The exempt tax mode is a default, not tax advice.',
    fields: {
      valuationMode: 'cdi',
      index: 'CDI',
      indexMultiplier: '1',
      rateType: 'compound',
      dayCount: '252',
      liquidity: REDEMPTION_LABELS.planned,
      redemptionTerms:
        'LCA issues usually have a waiting period; confirm the restriction and maturity.',
      taxMode: 'exempt',
      notes: 'Confirm the issue rate, waiting period and maturity.',
    },
    notes: [
      'Redemption: planned. Confirm maturity and liquidity restrictions.',
      'Tax treatment is confirmed by the user and the institution.',
    ],
  }),
  definePreset({
    id: 'inter-tesouro-ipca',
    label: 'Banco Inter Tesouro IPCA+',
    institution: 'Banco Inter',
    productType: 'tesouro-ipca',
    assetClass: 'bond',
    description:
      'An inflation-linked Treasury bond held at Banco Inter. The IPCA index and spread are editable defaults.',
    fields: {
      valuationMode: 'ipca',
      index: 'IPCA',
      spread: '0',
      rateType: 'compound',
      dayCount: '252',
      liquidity: REDEMPTION_LABELS.planned,
      redemptionTerms:
        'At maturity unless the Treasury offers an early redemption window.',
      taxMode: 'rule',
      notes:
        'Confirm the real rate, spread and maturity in the Treasury sheet.',
    },
    notes: [
      'Redemption: planned. Confirm maturity and liquidity restrictions.',
      'Record the custody fee separately when the broker charges one.',
    ],
  }),
  definePreset({
    id: 'inter-fund',
    label: 'Banco Inter fund',
    institution: 'Banco Inter',
    productType: 'fund',
    assetClass: 'fund',
    description:
      'A fund offered through Banco Inter. The preset uses the market-price valuation mode.',
    fields: {
      valuationMode: 'market-price',
      underlying: 'Banco Inter fund',
      liquidity: REDEMPTION_LABELS.daily,
      redemptionTerms: 'Confirm the fund redemption window and any lock-up.',
      taxMode: 'rule',
      notes: 'Use the fund unit value and distribution records.',
    },
    notes: [
      'Confirm the actual fund documents and administrator.',
      'Redemption: daily. The fund rules may add a settlement delay.',
    ],
  }),
  definePreset({
    id: 'inter-coe',
    label: 'Banco Inter COE',
    institution: 'Banco Inter',
    productType: 'coe',
    assetClass: 'other',
    description:
      'A structured note (COE). The preset keeps the payoff fields editable and does not assume principal protection.',
    fields: {
      valuationMode: 'coe',
      principalProtection: false,
      underlying: 'Editable underlying',
      participation: '100',
      payoutDescription:
        'Confirm the payoff formula, barriers and caps in the term sheet.',
      liquidity: REDEMPTION_LABELS.planned,
      redemptionTerms:
        'Structured notes usually lock the principal until maturity; confirm the restriction.',
      taxMode: 'rule',
      notes: 'The payoff is formula driven; record the term-sheet values.',
    },
    notes: [
      'Do not assume principal protection unless the term sheet states it.',
      'Redemption: planned. Confirm maturity and liquidity restrictions.',
    ],
  }),
  definePreset({
    id: 'inter-stock',
    label: 'Banco Inter stock',
    institution: 'Banco Inter',
    productType: 'stock',
    assetClass: 'stock',
    description:
      'A listed stock held at Banco Inter. The preset uses the market-price valuation mode.',
    fields: {
      valuationMode: 'market-price',
      liquidity: REDEMPTION_LABELS.daily,
      redemptionTerms:
        'Exchange settlement applies; confirm the settlement cycle.',
      taxMode: 'rule',
      notes: 'Record the traded price and the broker fee separately.',
    },
    notes: [
      'Confirm the exchange and settlement terms.',
      'Redemption: daily on the exchange, subject to settlement.',
    ],
  }),
  definePreset({
    id: 'inter-etf',
    label: 'Banco Inter ETF',
    institution: 'Banco Inter',
    productType: 'etf',
    assetClass: 'etf',
    description:
      'A listed exchange-traded fund held at Banco Inter. The preset uses the market-price valuation mode.',
    fields: {
      valuationMode: 'market-price',
      liquidity: REDEMPTION_LABELS.daily,
      redemptionTerms:
        'Exchange settlement applies; confirm the settlement cycle.',
      taxMode: 'rule',
      notes: 'Record the traded price and the broker fee separately.',
    },
    notes: [
      'Confirm the exchange and settlement terms.',
      'Redemption: daily on the exchange, subject to settlement.',
    ],
  }),
  definePreset({
    id: 'inter-meu-porquinho',
    label: 'Meu Porquinho (optional grouping)',
    institution: 'Banco Inter',
    productType: 'cash',
    assetClass: 'cash',
    description:
      'Cash organized under the optional Meu Porquinho grouping. The grouping is a label, not a separate product.',
    fields: {
      valuationMode: 'manual',
      liquidity: REDEMPTION_LABELS.immediate,
      redemptionTerms:
        'Confirm the withdrawal rules of the underlying account.',
      taxMode: 'none',
      notes: 'Use the grouping only to organize goal-based cash.',
    },
    notes: [
      'The Meu Porquinho grouping is optional and does not change the account terms.',
      'Transfers between your own accounts are not profit; record them as transfers.',
    ],
  }),
  definePreset({
    id: 'inter-global-cash',
    label: 'Inter Global Account USD cash',
    institution: 'Inter Global Account',
    productType: 'cash',
    assetClass: 'cash',
    description:
      'USD cash in the Inter Global Account. The preset records the account value and keeps fees and withholding in separate fields.',
    fields: {
      valuationMode: 'manual',
      liquidity: REDEMPTION_LABELS.immediate,
      redemptionTerms: 'Confirm the account withdrawal and conversion rules.',
      fees: [exchangeFee()],
      taxMode: 'manual',
      notes:
        'Record exchange costs in the fee field and withholding in the tax field.',
    },
    notes: [
      'Transfers between your own accounts are not profit; record them as transfers.',
      'Do not net exchange costs or withholding into the cash value.',
    ],
  }),
  definePreset({
    id: 'inter-global-cd',
    label: 'Inter Global Account USD CD',
    institution: 'Inter Global Account',
    productType: 'cd',
    assetClass: 'fixed-income',
    description:
      'A USD certificate of deposit in the Inter Global Account. Exchange costs and withholding use separate fields.',
    fields: {
      valuationMode: 'fixed-rate',
      rateType: 'compound',
      dayCount: 'actual',
      liquidity: REDEMPTION_LABELS.planned,
      redemptionTerms:
        'At maturity unless the provider offers early withdrawal; confirm the restriction.',
      fees: [exchangeFee()],
      taxMode: 'manual',
      notes:
        'Record exchange costs in the fee field and withholding in the tax field.',
    },
    notes: [
      'Transfers between your own accounts are not profit; record them as transfers.',
      'Redemption: planned. Confirm maturity and liquidity restrictions.',
    ],
  }),
  definePreset({
    id: 'inter-global-time-deposit',
    label: 'Inter Global Account USD time deposit',
    institution: 'Inter Global Account',
    productType: 'time-deposit',
    assetClass: 'fixed-income',
    description:
      'A USD time deposit in the Inter Global Account. Exchange costs and withholding use separate fields.',
    fields: {
      valuationMode: 'fixed-rate',
      rateType: 'compound',
      dayCount: 'actual',
      liquidity: REDEMPTION_LABELS.planned,
      redemptionTerms:
        'At maturity unless the provider offers early withdrawal; confirm the restriction.',
      fees: [exchangeFee()],
      taxMode: 'manual',
      notes:
        'Record exchange costs in the fee field and withholding in the tax field.',
    },
    notes: [
      'Transfers between your own accounts are not profit; record them as transfers.',
      'Redemption: planned. Confirm maturity and liquidity restrictions.',
    ],
  }),
  definePreset({
    id: 'inter-global-bond',
    label: 'Inter Global Account USD bond',
    institution: 'Inter Global Account',
    productType: 'bond',
    assetClass: 'bond',
    description:
      'A USD bond in the Inter Global Account. Exchange costs and withholding use separate fields.',
    fields: {
      valuationMode: 'bond',
      dayCount: 'actual',
      liquidity: REDEMPTION_LABELS.planned,
      redemptionTerms:
        'Bond settlement follows the market calendar; confirm maturity and liquidity.',
      fees: [exchangeFee()],
      taxMode: 'manual',
      notes:
        'Record exchange costs in the fee field and withholding in the tax field.',
    },
    notes: [
      'Transfers between your own accounts are not profit; record them as transfers.',
      'Confirm the bond terms and the withholding treatment with the provider.',
    ],
  }),
  definePreset({
    id: 'inter-securities-stock',
    label: 'Inter Securities USD stock',
    institution: 'Inter Securities',
    productType: 'international-stock',
    assetClass: 'stock',
    description:
      'A USD-listed stock at Inter Securities. Exchange costs and withholding use separate fields.',
    fields: {
      valuationMode: 'market-price',
      liquidity: REDEMPTION_LABELS.daily,
      redemptionTerms:
        'Exchange settlement applies; confirm the settlement cycle.',
      fees: [exchangeFee()],
      taxMode: 'manual',
      notes:
        'Record exchange costs in the fee field and withholding in the tax field.',
    },
    notes: [
      'Transfers between your own accounts are not profit; record them as transfers.',
      'Redemption: daily on the exchange, subject to settlement.',
    ],
  }),
  definePreset({
    id: 'inter-securities-etf',
    label: 'Inter Securities USD ETF',
    institution: 'Inter Securities',
    productType: 'etf',
    assetClass: 'etf',
    description:
      'A USD-listed exchange-traded fund at Inter Securities. Exchange costs and withholding use separate fields.',
    fields: {
      valuationMode: 'market-price',
      liquidity: REDEMPTION_LABELS.daily,
      redemptionTerms:
        'Exchange settlement applies; confirm the settlement cycle.',
      fees: [exchangeFee()],
      taxMode: 'manual',
      notes:
        'Record exchange costs in the fee field and withholding in the tax field.',
    },
    notes: [
      'Transfers between your own accounts are not profit; record them as transfers.',
      'Redemption: daily on the exchange, subject to settlement.',
    ],
  }),
  definePreset({
    id: 'inter-securities-reit',
    label: 'Inter Securities USD REIT',
    institution: 'Inter Securities',
    productType: 'reit',
    assetClass: 'fund',
    description:
      'A USD-listed real-estate investment trust at Inter Securities. Exchange costs and withholding use separate fields.',
    fields: {
      valuationMode: 'market-price',
      liquidity: REDEMPTION_LABELS.daily,
      redemptionTerms:
        'Exchange settlement applies; confirm the settlement cycle.',
      fees: [exchangeFee()],
      taxMode: 'manual',
      notes: 'Record distributions, exchange costs and withholding separately.',
    },
    notes: [
      'Transfers between your own accounts are not profit; record them as transfers.',
      'Confirm distribution withholding with the provider.',
    ],
  }),
  definePreset({
    id: 'inter-securities-fund',
    label: 'Inter Securities USD fund',
    institution: 'Inter Securities',
    productType: 'fund',
    assetClass: 'fund',
    description:
      'A USD fund at Inter Securities. Exchange costs and withholding use separate fields.',
    fields: {
      valuationMode: 'market-price',
      underlying: 'Inter Securities fund',
      liquidity: REDEMPTION_LABELS.daily,
      redemptionTerms: 'Confirm the fund redemption window and any lock-up.',
      fees: [exchangeFee()],
      taxMode: 'manual',
      notes:
        'Record exchange costs in the fee field and withholding in the tax field.',
    },
    notes: [
      'Transfers between your own accounts are not profit; record them as transfers.',
      'Confirm the actual fund documents and administrator.',
    ],
  }),
];

/**
 * Recursively freezes an object graph.
 *
 * @param {*} value value to freeze
 * @returns {*} the same value
 */
function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
  }
  return value;
}

/**
 * All presets in presentation order. Every entry is deeply frozen and fully
 * editable when copied into the form.
 */
export const PRESETS = deepFreeze(PRESET_LIST);

/** Preset ids in presentation order. */
export const PRESET_IDS = Object.freeze(PRESETS.map((preset) => preset.id));

function normalize(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

/**
 * Lists presets filtered by institution and product.
 *
 * The institution matches the preset institution label. The product matches
 * either the product type or the preset id, case-insensitively. Omitted
 * filters match every preset.
 *
 * @param {{ institution?: string, product?: string }} [filters] lookup filters
 * @returns {object[]} matching presets in presentation order
 */
export function listPresets({ institution, product } = {}) {
  const institutionKey = normalize(institution);
  const productKey = normalize(product);

  return PRESETS.filter((preset) => {
    if (institutionKey && normalize(preset.institution) !== institutionKey) {
      return false;
    }
    if (
      productKey &&
      normalize(preset.productType) !== productKey &&
      normalize(preset.id) !== productKey
    ) {
      return false;
    }
    return true;
  });
}
