import express from 'express';
import {
  correctReserve,
  editReserveCycle,
  getReserve,
  settleReserve,
  skipReserve,
} from '../services/reserves.js';
import {
  addContribution,
  addWithdrawal,
  applyRoundUp,
  createGoal,
  deleteContribution,
  deleteGoal,
  getGoal,
  getRoundUp,
  listContributions,
  listGoals,
  updateGoal,
} from '../services/goals.js';

/** Builds the router for the goals resource and its contributions. */
export function createGoalsRouter({ store, now = () => new Date() }) {
  const router = express.Router();

  router.get('/goals', (req, res) => {
    res.status(200).json(listGoals({ store, now }, req.query));
  });

  router.post('/goals', async (req, res) => {
    res.status(201).json(await createGoal({ store, now }, req.body));
  });

  router.get('/goals/:id', (req, res) => {
    res.status(200).json(getGoal({ store, now }, req.params.id));
  });

  router.put('/goals/:id', async (req, res) => {
    res
      .status(200)
      .json(await updateGoal({ store, now }, req.params.id, req.body));
  });

  router.delete('/goals/:id', async (req, res) => {
    await deleteGoal({ store }, req.params.id);
    res.status(204).end();
  });

  router.get('/goals/:id/reserve', (req, res) =>
    res.json(getReserve({ store, now }, req.params.id)),
  );
  for (const [action, handler] of Object.entries({
    settle: settleReserve,
    skip: skipReserve,
    correct: correctReserve,
    'edit-cycle': editReserveCycle,
  })) {
    router.post(`/goals/:id/reserve/${action}`, async (req, res) => {
      res.json(await handler({ store, now }, req.params.id, req.body));
    });
  }

  router.get('/goals/:id/round-up', (req, res) => {
    res.status(200).json(getRoundUp({ store, now }, req.params.id));
  });

  router.post('/goals/:id/round-up', async (req, res) => {
    res
      .status(201)
      .json(await applyRoundUp({ store, now }, req.params.id, req.body));
  });

  router.get('/goals/:id/contributions', (req, res) => {
    res.status(200).json(listContributions({ store }, req.params.id));
  });

  router.post('/goals/:id/contributions', async (req, res) => {
    res
      .status(201)
      .json(await addContribution({ store, now }, req.params.id, req.body));
  });

  router.post('/goals/:id/withdrawals', async (req, res) => {
    res
      .status(201)
      .json(await addWithdrawal({ store, now }, req.params.id, req.body));
  });

  router.delete('/contributions/:id', async (req, res) => {
    await deleteContribution({ store }, req.params.id);
    res.status(204).end();
  });

  return router;
}
