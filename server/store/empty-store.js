import { defaultCategories } from './default-categories.js';

export const DEFAULT_SETTINGS = Object.freeze({
  bookType: 'personal',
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
    business: null,
    categories: defaultCategories(),
    accounts: [],
    cardReductionPlans: [],
    creditInstallments: [],
    debtGoals: [],
    planSettings: {
      id: 'plan-settings',
      debtStrategy: 'highest-interest',
      cashBuffer: { amount: 0, currency: 'USD' },
      plannedSavings: 0,
      plannedExtraDebt: 0,
      fundingAccountIds: [],
      goalPriority: [],
    },
    transactions: [],
    recurring: [],
    recurringDismissals: [],
    budgets: [],
    budgetCarryovers: [],
    monthlyReviews: [],
    customReports: [],
    financialScenarios: [],
    categoryRules: [],
    goals: [],
    contributions: [],
    transactionTemplates: [],
    batchReceipts: [],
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
