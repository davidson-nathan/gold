import express from 'express';
import {
  deleteRule,
  listRules,
  saveRule,
  suggest,
} from '../services/categorization.js';
import { validate } from '../validation.js';

const SUGGEST_SCHEMA = Object.freeze({
  payee: {
    type: 'string',
    required: true,
    trim: true,
    maxLength: 80,
  },
  kind: {
    type: 'string',
    required: true,
    enum: ['income', 'expense'],
  },
});

function validateSuggestionQuery(query) {
  return validate({ payee: query?.payee, kind: query?.kind }, SUGGEST_SCHEMA);
}

export function createCategorizationRouter({ store, now = () => new Date() }) {
  const router = express.Router();

  router.get('/categorization/suggest', (req, res) => {
    const query = validateSuggestionQuery(req.query);
    res.status(200).json(suggest(store, query));
  });

  router.get('/categorization/rules', (req, res) => {
    res.status(200).json({ items: listRules(store) });
  });

  router.put('/categorization/rules', async (req, res) => {
    res.status(200).json(await saveRule(store, now, req.body));
  });

  router.delete('/categorization/rules/:id', async (req, res) => {
    await deleteRule(store, req.params.id);
    res.status(204).end();
  });

  return router;
}
