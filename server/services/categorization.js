import { randomUUID } from 'node:crypto';
import { suggestCategory } from '../domain/categorization.js';
import { AppError, notFound } from '../errors.js';
import { validateStore } from '../store/schema.js';
import { validate } from '../validation.js';

const RULE_SCHEMA = Object.freeze({
  payee: {
    type: 'string',
    required: true,
    trim: true,
    maxLength: 80,
  },
  kind: {
    type: 'string',
    required: true,
    enum: ['income', 'expense'],
  },
  categoryId: { type: 'uuid', required: true },
});

function fieldError(message, field, detail) {
  return new AppError('VALIDATION_ERROR', 400, message, [
    { field, message: detail },
  ]);
}

function foldPayee(payee) {
  return payee.trim().toLowerCase();
}

function checkCategory(store, categoryId, kind) {
  const category = (store.categories ?? []).find(
    (item) => item.id === categoryId,
  );
  if (!category) {
    throw fieldError(
      'Category is not valid.',
      'categoryId',
      'Category does not exist.',
    );
  }
  if (category.kind !== kind) {
    throw fieldError(
      'Category is not valid.',
      'categoryId',
      `Expected a ${kind} category.`,
    );
  }
}

export function suggest(store, query) {
  return suggestCategory(store.data, query);
}

export function listRules(store) {
  return [...(store.data.categoryRules ?? [])].sort(
    (left, right) =>
      foldPayee(left.payee).localeCompare(foldPayee(right.payee)) ||
      left.kind.localeCompare(right.kind),
  );
}

export async function saveRule(store, now, body) {
  const input = validate(body ?? {}, RULE_SCHEMA);
  const timestamp = now().toISOString();
  let savedRule;

  await store.update((draft) => {
    checkCategory(draft, input.categoryId, input.kind);
    const foldedPayee = foldPayee(input.payee);
    const existing = (draft.categoryRules ?? []).find(
      (rule) =>
        rule.kind === input.kind && foldPayee(rule.payee) === foldedPayee,
    );

    if (existing) {
      existing.categoryId = input.categoryId;
      existing.updatedAt = timestamp;
      savedRule = existing;
    } else {
      savedRule = {
        id: randomUUID(),
        payee: input.payee,
        kind: input.kind,
        categoryId: input.categoryId,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      draft.categoryRules.push(savedRule);
    }
    validateStore(draft);
  });

  return savedRule;
}

export async function deleteRule(store, id) {
  await store.update((draft) => {
    const index = (draft.categoryRules ?? []).findIndex(
      (rule) => rule.id === id,
    );
    if (index === -1) {
      throw notFound('Category rule does not exist.');
    }
    draft.categoryRules.splice(index, 1);
    validateStore(draft);
  });
}
