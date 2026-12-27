import { AppError } from '../errors.js';
import { validateFxRates } from '../domain/money.js';
import { SETTINGS_SCHEMA, validateSettings } from '../store/schema.js';
import { validate } from '../validation.js';
import { DEVICE_FIELDS } from '../store/device-preferences.js';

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
  const settings = structuredClone(store.data.settings);
  const device = store.device?.value;
  if (device) Object.assign(settings, device);
  return settings;
}

/**
 * Applies a partial settings update. Only the provided fields change and the
 * patch is validated before anything is committed, so a rejected update
 * leaves every setting untouched. The base currency may change at any time
 * because each stored amount names its own currency.
 */
export async function updateSettings({ store }, patch) {
  const settingsPatch =
    typeof patch === 'object' && patch !== null && !Array.isArray(patch)
      ? Object.fromEntries(
          Object.entries(patch).filter(
            ([key]) => !['demoProfile', 'bookType'].includes(key),
          ),
        )
      : (patch ?? {});
  const changes = validate(settingsPatch, PARTIAL_SETTINGS_SCHEMA);
  if (
    store.data.settings.bookType === 'business' &&
    changes.currency &&
    changes.currency !== store.data.settings.currency
  ) {
    throw new AppError(
      'BUSINESS_CONFLICT',
      409,
      'Business accounting currency cannot be changed.',
    );
  }
  const deviceChanges = Object.fromEntries(
    Object.entries(changes).filter(([key]) => DEVICE_FIELDS.includes(key)),
  );
  const bookChanges = Object.fromEntries(
    Object.entries(changes).filter(([key]) => !DEVICE_FIELDS.includes(key)),
  );
  validateSettings({ ...store.data.settings, ...changes });
  if (Object.keys(deviceChanges).length > 0 && store.device?.update) {
    await store.device.update(deviceChanges);
  }
  if (Object.keys(bookChanges).length > 0 || !store.device?.update) {
    await store.update((draft) => {
      draft.settings = validateSettings({
        ...draft.settings,
        ...(store.device?.value ?? {}),
        ...bookChanges,
      });
    });
  }
  return getSettings({ store });
}
