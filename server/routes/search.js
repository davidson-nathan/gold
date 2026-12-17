import express from 'express';
import { searchStore } from '../domain/search.js';
import { AppError } from '../errors.js';

const MIN_QUERY_LENGTH = 2;
const MAX_QUERY_LENGTH = 100;

function queryText(value) {
  const text = Array.isArray(value) ? value[0] : value;
  return typeof text === 'string' ? text.trim() : '';
}

function parseQuery(query) {
  const q = queryText(query.q).slice(0, MAX_QUERY_LENGTH);
  if (q.length < MIN_QUERY_LENGTH) {
    throw new AppError('VALIDATION_ERROR', 400, 'Query is not valid.', [
      {
        field: 'q',
        message: `Expected at least ${MIN_QUERY_LENGTH} characters.`,
      },
    ]);
  }
  return q;
}

/** Builds the router for the read-only global search. */
export function createSearchRouter({ store }) {
  const router = express.Router();

  router.get('/search', (req, res) => {
    const q = parseQuery(req.query);
    res.status(200).json(searchStore(store.data, q));
  });

  return router;
}
