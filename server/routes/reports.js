import express from 'express';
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
