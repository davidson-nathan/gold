import { randomUUID } from 'node:crypto';
import { AppError, notFound } from '../errors.js';
import { CATEGORY_SCHEMA, validateCategory } from '../store/schema.js';
import { validate } from '../validation.js';

const EDITABLE_FIELDS = Object.freeze([
  'name',
  'kind',
  'group',
  'color',
  'icon',
  'essential',
]);
const REFERENCE_COLLECTIONS = Object.freeze([
  'transactions',
  'budgets',
  'recurring',
  'categoryRules',
  'creditInstallments',
  'budgetCarryovers',
]);
const REFERENCE_LABELS = Object.freeze({
  transactions: 'transaction',
  budgets: 'budget',
  recurring: 'recurring rule',
  categoryRules: 'category rule',
  creditInstallments: 'installment agreement',
  budgetCarryovers: 'carryover policy',
});

function rulesFor(fields, required) {
  return Object.fromEntries(
    fields.map((field) => [
      field,
      required
        ? CATEGORY_SCHEMA[field]
        : { ...CATEGORY_SCHEMA[field], required: false },
    ]),
  );
}

const CREATE_SCHEMA = {
  ...rulesFor(
    EDITABLE_FIELDS.filter((field) => field !== 'essential'),
    true,
  ),
  essential: CATEGORY_SCHEMA.essential,
};
const UPDATE_SCHEMA = rulesFor(EDITABLE_FIELDS, false);

const ARCHIVE_SCHEMA = {
  archived: { type: 'boolean', required: true },
};

function countWhere(items, predicate) {
  let count = 0;
  for (const item of items ?? []) {
    if (predicate(item)) {
      count += 1;
    }
  }
  return count;
}

/**
 * Records that name the category directly: transactions carrying the id as
 * `categoryId`, category budgets scoped to the id and recurring rules that
 * carry the id as `categoryId`.
 */
function assignedReferences(store, categoryId) {
  const assigned = (record) =>
    record.categoryId === categoryId ||
    (record.categoryAllocations ?? []).some(
      (part) => part.categoryId === categoryId,
    );
  return {
    transactions: countWhere(store.transactions, assigned),
    budgets: countWhere(
      store.budgets,
      (budget) =>
        budget.scopeType === 'category' && budget.scopeId === categoryId,
    ),
    ...(countWhere(
      store.budgetCarryovers,
      (policy) => policy.categoryId === categoryId,
    )
      ? {
          budgetCarryovers: countWhere(
            store.budgetCarryovers,
            (policy) => policy.categoryId === categoryId,
          ),
        }
      : {}),
    recurring: countWhere(store.recurring, assigned),
    categoryRules: countWhere(store.categoryRules, assigned),
    ...(countWhere(store.creditInstallments, assigned)
      ? { creditInstallments: countWhere(store.creditInstallments, assigned) }
      : {}),
  };
}

/**
 * Group budgets that would be orphaned when the category stopped belonging
 * to its current group: those scoped to the group while no other category
 * carries the same group name. Such a budget must keep a resolvable scope
 * for the store to stay valid.
 */
function dependentGroupBudgets(store, category) {
  const groupKept = (store.categories ?? []).some(
    (item) => item.id !== category.id && item.group === category.group,
  );
  if (groupKept) {
    return 0;
  }
  return countWhere(
    store.budgets,
    (budget) =>
      budget.scopeType === 'group' && budget.scopeId === category.group,
  );
}

/**
 * Reference counts that keep a category in place. Deletion is blocked by
 * every count, a kind change by the assigned records alone and a group
 * change by the dependent group budgets alone.
 */
export function categoryReferences(store, categoryId) {
  const counts = assignedReferences(store, categoryId);
  const category = (store.categories ?? []).find(
    (item) => item.id === categoryId,
  );
  if (category) {
    counts.budgets += dependentGroupBudgets(store, category);
  }
  return counts;
}

function hasReferences(counts) {
  return REFERENCE_COLLECTIONS.some((name) => counts[name] > 0);
}

function countDetails(counts) {
  const details = [];
  for (const name of REFERENCE_COLLECTIONS) {
    const count = counts[name];
    if (count > 0) {
      const plural = count === 1 ? '' : 's';
      details.push({
        field: name,
        count,
        message: `Referenced by ${count} ${REFERENCE_LABELS[name]}${plural}.`,
      });
    }
  }
  return details;
}

function inUseError(message, counts, details = []) {
  return new AppError('IN_USE', 409, message, [
    ...details,
    ...countDetails(counts),
  ]);
}

function findCategory(store, id) {
  const category = (store.categories ?? []).find((item) => item.id === id);
  if (!category) {
    throw notFound('Category not found.');
  }
  return category;
}

function replaceCategory(draft, category) {
  const index = draft.categories.findIndex((item) => item.id === category.id);
  draft.categories[index] = category;
}

/** Lists categories together with their reference counts. */
export function listCategories({ store }) {
  const items = (store.data.categories ?? []).map((category) => ({
    ...structuredClone(category),
    inUse: categoryReferences(store.data, category.id),
  }));
  return { items };
}

/** Creates a user-defined category. */
export async function createCategory({ store, now = () => new Date() }, body) {
  const input = validate(body ?? {}, CREATE_SCHEMA);
  const timestamp = now().toISOString();
  const category = validateCategory({
    id: randomUUID(),
    ...input,
    archived: false,
    isDefault: false,
    createdAt: timestamp,
    updatedAt: timestamp,
  });

  await store.update((draft) => {
    draft.categories.push(structuredClone(category));
  });
  return category;
}

/**
 * Updates the editable fields of a category. The guards run on the draft,
 * inside the serialized update, so they see every change committed ahead of
 * this one.
 */
export async function updateCategory(
  { store, now = () => new Date() },
  id,
  body,
) {
  const changes = validate(body ?? {}, UPDATE_SCHEMA);
  const timestamp = now().toISOString();
  let updated;

  await store.update((draft) => {
    const current = findCategory(draft, id);

    if (changes.kind !== undefined && changes.kind !== current.kind) {
      const counts = assignedReferences(draft, id);
      if (hasReferences(counts)) {
        throw inUseError(
          'The category kind cannot change while it is referenced.',
          counts,
        );
      }
    }

    if (changes.group !== undefined && changes.group !== current.group) {
      const groupBudgets = dependentGroupBudgets(draft, current);
      if (groupBudgets > 0) {
        throw inUseError(
          'The category group cannot change while a group budget depends on it.',
          { budgets: groupBudgets },
        );
      }
    }

    updated = validateCategory({
      ...structuredClone(current),
      ...changes,
      updatedAt: timestamp,
    });
    replaceCategory(draft, updated);
  });
  return structuredClone(updated);
}

/**
 * Deletes a custom category that nothing references. Default categories are
 * never deleted (they can be archived instead) and neither is a category
 * that a transaction, a budget or a recurring rule depends on.
 */
export async function deleteCategory({ store }, id) {
  await store.update((draft) => {
    const category = findCategory(draft, id);
    const counts = categoryReferences(draft, id);

    if (category.isDefault) {
      throw inUseError('Default categories cannot be deleted.', counts, [
        {
          field: 'isDefault',
          message: 'Archive the category instead of deleting it.',
        },
      ]);
    }
    if (hasReferences(counts)) {
      throw inUseError('Category is in use.', counts);
    }

    draft.categories = draft.categories.filter((item) => item.id !== id);
  });
}

/** Sets the archived flag of a category. */
export async function archiveCategory(
  { store, now = () => new Date() },
  id,
  body,
) {
  const { archived } = validate(body ?? {}, ARCHIVE_SCHEMA);
  const timestamp = now().toISOString();
  let updated;

  await store.update((draft) => {
    updated = validateCategory({
      ...structuredClone(findCategory(draft, id)),
      archived,
      updatedAt: timestamp,
    });
    replaceCategory(draft, updated);
  });
  return structuredClone(updated);
}
