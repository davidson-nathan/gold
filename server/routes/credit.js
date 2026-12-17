import express from 'express';
import {
  getCreditCardStatements,
  listCreditCards,
} from '../services/credit.js';

/** Builds the router for credit card analytics. */
export function createCreditRouter({ store, now = () => new Date() }) {
  const router = express.Router();

  router.get('/credit-cards', (req, res) => {
    res.status(200).json(listCreditCards({ store, now }));
  });

  router.get('/credit-cards/:id/statements', (req, res) => {
    res
      .status(200)
      .json(getCreditCardStatements({ store, now }, req.params.id, req.query));
  });

  return router;
}
