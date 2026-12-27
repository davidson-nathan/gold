import express from 'express';
import {
  listBackups,
  restoreBackup,
  verifyBackup,
} from '../services/backups.js';
import {
  archiveCategory,
  createCategory,
  deleteCategory,
  listCategories,
  updateCategory,
} from '../services/categories.js';
import {
  dataInfo,
  exportData,
  importData,
  listDemoProfiles,
  loadDemoData,
  resetData,
} from '../services/data.js';
import { getSettings, updateSettings } from '../services/settings.js';
import { restoreDeletion } from '../services/deletion-recovery.js';
import { AppError } from '../errors.js';

/** Builds the router for settings, categories and data management. */
export function createMetaRouter({ store, now = () => new Date() }) {
  const router = express.Router();

  router.get('/data/recovery', async (_req, res) => {
    res.json({ items: await store.listRecovery() });
  });
  router.post('/data/recovery/:token/restore', async (req, res) => {
    res.json(await restoreDeletion({ store }, req.params.token));
  });
  router.post('/data/recovery/:token/forget', async (req, res) => {
    if (req.body?.confirm !== true)
      throw new AppError(
        'VALIDATION_ERROR',
        400,
        'Confirm permanent deletion.',
      );
    await store.forgetRecovery(req.params.token);
    res.status(204).end();
  });

  router.get('/settings', (req, res) => {
    res.status(200).json(getSettings({ store }));
  });

  router.put('/settings', async (req, res) => {
    res.status(200).json(await updateSettings({ store }, req.body));
  });

  router.get('/categories', (req, res) => {
    res.status(200).json(listCategories({ store }));
  });

  router.post('/categories', async (req, res) => {
    res.status(201).json(await createCategory({ store, now }, req.body));
  });

  router.put('/categories/:id', async (req, res) => {
    res
      .status(200)
      .json(await updateCategory({ store, now }, req.params.id, req.body));
  });

  router.delete('/categories/:id', async (req, res) => {
    await deleteCategory({ store }, req.params.id);
    res.status(204).end();
  });

  router.post('/categories/:id/archive', async (req, res) => {
    res
      .status(200)
      .json(await archiveCategory({ store, now }, req.params.id, req.body));
  });

  router.get('/export', (req, res) => {
    res.status(200).json(exportData({ store, now }));
  });

  router.post('/import', async (req, res) => {
    res.status(200).json(await importData({ store }, req.body));
  });

  router.get('/data/info', async (req, res) => {
    res.status(200).json(await dataInfo({ store }));
  });

  router.get('/data/backups', async (req, res) => {
    res.status(200).json(await listBackups({ store }));
  });

  router.post('/data/backups/:id/verify', async (req, res) => {
    res.status(200).json(await verifyBackup({ store }, req.params.id));
  });

  router.post('/data/backups/:id/restore', async (req, res) => {
    res
      .status(200)
      .json(await restoreBackup({ store }, req.params.id, req.body));
  });

  router.post('/data/reset', async (req, res) => {
    res.status(200).json(await resetData({ store }));
  });

  router.get('/data/demo-profiles', (req, res) => {
    res.status(200).json(listDemoProfiles({ store }));
  });

  router.post('/data/demo', async (req, res) => {
    res.status(200).json(await loadDemoData({ store, now }, req.body));
  });

  return router;
}
