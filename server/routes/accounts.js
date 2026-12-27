import express from 'express';
import {
  archiveAccount,
  createAccount,
  deleteAccount,
  getAccount,
  listAccounts,
  updateAccount,
} from '../services/accounts.js';

/** Builds the router for the accounts resource. */
export function createAccountsRouter({ store, now = () => new Date() }) {
  const router = express.Router();

  router.get('/accounts', (req, res) => {
    res.status(200).json(listAccounts({ store }, req.query));
  });

  router.post('/accounts', async (req, res) => {
    res.status(201).json(await createAccount({ store, now }, req.body));
  });

  router.get('/accounts/:id', (req, res) => {
    res.status(200).json(getAccount({ store }, req.params.id));
  });

  router.put('/accounts/:id', async (req, res) => {
    res
      .status(200)
      .json(await updateAccount({ store, now }, req.params.id, req.body));
  });

  router.delete('/accounts/:id', async (req, res) => {
    const recovery = await deleteAccount({ store }, req.params.id);
    if (req.query.undo === '1') return res.status(200).json(recovery);
    res.status(204).end();
  });

  router.post('/accounts/:id/archive', async (req, res) => {
    res
      .status(200)
      .json(await archiveAccount({ store, now }, req.params.id, req.body));
  });

  return router;
}
