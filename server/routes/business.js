import express from 'express';
import { fail, balance, sum } from '../domain/business/accounting.js';
import { BUSINESS_TEMPLATES } from '../domain/business/templates.js';
import { businessReport, paginateReport } from '../domain/business/reports.js';
import {
  executeBusiness,
  previewBusiness,
} from '../services/business/commands.js';

function current(store) {
  const { settings, business } = store.data;
  if (settings.bookType !== 'business' || !business)
    fail('Open a business book first.', 409);
  return business;
}

export function createBusinessRouter({ store, now = () => new Date() }) {
  const router = express.Router();
  router.get('/business/templates', (_req, res) =>
    res.json(BUSINESS_TEMPLATES),
  );
  function documentSummaries(b) {
    const paid = new Map();
    for (const a of b.allocations)
      if (!a.reversedAt)
        paid.set(a.documentId, (paid.get(a.documentId) ?? 0) + a.amount);
    return b.documents.map((d) => ({
      id: d.id,
      kind: d.kind,
      date: d.date,
      dueDate: d.dueDate,
      number: d.number,
      status: d.status,
      contactId: d.contactId,
      streamId: d.streamId,
      journalId: d.journalId,
      total: d.total,
      paid: paid.get(d.id) ?? 0,
    }));
  }
  router.get('/business', (_req, res) => {
    const b = current(store);
    const {
      requests: _requests,
      audit: _audit,
      stock: _stock,
      journal: _journal,
      allocations: _allocations,
      documents: _documents,
      ...data
    } = b;
    res.json({ ...data, documents: documentSummaries(b) });
  });
  router.get('/business/records/:collection', (req, res) => {
    const b = current(store);
    const collection = req.params.collection;
    if (
      ![
        'documents',
        'journal',
        'contacts',
        'accounts',
        'items',
        'payments',
      ].includes(collection)
    )
      fail('Unknown collection.');
    const page = Number(req.query.page ?? 1);
    const limit = Number(req.query.limit ?? 50);
    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 200
    )
      fail('Invalid pagination.');
    let rows =
      collection === 'documents'
        ? b.documents.map((d) => ({
            ...d,
            paid: b.allocations
              .filter((a) => a.documentId === d.id && !a.reversedAt)
              .reduce((n, a) => n + a.amount, 0),
          }))
        : [...b[collection]];
    if (['documents', 'journal', 'payments'].includes(collection))
      rows.reverse();
    if (req.query.kind)
      rows = rows.filter((r) =>
        String(req.query.kind).split(',').includes(r.kind),
      );
    const search = String(req.query.search ?? '')
      .toLowerCase()
      .slice(0, 120);
    if (search)
      rows = rows.filter((r) =>
        JSON.stringify(r).toLowerCase().includes(search),
      );
    res.json({
      items: rows.slice((page - 1) * limit, page * limit),
      page,
      pages: Math.max(1, Math.ceil(rows.length / limit)),
      total: rows.length,
    });
  });
  router.get('/business/journal/:id', (req, res) => {
    const entry = current(store).journal.find((j) => j.id === req.params.id);
    if (!entry) fail('Journal entry not found.', 409);
    res.json(entry);
  });
  router.post('/business/preview', (req, res) =>
    res.json(previewBusiness(store, req.body)),
  );
  router.post('/business/actions', async (req, res) =>
    res.json(await executeBusiness({ store, now }, req.body)),
  );
  router.get('/business/report', (req, res) => {
    const b = current(store);
    const today = new Date(now());
    const local = [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, '0'),
      String(today.getDate()).padStart(2, '0'),
    ].join('-');
    res.json(
      paginateReport(
        businessReport(b, store.data.settings.currency, req.query, local),
        req.query,
      ),
    );
  });
  router.get('/business/reconciliation-preview', (req, res) => {
    const b = current(store);
    const accountId = req.query.accountId;
    if (
      !b.accounts.some(
        (a) =>
          a.id === accountId && ['cash', 'bank', 'clearing'].includes(a.role),
      )
    )
      fail('Choose a financial account.');
    const end = String(req.query.end || '9999-12-31');
    const used = new Set(
      b.reconciliations
        .filter((r) => r.status === 'complete')
        .flatMap((r) => r.lines),
    );
    const lines = b.journal
      .filter((j) => j.date <= end)
      .flatMap((j) =>
        j.lines.flatMap((l, index) => {
          const key = `${j.id}:${index}`;
          return l.accountId === accountId && !used.has(key)
            ? [
                {
                  key,
                  date: j.date,
                  description: j.description,
                  amount: l.debit - l.credit,
                },
              ]
            : [];
        }),
      );
    res.json({
      lines,
      balance: balance(b, accountId, end),
      uncleared: sum(lines.map((l) => l.amount)),
    });
  });
  return router;
}
