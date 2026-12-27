import express from 'express';
import {
  entrySuggestions,
  applyBulkEdit,
  createBatch,
  deleteTemplate,
  listTemplates,
  previewBatch,
  previewBulkEdit,
  saveTemplate,
  undoBatch,
} from '../services/transaction-batches.js';
import {
  createTransaction,
  deleteTransaction,
  getTransaction,
  listPayees,
  listTransactions,
  updateTransaction,
} from '../services/transactions.js';

/** Builds the router for the transactions resource and its payee index. */
export function createTransactionsRouter({ store, now = () => new Date() }) {
  const router = express.Router();

  router.post('/transactions/batch/preview', async (req, res) => {
    res.json(await previewBatch({ store, now }, req.body));
  });
  router.post('/transactions/batch', async (req, res) => {
    res.status(201).json(await createBatch({ store, now }, req.body));
  });
  router.post('/transactions/bulk/preview', async (req, res) => {
    res.json(await previewBulkEdit({ store, now }, req.body));
  });
  router.post('/transactions/bulk', async (req, res) => {
    res.json(await applyBulkEdit({ store, now }, req.body));
  });
  router.post('/transactions/batch/receipts/:id/undo', async (req, res) => {
    await undoBatch({ store, now }, req.params.id);
    res.status(204).end();
  });
  router.get('/transaction-templates', (_req, res) =>
    res.json(listTemplates({ store })),
  );
  router.post('/transaction-templates', async (req, res) => {
    res.status(201).json(await saveTemplate({ store }, req.body));
  });
  router.put('/transaction-templates/:id', async (req, res) => {
    res.json(await saveTemplate({ store }, req.body, req.params.id));
  });
  router.delete('/transaction-templates/:id', async (req, res) => {
    await deleteTemplate({ store }, req.params.id);
    res.status(204).end();
  });

  router.get('/transactions/entry-suggestions', (req, res) =>
    res.json(entrySuggestions({ store }, req.query)),
  );

  router.get('/transactions', (req, res) => {
    res.status(200).json(listTransactions({ store }, req.query));
  });

  router.post('/transactions', async (req, res) => {
    res.status(201).json(await createTransaction({ store, now }, req.body));
  });

  router.get('/payees', (req, res) => {
    res.status(200).json(listPayees({ store }, req.query));
  });

  router.get('/transactions/:id', (req, res) => {
    res.status(200).json(getTransaction({ store }, req.params.id));
  });

  router.put('/transactions/:id', async (req, res) => {
    res
      .status(200)
      .json(await updateTransaction({ store, now }, req.params.id, req.body));
  });

  router.delete('/transactions/:id', async (req, res) => {
    const recovery = await deleteTransaction({ store }, req.params.id);
    if (req.query.undo === '1') return res.status(200).json(recovery);
    res.status(204).end();
  });

  return router;
}
