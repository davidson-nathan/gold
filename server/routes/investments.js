import express from 'express';
import {
  createActivity,
  createDividend,
  deleteManagedEvent,
  updateManagedEvent,
  createHoldingValuation,
  createInvestmentEvent,
  createHolding,
  deleteHoldingValuation,
  deleteHolding,
  listHoldingValuations,
  listActivities,
  listPortfolio,
  holdingDetail,
  portfolioHistory,
  updateHolding,
  updateHoldingTerms,
  updateHoldingValuation,
  redeemHolding,
} from '../services/investments.js';

/** Builds the router for holdings, activities and the portfolio views. */
export function createInvestmentsRouter({ store, now = () => new Date() }) {
  const router = express.Router();

  router.get('/portfolio', (req, res) => {
    res.status(200).json(listPortfolio({ store, now }, req.query));
  });

  router.get('/portfolio/history', (req, res) => {
    res.status(200).json(portfolioHistory({ store, now }, req.query));
  });

  router.get('/activities', (req, res) => {
    res.status(200).json(listActivities({ store }, req.query));
  });

  router.get('/holdings/:id', (req, res) => {
    res
      .status(200)
      .json(holdingDetail({ store, now }, req.params.id, req.query));
  });

  router.post('/holdings', async (req, res) => {
    res.status(201).json(await createHolding({ store, now }, req.body));
  });

  router.put('/holdings/:id', async (req, res) => {
    res
      .status(200)
      .json(await updateHolding({ store, now }, req.params.id, req.body));
  });

  router.put('/holdings/:id/terms', async (req, res) => {
    res
      .status(200)
      .json(await updateHoldingTerms({ store, now }, req.params.id, req.body));
  });

  router.get('/holdings/:id/valuations', (req, res) => {
    res.status(200).json(listHoldingValuations({ store }, req.params.id));
  });
  router.post('/holdings/:id/valuations', async (req, res) => {
    res
      .status(201)
      .json(
        await createHoldingValuation({ store, now }, req.params.id, req.body),
      );
  });
  router.put('/holdings/:id/valuations/:valuationId', async (req, res) => {
    res
      .status(200)
      .json(
        await updateHoldingValuation(
          { store, now },
          req.params.id,
          req.params.valuationId,
          req.body,
        ),
      );
  });
  router.delete('/holdings/:id/valuations/:valuationId', async (req, res) => {
    await deleteHoldingValuation(
      { store },
      req.params.id,
      req.params.valuationId,
    );
    res.status(204).end();
  });
  router.post('/holdings/:id/events', async (req, res) => {
    res
      .status(201)
      .json(
        await createInvestmentEvent({ store, now }, req.params.id, req.body),
      );
  });
  router.put('/holdings/:id/events/:eventId', async (req, res) => {
    res
      .status(200)
      .json(
        await updateManagedEvent(
          { store, now },
          req.params.id,
          req.params.eventId,
          req.body,
        ),
      );
  });
  router.delete('/holdings/:id/events/:eventId', async (req, res) => {
    await deleteManagedEvent({ store, now }, req.params.id, req.params.eventId);
    res.status(204).end();
  });

  router.post('/holdings/:id/dividends', async (req, res) => {
    res
      .status(201)
      .json(await createDividend({ store, now }, req.params.id, req.body));
  });
  router.post('/holdings/:id/redeem', async (req, res) => {
    res
      .status(201)
      .json(await redeemHolding({ store, now }, req.params.id, req.body));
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
