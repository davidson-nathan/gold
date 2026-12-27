import express from 'express';
import {
  listCustomReports,
  previewCustomReport,
  drillCustomReport,
  exportCustomReport,
  saveCustomReport,
  duplicateCustomReport,
  deleteCustomReport,
} from '../services/custom-reports.js';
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

  router.get('/reports/builder', (req, res) =>
    res.json(listCustomReports({ store })),
  );
  router.post('/reports/builder/preview', (req, res) =>
    res.json(previewCustomReport({ store, now }, req.body)),
  );
  router.post('/reports/builder/drill', (req, res) =>
    res.json(drillCustomReport({ store, now }, req.body)),
  );
  router.post('/reports/builder/csv', (req, res) =>
    res.json(exportCustomReport({ store, now }, req.body)),
  );
  router.post('/reports/builder', async (req, res) =>
    res.status(201).json(await saveCustomReport({ store, now }, req.body)),
  );
  router.put('/reports/builder/:id', async (req, res) =>
    res.json(await saveCustomReport({ store, now }, req.body, req.params.id)),
  );
  router.post('/reports/builder/:id/duplicate', async (req, res) =>
    res
      .status(201)
      .json(await duplicateCustomReport({ store, now }, req.params.id)),
  );
  router.delete('/reports/builder/:id', async (req, res) =>
    res.json(await deleteCustomReport({ store }, req.params.id)),
  );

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
