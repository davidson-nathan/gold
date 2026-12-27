import { randomUUID } from 'node:crypto';
import { monthOf, today } from '../domain/dates.js';
import { monthlyReview } from '../domain/monthly-review.js';
import { AppError, notFound } from '../errors.js';
import { validateStore } from '../store/schema.js';
import { isValidMonth, isValidUuid, validate } from '../validation.js';

function requireMonth(month) {
  if (!isValidMonth(month))
    throw new AppError('VALIDATION_ERROR', 400, 'Choose a valid month.');
  return month;
}

const noteSchema = {
  note: { type: 'string', maxLength: 10000, required: true },
};
const reviewSchema = {
  ...noteSchema,
  fingerprint: {
    type: 'string',
    required: true,
    check: (v) => /^[0-9a-f]{64}$/.test(v) || 'Expected a review fingerprint.',
  },
};
// An empty note is valid.
const inputNoteSchema = {
  note: { type: 'string', maxLength: 10000, default: '' },
};

export function getMonthlyReview({ store, now = () => new Date() }, month) {
  return monthlyReview(
    store.data,
    requireMonth(month ?? monthOf(today(now()))),
    today(now()),
  );
}

export async function saveMonthlyReview(
  { store, now = () => new Date() },
  month,
  body,
  markReviewed = false,
) {
  requireMonth(month);
  const input = validate(
    body ?? {},
    markReviewed
      ? { ...reviewSchema, note: inputNoteSchema.note }
      : inputNoteSchema,
  );
  const timestamp = now().toISOString();
  await store.update((draft) => {
    const current = draft.monthlyReviews
      .filter((r) => r.month === month)
      .at(-1);
    const model = monthlyReview(draft, month, today(now()));
    if (markReviewed && input.fingerprint !== model.fingerprint)
      throw new AppError(
        'REVIEW_CHANGED',
        409,
        'The source data changed. Reload the review before marking it reviewed.',
      );
    if (markReviewed && current?.state === 'reviewed' && !model.review.stale)
      throw new AppError(
        'REVIEW_STATE',
        409,
        'This month is already reviewed. Reopen it first.',
      );
    if (!markReviewed && current?.state === 'reviewed')
      throw new AppError(
        'REVIEW_STATE',
        409,
        'Reopen the review before editing its note.',
      );
    if (!markReviewed && current?.state === 'draft') {
      current.note = input.note;
      current.updatedAt = timestamp;
    } else {
      draft.monthlyReviews.push({
        id: randomUUID(),
        month,
        state: markReviewed ? 'reviewed' : 'draft',
        note: input.note,
        reviewedAt: markReviewed ? timestamp : null,
        reopenedAt: null,
        fingerprint: markReviewed ? model.fingerprint : null,
        assumptions: markReviewed ? model.assumptions : null,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
    }
    validateStore(draft);
  });
  return getMonthlyReview({ store, now }, month);
}

export async function reopenMonthlyReview(
  { store, now = () => new Date() },
  month,
) {
  requireMonth(month);
  const timestamp = now().toISOString();
  await store.update((draft) => {
    const current = draft.monthlyReviews
      .filter((r) => r.month === month)
      .at(-1);
    if (current?.state !== 'reviewed')
      throw new AppError(
        'REVIEW_STATE',
        409,
        'There is no reviewed month to reopen.',
      );
    draft.monthlyReviews.push({
      ...structuredClone(current),
      id: randomUUID(),
      state: 'reopened',
      reopenedAt: timestamp,
      updatedAt: timestamp,
    });
    validateStore(draft);
  });
  return getMonthlyReview({ store, now }, month);
}

const policySchema = {
  startMonth: { type: 'month', required: true },
  mode: { type: 'string', required: true, enum: ['surplus', 'signed'] },
  currency: { type: 'currency' },
};

export async function setCarryover(
  { store, now = () => new Date() },
  categoryId,
  body,
  remove = false,
  month,
) {
  if (month !== undefined) requireMonth(month);
  if (!isValidUuid(categoryId))
    throw new AppError('VALIDATION_ERROR', 400, 'Choose a valid category.');
  const input = remove ? null : validate(body ?? {}, policySchema);
  await store.update((draft) => {
    const category = draft.categories.find(
      (c) => c.id === categoryId && c.kind === 'expense',
    );
    if (!category) throw notFound('Expense category not found.');
    const current = draft.budgetCarryovers.find(
      (p) => p.categoryId === categoryId,
    );
    draft.budgetCarryovers = draft.budgetCarryovers.filter(
      (p) => p.categoryId !== categoryId,
    );
    if (input)
      draft.budgetCarryovers.push({
        id: current?.id ?? randomUUID(),
        categoryId,
        startMonth: input.startMonth,
        mode: input.mode,
        currency:
          input.currency ?? current?.currency ?? draft.settings.currency,
      });
    validateStore(draft);
  });
  return getMonthlyReview({ store, now }, month);
}
