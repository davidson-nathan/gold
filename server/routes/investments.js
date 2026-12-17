import express from 'express';
import {
  createActivity,
  createHolding,
  deleteHolding,
  listActivities,
  listPortfolio,
  portfolioHistory,
  updateHolding,
} from '../services/investments.js';

/** Builds the router for holdings, activities and the portfolio views. */
export function createInvestmentsRouter({ store, now = () => new Date() }) {
  const router = express.Router();

  router.get('/portfolio', (req, res) => {
    res.status(200).json(listPortfolio({ store }));
  });

  router.get('/portfolio/history', (req, res) => {
    res.status(200).json(portfolioHistory({ store, now }, req.query));
  });

  router.get('/activities', (req, res) => {
    res.status(200).json(listActivities({ store }, req.query));
  });

  router.post('/holdings', async (req, res) => {
    res.status(201).json(await createHolding({ store, now }, req.body));
  });

  router.put('/holdings/:id', async (req, res) => {
    res
      .status(200)
      .json(await updateHolding({ store, now }, req.params.id, req.body));
  });

  router.delete('/holdings/:id', async (req, res) => {
    await deleteHolding({ store }, req.params.id);
    res.status(204).end();
  });

  router.post('/holdings/:id/activity', async (req, res) => {
    res
      .status(201)
      .json(await createActivity({ store, now }, req.params.id, req.body));
  });

  return router;
}
