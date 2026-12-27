import express from 'express';
import { validationError } from '../errors.js';
import { methodNotAllowedHandler } from '../middleware/errors.js';
import { validate } from '../validation.js';
import { DEFAULT_SETTINGS } from '../store/empty-store.js';
import { BUSINESS_TEMPLATES } from '../domain/business/templates.js';
import { SAMPLE_IDS } from '../store/schema.js';
import { pickPreferences } from '../store/device-preferences.js';

const COLOR_PATTERN = /^#[0-9a-f]{6}$/i;
const BOOK_FIELDS = Object.freeze({
  name: {
    type: 'string',
    required: true,
    trim: true,
    minLength: 1,
    maxLength: 60,
  },
  color: {
    type: 'string',
    required: true,
    check: (value) => COLOR_PATTERN.test(value),
    message: 'Expected a six-digit hexadecimal color.',
  },
  currency: { type: 'string', required: true, enum: ['USD', 'BRL', 'JPY'] },
});
const CREATE_SCHEMA = Object.freeze({
  name: { ...BOOK_FIELDS.name, required: false },
  color: { ...BOOK_FIELDS.color, required: false },
  currency: { ...BOOK_FIELDS.currency, required: false },
  example: { type: 'boolean' },
  bookType: { type: 'string', enum: ['personal', 'business'] },
  templateId: { type: 'string', enum: BUSINESS_TEMPLATES.map((t) => t.id) },
  financialYearStart: { type: 'string', maxLength: 5 },
  openingDate: { type: 'date' },
  source: {
    type: 'object',
    required: true,
    schema: {
      type: { type: 'string', required: true, enum: ['empty', 'sample'] },
      sampleId: {
        type: 'string',
        enum: SAMPLE_IDS,
      },
    },
  },
});
const UPDATE_SCHEMA = Object.freeze({
  name: { ...BOOK_FIELDS.name, required: false },
  color: { ...BOOK_FIELDS.color, required: false },
  sampleId: {
    type: 'string',
    nullable: true,
    enum: SAMPLE_IDS,
  },
});

export function createBooksRouter({ store }) {
  const router = express.Router();

  router.get('/books/recovery', async (_req, res) => {
    res.json({ items: await store.listDeletedBooks() });
  });
  router.post('/books/recovery/:token/restore', async (req, res) => {
    res.json(await store.restoreBook(req.params.token));
  });
  router.post('/books/recovery/:token/forget', async (req, res) => {
    res.json(await store.forgetBook(req.params.token, req.body?.confirm));
  });

  router.get('/books', async (req, res) => {
    res.status(200).json(await store.list());
  });

  router.post('/books', async (req, res) => {
    const body = validate(req.body ?? {}, CREATE_SCHEMA);
    if (body.source.type === 'sample' && body.source.sampleId === undefined) {
      throw validationError('Request is not valid.', [
        {
          field: 'source.sampleId',
          message: 'Field is required.',
        },
      ]);
    }
    res.status(201).json(await store.create(body));
  });

  router.post('/books/close', async (req, res) => {
    res.status(200).json(await store.closeBook());
  });

  router.patch('/books/:id', async (req, res) => {
    const patch = validate(req.body ?? {}, UPDATE_SCHEMA);
    res.status(200).json(await store.updateEntry(req.params.id, patch));
  });

  router.post('/books/:id/open', async (req, res) => {
    res.status(200).json(await store.open(req.params.id));
  });

  router.delete('/books/:id', async (req, res) => {
    res.status(200).json(await store.remove(req.params.id));
  });

  router.head('/device', methodNotAllowedHandler);
  router.get('/device', async (req, res) => {
    const preferences = await store.device.get(
      pickPreferences(DEFAULT_SETTINGS),
    );
    res.status(200).json(preferences);
  });
  router.all('/device', methodNotAllowedHandler);

  return router;
}
