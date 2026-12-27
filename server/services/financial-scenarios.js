import { createHash, randomUUID } from 'node:crypto';
import { today } from '../domain/dates.js';
import {
  evaluateScenario,
  scenarioIssues,
  scenarioReferences,
  validateScenario,
} from '../domain/financial-scenarios.js';
import { notFound, validationError } from '../errors.js';
import { validateStore } from '../store/schema.js';
import { updateRecurring } from './recurring.js';
import { updateBudgetAmount } from './budgets.js';

function hash(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
function fingerprints(data, definition) {
  return Object.fromEntries(
    scenarioReferences(data, definition).map((r) => [
      r.changeId + ':' + r.field,
      hash(r.record),
    ]),
  );
}
function find(data, id) {
  const item = data.financialScenarios.find((s) => s.id === id);
  if (!item) throw notFound('Scenario not found.');
  return item;
}
function describe(data, item) {
  const current = fingerprints(data, item.definition);
  const changedReferences = Object.keys(current).filter(
    (key) => item.fingerprints[key] !== current[key],
  );
  return {
    ...structuredClone(item),
    changedReferences,
    issues: scenarioIssues(data, item.definition),
  };
}
export function listScenarios({ store }) {
  return store.data.financialScenarios.map((s) => describe(store.data, s));
}
export function getScenario({ store, now = () => new Date() }, id) {
  const item = find(store.data, id);
  return {
    ...describe(store.data, item),
    result: evaluateScenario(store.data, item.definition, now),
  };
}
export function previewScenario({ store, now = () => new Date() }, definition) {
  return evaluateScenario(store.data, definition, now);
}
export async function saveScenario(
  { store, now = () => new Date() },
  input,
  id = null,
) {
  const definition = validateScenario(input);
  const stamp = now().toISOString();
  const key = id ?? randomUUID();
  await store.update((draft) => {
    const refs = fingerprints(draft, definition);
    if (id)
      Object.assign(find(draft, id), {
        definition,
        fingerprints: refs,
        updatedAt: stamp,
      });
    else {
      if (draft.financialScenarios.length >= 100)
        throw validationError('A book can contain up to 100 scenarios.');
      draft.financialScenarios.push({
        id: key,
        definition,
        fingerprints: refs,
        createdAt: stamp,
        updatedAt: stamp,
      });
    }
    validateStore(draft);
  });
  return describe(store.data, find(store.data, key));
}
export function duplicateScenario(ctx, id) {
  const original = find(ctx.store.data, id);
  return saveScenario(ctx, {
    ...structuredClone(original.definition),
    name: original.definition.name.slice(0, 95) + ' copy',
  });
}
export async function deleteScenario({ store }, id) {
  await store.update((draft) => {
    find(draft, id);
    draft.financialScenarios = draft.financialScenarios.filter(
      (s) => s.id !== id,
    );
    validateStore(draft);
  });
  return { deleted: true };
}

function review(data, definition, changeId, now) {
  const d = validateScenario(definition);
  const result = evaluateScenario(data, d, now);
  if (!result.complete)
    throw validationError('Correct the scenario before reviewing edits.');
  const c = d.changes.find((item) => item.id === changeId);
  if (!c || !['recurring-amount', 'pause', 'budget'].includes(c.kind))
    throw validationError(
      'Only recurring and budget edits can be applied here. Use the owning feature to enter real payments.',
    );
  const collection = c.kind === 'budget' ? 'budgets' : 'recurring';
  const id = c.budgetId ?? c.ruleId;
  const source = data[collection].find((r) => r.id === id);
  if (collection === 'recurring' && source.nextDue < c.date)
    throw validationError(
      'This rule has an earlier occurrence. Edit it in Recurring when the change takes effect.',
    );
  const edit = c.kind === 'pause' ? { active: false } : { amount: c.amount };
  if (c.kind === 'recurring-amount' && source.type === 'transfer')
    edit.toAmount = c.toAmount ?? c.amount;
  const token = hash({
    definition: d,
    changeId,
    references: fingerprints(data, d),
    edit,
    date: today(now()),
  });
  return {
    collection,
    id,
    name: source.name ?? source.scopeType + ' ' + source.month,
    edit,
    current: Object.fromEntries(Object.keys(edit).map((k) => [k, source[k]])),
    token,
  };
}
export function reviewScenarioEdit(
  { store, now = () => new Date() },
  definition,
  changeId,
) {
  return review(store.data, definition, changeId, now);
}
export async function applyScenarioEdit(
  { store, now = () => new Date() },
  body,
) {
  if (body?.confirm !== true || typeof body.token !== 'string')
    throw validationError(
      'Explicit confirmation and a fresh review are required.',
    );
  const proposal = review(store.data, body.definition, body.changeId, now);
  const guard = (draft) => {
    if (review(draft, body.definition, body.changeId, now).token !== body.token)
      throw validationError('The source changed. Review the edit again.');
  };
  if (proposal.collection === 'recurring')
    await updateRecurring({ store, now, guard }, proposal.id, proposal.edit);
  else
    await updateBudgetAmount(
      { store, now, guard },
      proposal.id,
      proposal.edit.amount,
    );
  return { applied: true };
}
