import express from 'express';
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
