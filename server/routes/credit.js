import express from 'express';
import {
  getCreditCardReduction,
  getCreditCardReductionPlan,
  getCreditCardStatements,
  listCreditCards,
  saveCreditCardReductionPlan,
} from '../services/credit.js';

/** Builds the router for credit card analytics. */
export function createCreditRouter({ store, now = () => new Date() }) {
  const router = express.Router();

  router.get('/credit-cards', (req, res) => {
    res.status(200).json(listCreditCards({ store, now }));
  });

  router.get('/credit-cards/reduction', (req, res) => {
    res.status(200).json(getCreditCardReduction({ store, now }, req.query));
  });

  router.get('/credit-cards/:id/reduction-plan', (req, res) => {
    res.status(200).json(getCreditCardReductionPlan({ store }, req.params.id));
  });

  router.post('/credit-cards/:id/reduction-plan', async (req, res) => {
    res
      .status(200)
      .json(
        await saveCreditCardReductionPlan(
          { store, now },
          req.params.id,
          req.body,
        ),
      );
  });

  router.get('/credit-cards/:id/statements', (req, res) => {
    res
      .status(200)
      .json(getCreditCardStatements({ store, now }, req.params.id, req.query));
  });

  return router;
}
