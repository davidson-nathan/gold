import express from 'express';
import {
  budgetsCsv,
  contributionsCsv,
  goalsCsv,
  transactionsCsv,
} from '../services/export.js';

export function createExportRouter({ store, now = () => new Date() }) {
  const router = express.Router();

  router.get('/export/transactions.csv', (req, res) => {
    res.status(200).json(transactionsCsv(store, req.query, now));
  });

  router.get('/export/budgets.csv', (_req, res) => {
    res.status(200).json(budgetsCsv(store, now));
  });

  router.get('/export/goals.csv', (_req, res) => {
    res.status(200).json(goalsCsv(store, now));
  });

  router.get('/export/contributions.csv', (_req, res) => {
    res.status(200).json(contributionsCsv(store, now));
  });

  return router;
}
