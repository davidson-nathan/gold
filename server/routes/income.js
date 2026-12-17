import express from 'express';
import { getIncomePlan } from '../services/income.js';

/** Builds the router for the income plan. */
export function createIncomeRouter({ store }) {
  const router = express.Router();

  router.get('/income/plan', (req, res) => {
    res.status(200).json(getIncomePlan({ store }, req.query));
  });

  return router;
}
