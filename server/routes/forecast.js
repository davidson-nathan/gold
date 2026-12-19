import express from 'express';
import { getForecast, whatIf } from '../services/forecast.js';

/** Builds the read-only forecast and what-if routes. */
export function createForecastRouter({ store, now = () => new Date() }) {
  const router = express.Router();

  router.get('/forecast', (req, res) => {
    res.status(200).json(getForecast({ store, now }, req.query));
  });

  router.post('/forecast/what-if', (req, res) => {
    res.status(200).json(whatIf({ store, now }, req.query, req.body));
  });

  return router;
}
