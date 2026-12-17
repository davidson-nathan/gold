import { MAX_PRICE_SYMBOLS } from '../config.js';
import { today } from '../domain/dates.js';
import { AppError } from '../errors.js';
import { validateStore } from '../store/schema.js';
import { rules, validate } from '../validation.js';

const SYMBOL_PATTERN = /^[A-Z0-9._-]+$/;

const PRICE_SCHEMA = Object.freeze({
  symbol: {
    type: 'string',
    required: true,
    trim: true,
    maxLength: 20,
    check: (value) =>
      SYMBOL_PATTERN.test(value)
        ? true
        : 'Expected an uppercase symbol of 1 to 20 characters (A-Z, 0-9, dot, underscore, hyphen).',
  },
  price: rules.money({ min: 1 }),
  currency: rules.currency(),
});

function normalizeSymbol(body) {
  if (body && typeof body === 'object' && typeof body.symbol === 'string') {
    return { ...body, symbol: body.symbol.trim().toUpperCase() };
  }
  return body;
}

/**
 * Records one manual price for a symbol. The entry keeps the quote currency
 * of the symbol, so a different currency is rejected; every accepted update
 * sets the source to manual, stamps the injected clock and appends a history
 * point. An unknown symbol is stored so a holding can reference it later.
 */
export async function updatePrice({ store, now = () => new Date() }, body) {
  const input = validate(normalizeSymbol(body ?? {}), PRICE_SCHEMA);
  const current = now();
  const timestamp = current.toISOString();
  const date = today(current);
  let entry;

  await store.update((draft) => {
    const existing = draft.prices[input.symbol];
    if (existing && existing.currency !== input.currency) {
      throw new AppError('VALIDATION_ERROR', 400, 'Price is not valid.', [
        {
          field: 'currency',
          message: `Expected the quote currency (${existing.currency}).`,
        },
      ]);
    }

    if (!existing && Object.keys(draft.prices).length >= MAX_PRICE_SYMBOLS) {
      throw new AppError('VALIDATION_ERROR', 400, 'Price is not valid.', [
        {
          field: 'symbol',
          message: `The price map is limited to ${MAX_PRICE_SYMBOLS} symbols.`,
        },
      ]);
    }

    if (existing) {
      existing.price = input.price;
      existing.updatedAt = timestamp;
      existing.source = 'manual';
      existing.history = [
        ...(existing.history ?? []),
        { date, price: input.price },
      ];
      entry = existing;
    } else {
      entry = {
        currency: input.currency,
        price: input.price,
        updatedAt: timestamp,
        source: 'manual',
        history: [{ date, price: input.price }],
      };
      draft.prices[input.symbol] = entry;
    }

    validateStore(draft);
  });

  return structuredClone(entry);
}
