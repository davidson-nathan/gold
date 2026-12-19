import express from 'express';
import {
  copyPreviousBudgets,
  listBudgets,
  moveBudgetAmount,
  replaceBudgets,
} from '../services/budgets.js';

/** Builds the router for the budgets resource. */
export function createBudgetsRouter({ store, now = () => new Date() }) {
  const router = express.Router();

  router.get('/budgets', (req, res) => {
    res.status(200).json(listBudgets({ store, now }, req.query));
  });

  router.put('/budgets/:month', async (req, res) => {
    res
      .status(200)
      .json(await replaceBudgets({ store, now }, req.params.month, req.body));
  });

  router.post('/budgets/:month/copy-previous', async (req, res) => {
    res
      .status(201)
      .json(await copyPreviousBudgets({ store, now }, req.params.month));
  });

  router.post('/budgets/:month/move', async (req, res) => {
    res
      .status(200)
      .json(await moveBudgetAmount({ store, now }, req.params.month, req.body));
  });

  return router;
}
