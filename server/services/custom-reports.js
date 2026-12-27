import { randomUUID } from 'node:crypto';
import {
  buildCustomReport,
  customReportCsv,
  missingReportReferences,
  reportDrillDown,
  reportPresets,
  validateReportDefinition,
} from '../domain/custom-reports.js';
import { notFound, validationError } from '../errors.js';
import { validateStore } from '../store/schema.js';
import { validate } from '../validation.js';

const inputSchema = {
  name: {
    type: 'string',
    required: true,
    trim: true,
    minLength: 1,
    maxLength: 100,
  },
  definition: { type: 'object', required: true },
};

function find(data, id) {
  const report = data.customReports.find((item) => item.id === id);
  if (!report) throw notFound('Saved report not found.');
  return report;
}
function describe(data, report) {
  return {
    ...structuredClone(report),
    missingReferences: missingReportReferences(data, report.definition),
  };
}
function input(body) {
  const result = validate(body ?? {}, inputSchema);
  validateReportDefinition(result.definition);
  return result;
}
function checkReferences(data, definition) {
  if (missingReportReferences(data, definition).length)
    throw validationError('A referenced account or category no longer exists.');
}

export function listCustomReports({ store }) {
  return {
    reports: store.data.customReports.map((r) => describe(store.data, r)),
    presets: reportPresets(),
  };
}
export function previewCustomReport({ store, now }, body) {
  return buildCustomReport(store.data, body?.definition, now);
}
export function drillCustomReport({ store, now }, body) {
  return reportDrillDown(
    store.data,
    body?.definition,
    body?.key,
    body?.pagination,
    now,
  );
}
export function exportCustomReport({ store, now }, body) {
  const report = buildCustomReport(store.data, body?.definition, now);
  return { fileName: 'custom-report.csv', content: customReportCsv(report) };
}
export async function saveCustomReport({ store, now }, body, id = null) {
  const value = input(body);
  const stamp = now().toISOString();
  const reportId = id ?? randomUUID();
  await store.update((draft) => {
    checkReferences(draft, value.definition);
    if (id) Object.assign(find(draft, id), value, { updatedAt: stamp });
    else {
      if (draft.customReports.length >= 100)
        throw validationError('A book can contain up to 100 saved reports.');
      draft.customReports.push({
        id: reportId,
        ...value,
        createdAt: stamp,
        updatedAt: stamp,
      });
    }
    validateStore(draft);
  });
  return describe(store.data, find(store.data, reportId));
}
export async function duplicateCustomReport({ store, now }, id) {
  const original = find(store.data, id);
  return saveCustomReport(
    { store, now },
    {
      name: original.name.slice(0, 95) + ' copy',
      definition: structuredClone(original.definition),
    },
  );
}
export async function deleteCustomReport({ store }, id) {
  await store.update((draft) => {
    find(draft, id);
    draft.customReports = draft.customReports.filter((item) => item.id !== id);
    validateStore(draft);
  });
  return { deleted: true };
}
