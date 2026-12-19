import express from 'express';
import { listDebits } from '../services/debits.js';

/** Builds the read-only router for monthly bank debits. */
export function createDebitsRouter({ store, now = () => new Date() }) {
  const router = express.Router();

  router.get('/debits', (req, res) => {
    res.status(200).json(listDebits({ store, now }, req.query));
  });

  return router;
}
