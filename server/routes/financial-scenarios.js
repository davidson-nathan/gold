import express from 'express';
import {
  applyScenarioEdit,
  deleteScenario,
  duplicateScenario,
  getScenario,
  listScenarios,
  previewScenario,
  reviewScenarioEdit,
  saveScenario,
} from '../services/financial-scenarios.js';

export function createScenarioRouter(ctx) {
  const router = express.Router();
  router.get('/scenarios', (_req, res) => res.json(listScenarios(ctx)));
  router.post('/scenarios/preview', (req, res) =>
    res.json(previewScenario(ctx, req.body)),
  );
  router.post('/scenarios/review', (req, res) =>
    res.json(reviewScenarioEdit(ctx, req.body?.definition, req.body?.changeId)),
  );
  router.post('/scenarios/apply', async (req, res) =>
    res.json(await applyScenarioEdit(ctx, req.body)),
  );
  router.get('/scenarios/:id', (req, res) =>
    res.json(getScenario(ctx, req.params.id)),
  );
  router.post('/scenarios', async (req, res) =>
    res.status(201).json(await saveScenario(ctx, req.body)),
  );
  router.put('/scenarios/:id', async (req, res) =>
    res.json(await saveScenario(ctx, req.body, req.params.id)),
  );
  router.post('/scenarios/:id/duplicate', async (req, res) =>
    res.status(201).json(await duplicateScenario(ctx, req.params.id)),
  );
  router.delete('/scenarios/:id', async (req, res) =>
    res.json(await deleteScenario(ctx, req.params.id)),
  );
  return router;
}
