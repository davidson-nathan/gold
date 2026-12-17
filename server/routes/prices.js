import express from 'express';
import { updatePrice } from '../services/prices.js';

/** Builds the router for manual price updates. */
export function createPricesRouter({ store, now = () => new Date() }) {
  const router = express.Router();

  router.put('/prices', async (req, res) => {
    res.status(200).json(await updatePrice({ store, now }, req.body));
  });

  return router;
}
