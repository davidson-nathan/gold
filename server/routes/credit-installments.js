import express from 'express';
import {
  createInstallment,
  getInstallment,
  listInstallments,
  linkInstallment,
  linkRefund,
  previewInstallment,
  recordInstallment,
  recordRefund,
  reviseInstallment,
  unlinkInstallment,
  unlinkRefund,
} from '../services/credit-installments.js';

export function createCreditInstallmentsRouter({
  store,
  now = () => new Date(),
}) {
  const router = express.Router();
  const ctx = { store, now };
  router.get('/credit-installments', (req, res) =>
    res.json(listInstallments(ctx, req.query)),
  );
  router.post('/credit-installments/preview', (req, res) =>
    res.json(previewInstallment(ctx, req.body)),
  );
  router.post('/credit-installments', async (req, res) =>
    res.status(201).json(await createInstallment(ctx, req.body)),
  );
  router.get('/credit-installments/:id', (req, res) =>
    res.json(getInstallment(ctx, req.params.id)),
  );
  router.post('/credit-installments/:id/revise', async (req, res) =>
    res.json(await reviseInstallment(ctx, req.params.id, req.body)),
  );
  router.post('/credit-installments/:id/refunds/unlink', async (req, res) =>
    res.json(await unlinkRefund(ctx, req.params.id, req.body)),
  );
  router.post('/credit-installments/:id/refunds/record', async (req, res) =>
    res.status(201).json(await recordRefund(ctx, req.params.id, req.body)),
  );
  router.post('/credit-installments/:id/refunds', async (req, res) =>
    res.json(await linkRefund(ctx, req.params.id, req.body)),
  );
  router.post('/credit-installments/:id/items/:itemId/link', async (req, res) =>
    res.json(
      await linkInstallment(ctx, req.params.id, req.params.itemId, req.body),
    ),
  );
  router.post(
    '/credit-installments/:id/items/:itemId/unlink',
    async (req, res) =>
      res.json(
        await unlinkInstallment(
          ctx,
          req.params.id,
          req.params.itemId,
          req.body,
        ),
      ),
  );
  router.post(
    '/credit-installments/:id/items/:itemId/record',
    async (req, res) =>
      res
        .status(201)
        .json(
          await recordInstallment(
            ctx,
            req.params.id,
            req.params.itemId,
            req.body,
          ),
        ),
  );
  return router;
}
