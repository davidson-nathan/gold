import express from 'express';
import { getDashboard } from '../services/dashboard.js';

/** Builds the router for the read-only dashboard aggregate. */
export function createDashboardRouter({ store, now = () => new Date() }) {
  const router = express.Router();

  router.get('/dashboard', (req, res) => {
    res.status(200).json(getDashboard({ store, now }));
  });

  return router;
}
