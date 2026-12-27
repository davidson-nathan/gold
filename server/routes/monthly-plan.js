import express from 'express';
import {
  previewMonthlyPlan,
  previewPlanChange,
} from '../services/monthly-plan.js';

export function createMonthlyPlanRouter({ store, now = () => new Date() }) {
  const router = express.Router();
  router.get('/plan/preview', (_req, res) =>
    res.json(previewMonthlyPlan({ store, now })),
  );
  router.post('/plan/preview', (req, res) =>
    res.json(previewMonthlyPlan({ store, now }, req.body)),
  );
  router.post('/plan/what-if', (req, res) =>
    res.json(previewPlanChange({ store, now }, req.body)),
  );
  return router;
}
