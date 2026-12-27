import express from 'express';
import {
  createFxObservation,
  createIndexObservation,
  deleteObservation,
  listFxObservations,
  listIndexObservations,
  previewFxConversion,
  previewTransactionFx,
  resolveFxRate,
  updateFxObservation,
  updateIndexObservation,
} from '../services/reference-data.js';

export function createReferenceDataRouter({ store, now = () => new Date() }) {
  const router = express.Router();
  const ctx = { store, now };
  router.get('/reference/index-observations', (req, res) =>
    res.status(200).json(listIndexObservations(ctx, req.query)),
  );
  router.post('/reference/index-observations', async (req, res) => {
    const created = await createIndexObservation(ctx, req.body);
    res.status(201).json({
      ...created,
      ...(created.date > now().toISOString().slice(0, 10)
        ? {
            warning:
              'Estimated observation is future-dated and is not an actual.',
          }
        : {}),
    });
  });
  router.put('/reference/index-observations/:id', async (req, res) => {
    const updated = await updateIndexObservation(ctx, req.params.id, req.body);
    res.status(200).json({
      ...updated,
      ...(updated.date > now().toISOString().slice(0, 10)
        ? {
            warning:
              'Estimated observation is future-dated and is not an actual.',
          }
        : {}),
    });
  });
  router.delete('/reference/index-observations/:id', async (req, res) => {
    await deleteObservation(ctx, 'index', req.params.id);
    res.status(204).end();
  });
  router.get('/reference/fx-observations', (req, res) =>
    res.status(200).json(listFxObservations(ctx, req.query)),
  );
  router.post('/reference/fx-observations', async (req, res) => {
    const created = await createFxObservation(ctx, req.body);
    res.status(201).json({
      ...created,
      ...(created.date > now().toISOString().slice(0, 10)
        ? {
            warning:
              'Estimated observation is future-dated and is not an actual.',
          }
        : {}),
    });
  });
  router.put('/reference/fx-observations/:id', async (req, res) => {
    const updated = await updateFxObservation(ctx, req.params.id, req.body);
    res.status(200).json({
      ...updated,
      ...(updated.date > now().toISOString().slice(0, 10)
        ? {
            warning:
              'Estimated observation is future-dated and is not an actual.',
          }
        : {}),
    });
  });
  router.delete('/reference/fx-observations/:id', async (req, res) => {
    await deleteObservation(ctx, 'fx', req.params.id);
    res.status(204).end();
  });
  router.get('/reference/fx-rate', (req, res) =>
    res.status(200).json(resolveFxRate(ctx, req.query)),
  );
  router.get('/reference/fx-conversion-preview', (req, res) =>
    res.status(200).json(previewFxConversion(ctx, req.query)),
  );
  router.get('/reference/transaction-fx-preview', (req, res) =>
    res.status(200).json(previewTransactionFx(ctx, req.query)),
  );
  return router;
}
