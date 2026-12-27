import { randomUUID } from 'node:crypto';
import { today as todayOf } from '../domain/dates.js';
import {
  detectRecurringBills,
  normalizePayee,
} from '../domain/recurring-detection.js';
import { AppError } from '../errors.js';
import { validateStore } from '../store/schema.js';
import { validate } from '../validation.js';
import { createRecurring } from './recurring.js';

const HASH = {
  type: 'string',
  required: true,
  check: (value) => /^[0-9a-f]{64}$/.test(value),
};
const REFERENCE = { suggestionKey: HASH, fingerprint: HASH };

function currentSuggestion(data, reference, today) {
  const match = detectRecurringBills(data, today).find(
    (item) =>
      item.suggestionKey === reference.suggestionKey &&
      item.fingerprint === reference.fingerprint,
  );
  if (!match)
    throw new AppError(
      'SUGGESTION_CHANGED',
      409,
      'This suggestion has changed or already has a rule. Refresh the list.',
    );
  return match;
}

export function listRecurringSuggestions({ store, now = () => new Date() }) {
  return { items: detectRecurringBills(store.data, todayOf(now())) };
}

export async function dismissRecurringSuggestion(
  { store, now = () => new Date() },
  body,
) {
  const reference = validate(body, REFERENCE);
  await store.update((draft) => {
    currentSuggestion(draft, reference, todayOf(now()));
    draft.recurringDismissals = (draft.recurringDismissals ?? []).filter(
      (item) => item.suggestionKey !== reference.suggestionKey,
    );
    draft.recurringDismissals.push({ id: randomUUID(), ...reference });
    validateStore(draft);
  });
  return { dismissed: true };
}

export async function confirmRecurringSuggestion(
  { store, now = () => new Date() },
  body,
) {
  const reference = validate(body, {
    ...REFERENCE,
    rule: { type: 'object', required: true },
  });
  const { rule } = reference;
  return createRecurring(
    {
      store,
      now,
      beforeCreate(draft) {
        const today = todayOf(now());
        const suggestion = currentSuggestion(draft, reference, today);
        if (
          !['bill', 'subscription'].includes(rule.type) ||
          rule.accountId !== suggestion.accountId ||
          normalizePayee(rule.payee) !== normalizePayee(suggestion.payee) ||
          typeof rule.startDate !== 'string' ||
          rule.startDate < today ||
          rule.startDate <= suggestion.lastObservedDate
        ) {
          throw new AppError(
            'VALIDATION_ERROR',
            400,
            'Use the suggested payee and account and a future occurrence date.',
          );
        }
      },
    },
    rule,
  );
}
