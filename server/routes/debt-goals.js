import express from 'express';
import {
  createDebtGoal,
  deleteDebtGoal,
  getDebtGoal,
  getDebtPayoff,
  getPlanSettings,
  listDebtGoals,
  recordDebtPayment,
  reviewDebtGoals,
  updateDebtGoal,
  updatePlanSettings,
} from '../services/debt-goals.js';

export function createDebtGoalsRouter({ store, now = () => new Date() }) {
  const router = express.Router();

  router.get('/debt-goals/review', (req, res) => {
    res.status(200).json(reviewDebtGoals({ store, now }));
  });
  router.get('/debt-goals', (req, res) => {
    res.status(200).json(listDebtGoals({ store, now }));
  });
  router.post('/debt-goals', async (req, res) => {
    res.status(201).json(await createDebtGoal({ store, now }, req.body));
  });
  router.get('/debt-goals/:id/payoff', (req, res) => {
    res
      .status(200)
      .json(getDebtPayoff({ store, now }, req.params.id, req.query));
  });
  router.post('/debt-goals/:id/payments', async (req, res) => {
    res
      .status(201)
      .json(await recordDebtPayment({ store, now }, req.params.id, req.body));
  });
  router.get('/debt-goals/:id', (req, res) => {
    res.status(200).json(getDebtGoal({ store, now }, req.params.id));
  });
  router.put('/debt-goals/:id', async (req, res) => {
    res
      .status(200)
      .json(await updateDebtGoal({ store, now }, req.params.id, req.body));
  });
  router.delete('/debt-goals/:id', async (req, res) => {
    await deleteDebtGoal({ store }, req.params.id);
    res.status(204).end();
  });
  router.get('/plan/settings', (req, res) => {
    res.status(200).json(getPlanSettings({ store }));
  });
  router.put('/plan/settings', async (req, res) => {
    res.status(200).json(await updatePlanSettings({ store }, req.body));
  });

  return router;
}
