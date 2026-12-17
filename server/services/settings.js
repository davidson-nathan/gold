import { validateFxRates } from '../domain/money.js';
import { SETTINGS_SCHEMA, validateSettings } from '../store/schema.js';
import { validate } from '../validation.js';

const OPTIONAL_RULES = Object.fromEntries(
  Object.entries(SETTINGS_SCHEMA).map(([key, rule]) => [
    key,
    { ...rule, required: false },
  ]),
);

// Every exchange rate problem is reported on fxRates itself rather than on a
// nested key, so a client can mark the single rates field as invalid.
const PARTIAL_SETTINGS_SCHEMA = Object.freeze({
  ...OPTIONAL_RULES,
  fxRates: {
    type: 'object',
    check: (value) => {
      try {
        validateFxRates(value);
        return true;
      } catch (error) {
        return error.details?.[0]?.message ?? 'Exchange rates are not valid.';
      }
    },
  },
});

/** Returns the full settings object of a store. */
export function getSettings({ store }) {
  return structuredClone(store.data.settings);
}

/**
 * Applies a partial settings update. Only the provided fields change and the
 * patch is validated before anything is committed, so a rejected update
 * leaves every setting untouched. The base currency may change at any time
 * because each stored amount names its own currency.
 */
export async function updateSettings({ store }, patch) {
  const changes = validate(patch ?? {}, PARTIAL_SETTINGS_SCHEMA);
  await store.update((draft) => {
    draft.settings = validateSettings({ ...draft.settings, ...changes });
  });
  return structuredClone(store.data.settings);
}
