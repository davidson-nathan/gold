import express from 'express';
import {
  addAllSamples,
  listSamples,
  loadSample,
  removeAllSamples,
  removeSampleBatch,
} from '../services/samples.js';

/** Builds the router for the sample datasets and their batches. */
export function createSamplesRouter({ store, now = () => new Date() }) {
  const router = express.Router();

  router.get('/samples', (req, res) => {
    res.status(200).json(listSamples({ store, now }));
  });

  // Mounted before '/samples/:id' so "add-all" is never read as a sample id.
  router.post('/samples/add-all', async (req, res) => {
    res.status(201).json(await addAllSamples({ store, now }, req.body));
  });

  router.delete('/samples/batches/:batchId', async (req, res) => {
    res
      .status(200)
      .json(await removeSampleBatch({ store }, req.params.batchId));
  });

  router.delete('/samples', async (req, res) => {
    res.status(200).json(await removeAllSamples({ store }));
  });

  router.post('/samples/:id', async (req, res) => {
    res
      .status(201)
      .json(await loadSample({ store, now }, req.params.id, req.body));
  });

  return router;
}
