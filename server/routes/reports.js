import express from 'express';
import {
  getMonthlyReview,
  saveMonthlyReview,
  reopenMonthlyReview,
  setCarryover,
} from '../services/monthly-review.js';
import {
  getCashFlow,
  getHealth,
  getIncome,
  getNetWorth,
  getPerformance,
  getSpending,
  getSpendingTrend,
  listInsights,
} from '../services/reports.js';

/** Builds the router for the read-only reports and insights views. */
export function createReportsRouter({ store, now = () => new Date() }) {
  const router = express.Router();

  router.get('/reports/monthly-review', (req, res) => {
    res.json(getMonthlyReview({ store, now }, req.query.month));
  });
  router.put('/reports/monthly-review/:month/note', async (req, res) => {
    res.json(
      await saveMonthlyReview({ store, now }, req.params.month, req.body),
    );
  });
  router.post('/reports/monthly-review/:month/review', async (req, res) => {
    res.json(
      await saveMonthlyReview({ store, now }, req.params.month, req.body, true),
    );
  });
  router.post('/reports/monthly-review/:month/reopen', async (req, res) => {
    res.json(await reopenMonthlyReview({ store, now }, req.params.month));
  });
  router.put(
    '/reports/monthly-review/:month/carryover/:categoryId',
    async (req, res) => {
      res.json(
        await setCarryover(
          { store, now },
          req.params.categoryId,
          req.body,
          false,
          req.params.month,
        ),
      );
    },
  );
  router.delete(
    '/reports/monthly-review/:month/carryover/:categoryId',
    async (req, res) => {
      res.json(
        await setCarryover(
          { store, now },
          req.params.categoryId,
          null,
          true,
          req.params.month,
        ),
      );
    },
  );

  router.get('/reports/cash-flow', (req, res) => {
    res.status(200).json(getCashFlow({ store, now }, req.query));
  });

  router.get('/reports/spending', (req, res) => {
    res.status(200).json(getSpending({ store, now }, req.query));
  });

  router.get('/reports/spending/trend', (req, res) => {
    res.status(200).json(getSpendingTrend({ store, now }, req.query));
  });

  router.get('/reports/income', (req, res) => {
    res.status(200).json(getIncome({ store, now }, req.query));
  });

  router.get('/reports/net-worth', (req, res) => {
    res.status(200).json(getNetWorth({ store, now }, req.query));
  });

  router.get('/reports/performance', (req, res) => {
    res.status(200).json(getPerformance({ store, now }, req.query));
  });

  router.get('/reports/health', (req, res) => {
    res.status(200).json(getHealth({ store, now }));
  });

  router.get('/insights', (req, res) => {
    res.status(200).json(listInsights({ store, now }));
  });

  return router;
}
