import express from 'express';
import { createAccountsRouter } from './accounts.js';
import { createBusinessRouter } from './business.js';
import { createBooksRouter } from './books.js';
import { createBudgetsRouter } from './budgets.js';
import { createCategorizationRouter } from './categorization.js';
import { createCreditRouter } from './credit.js';
import { createCreditInstallmentsRouter } from './credit-installments.js';
import { createDashboardRouter } from './dashboard.js';
import { createDebitsRouter } from './debits.js';
import { createDebtGoalsRouter } from './debt-goals.js';
import { createExportRouter } from './export.js';
import { createForecastRouter } from './forecast.js';
import { createScenarioRouter } from './financial-scenarios.js';
import { createGoalsRouter } from './goals.js';
import { createIncomeRouter } from './income.js';
import { createInvestmentsRouter } from './investments.js';
import { createMetaRouter } from './meta.js';
import { createMonthlyPlanRouter } from './monthly-plan.js';
import { createPricesRouter } from './prices.js';
import { createRecurringRouter } from './recurring.js';
import { createReportsRouter } from './reports.js';
import { createReferenceDataRouter } from './reference-data.js';
import { createSamplesRouter } from './samples.js';
import { createSearchRouter } from './search.js';
import { createTransactionsRouter } from './transactions.js';

const ROUTE_FACTORIES = Object.freeze([
  createBooksRouter,
  createBusinessRouter,
  createMetaRouter,
  createMonthlyPlanRouter,
  createAccountsRouter,
  createBudgetsRouter,
  createCategorizationRouter,
  createCreditRouter,
  createCreditInstallmentsRouter,
  createDashboardRouter,
  createDebitsRouter,
  createDebtGoalsRouter,
  createExportRouter,
  createForecastRouter,
  createScenarioRouter,
  createGoalsRouter,
  createIncomeRouter,
  createInvestmentsRouter,
  createPricesRouter,
  createReferenceDataRouter,
  createRecurringRouter,
  createReportsRouter,
  createSamplesRouter,
  createSearchRouter,
  createTransactionsRouter,
]);

/**
 * Mounts every resource router on the given Express router. Each factory
 * receives the shared route context (store and clock).
 */
export function mountRoutes(target = express.Router(), ctx = {}) {
  for (const createRouter of ROUTE_FACTORIES) {
    target.use(createRouter(ctx));
  }
  return target;
}
