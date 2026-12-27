import express from 'express';
import {
  confirmRecurringSuggestion,
  dismissRecurringSuggestion,
  listRecurringSuggestions,
} from '../services/recurring-suggestions.js';
import {
  applyAllocations,
  calendar,
  createRecurring,
  deleteRecurring,
  getRecurring,
  listRecurring,
  postDue,
  postRecurring,
  reminders,
  skipRecurring,
  updateRecurring,
  upcoming,
} from '../services/recurring.js';

/** Builds the router for the recurring rules resource and its actions. */
export function createRecurringRouter({ store, now = () => new Date() }) {
  const router = express.Router();

  router.get('/recurring/suggestions', (req, res) => {
    res.json(listRecurringSuggestions({ store, now }));
  });
  router.post('/recurring/suggestions/dismiss', async (req, res) => {
    res.json(await dismissRecurringSuggestion({ store, now }, req.body));
  });
  router.post('/recurring/suggestions/confirm', async (req, res) => {
    res
      .status(201)
      .json(await confirmRecurringSuggestion({ store, now }, req.body));
  });

  router.get('/recurring', (req, res) => {
    res.status(200).json(listRecurring({ store }, req.query));
  });

  router.post('/recurring', async (req, res) => {
    res.status(201).json(await createRecurring({ store, now }, req.body));
  });

  router.post('/recurring/post-due', async (req, res) => {
    res.status(200).json(await postDue({ store, now }));
  });

  router.get('/recurring/upcoming', (req, res) => {
    res.status(200).json(upcoming({ store, now }, req.query));
  });

  router.get('/recurring/calendar', (req, res) => {
    res.status(200).json(calendar({ store, now }, req.query));
  });

  router.get('/recurring/reminders', (req, res) => {
    res.status(200).json(reminders({ store, now }));
  });

  router.get('/recurring/:id', (req, res) => {
    res.status(200).json(getRecurring({ store }, req.params.id));
  });

  router.put('/recurring/:id', async (req, res) => {
    res
      .status(200)
      .json(await updateRecurring({ store, now }, req.params.id, req.body));
  });

  router.delete('/recurring/:id', async (req, res) => {
    await deleteRecurring({ store }, req.params.id);
    res.status(204).end();
  });

  router.post('/recurring/:id/post', async (req, res) => {
    res
      .status(200)
      .json(await postRecurring({ store, now }, req.params.id, req.body));
  });

  router.post('/recurring/:id/skip', async (req, res) => {
    res.status(200).json(await skipRecurring({ store, now }, req.params.id));
  });

  router.post('/recurring/:id/apply-allocations', async (req, res) => {
    res
      .status(200)
      .json(await applyAllocations({ store, now }, req.params.id, req.body));
  });

  return router;
}
