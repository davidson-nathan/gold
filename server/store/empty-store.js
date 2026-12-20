import { defaultCategories } from './default-categories.js';

export const DEFAULT_SETTINGS = Object.freeze({
  currency: 'USD',
  locale: 'en-US',
  theme: 'system',
  accent: 'gold',
  firstDayOfWeek: 0,
  fxRates: Object.freeze({ USD: 1, BRL: 5.4, JPY: 150 }),
  onboarded: false,
  demoProfile: null,
});

/**
 * Builds a store with the default settings, the seeded categories and every
 * other collection empty.
 */
export function createEmptyStore() {
  return {
    settings: {
      ...DEFAULT_SETTINGS,
      fxRates: { ...DEFAULT_SETTINGS.fxRates },
    },
    categories: defaultCategories(),
    accounts: [],
    cardReductionPlans: [],
    transactions: [],
    recurring: [],
    budgets: [],
    categoryRules: [],
    goals: [],
    contributions: [],
    holdings: [],
    activities: [],
    investmentLots: [],
    investmentEvents: [],
    investmentValuations: [],
    indexObservations: [],
    fxObservations: [],
    prices: {},
    sampleBatches: [],
  };
}
