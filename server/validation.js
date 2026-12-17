import { CURRENCIES } from './config.js';
import { AppError } from './errors.js';
import { daysInMonth } from './domain/dates.js';

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_PATTERN = /^(\d{4})-(\d{2})$/;
const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const CURRENCY_CODES = Object.freeze([...CURRENCIES]);

/**
 * True when the value is a real calendar date written as YYYY-MM-DD.
 * Day and month are range checked, so impossible dates such as 2026-02-30
 * and 2026-13-01 are rejected.
 */
export function isValidDate(value) {
  if (typeof value !== 'string') {
    return false;
  }
  const match = DATE_PATTERN.exec(value);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1) {
    return false;
  }
  return day <= daysInMonth(year, month);
}

/** True when the value is a month written as YYYY-MM with month 01 to 12. */
export function isValidMonth(value) {
  if (typeof value !== 'string') {
    return false;
  }
  const match = MONTH_PATTERN.exec(value);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  return year >= 1 && month >= 1 && month <= 12;
}

/** True when the value is a canonical lowercase or uppercase UUID v4. */
export function isValidUuid(value) {
  return typeof value === 'string' && UUID_V4_PATTERN.test(value);
}

/** True when the value is one of the supported currency codes. */
export function isValidCurrency(value) {
  return typeof value === 'string' && CURRENCIES.includes(value);
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const TYPE_VALIDATORS = {
  string: (value) => typeof value === 'string',
  number: (value) => typeof value === 'number' && Number.isFinite(value),
  boolean: (value) => typeof value === 'boolean',
  array: (value) => Array.isArray(value),
  object: (value) => isPlainObject(value),
  date: isValidDate,
  month: isValidMonth,
  uuid: isValidUuid,
  currency: isValidCurrency,
};

const TYPE_MESSAGES = {
  string: 'Expected a string.',
  number: 'Expected a number.',
  boolean: 'Expected a boolean.',
  array: 'Expected an array.',
  object: 'Expected an object.',
  date: 'Expected a valid date (YYYY-MM-DD).',
  month: 'Expected a valid month (YYYY-MM).',
  uuid: 'Expected a valid UUID v4.',
  currency: `Expected one of: ${CURRENCIES.join(', ')}.`,
};

const FORMAT_RULES = {
  date: {
    test: isValidDate,
    message: 'Expected a valid date (YYYY-MM-DD).',
  },
  month: {
    test: isValidMonth,
    message: 'Expected a valid month (YYYY-MM).',
  },
  uuid: {
    test: isValidUuid,
    message: 'Expected a valid UUID v4.',
  },
};

function matchesType(type, value) {
  const validator = TYPE_VALIDATORS[type];
  if (!validator) {
    throw new Error(`Unknown validation type: ${type}.`);
  }
  return validator(value);
}

function typeMessage(type) {
  const message = TYPE_MESSAGES[type];
  if (!message) {
    throw new Error(`Unknown validation type: ${type}.`);
  }
  return message;
}

function joinPath(prefix, key) {
  return prefix ? `${prefix}.${key}` : key;
}

/**
 * Validates one value against one rule and returns { present, value }.
 * Violations are appended to `details`; no error is thrown here.
 */
function validateField(raw, rule, field, parent, details) {
  const {
    type,
    required = false,
    nullable = false,
    enum: allowed,
    min,
    max,
    int = false,
    minLength,
    maxLength,
    minItems,
    maxItems,
    trim = false,
    items,
    schema,
    check,
    message,
    format,
    default: fallback,
  } = rule;

  if (raw === undefined) {
    if (required) {
      details.push({ field, message: 'Field is required.' });
      return { present: false };
    }
    if (fallback !== undefined) {
      return { present: true, value: fallback };
    }
    return { present: false };
  }

  if (raw === null) {
    if (nullable) {
      return { present: true, value: null };
    }
    details.push({ field, message: 'Field must not be null.' });
    return { present: false };
  }

  const value = trim && typeof raw === 'string' ? raw.trim() : raw;

  if (type !== undefined && !matchesType(type, value)) {
    details.push({ field, message: typeMessage(type) });
    return { present: false };
  }

  if (required && typeof value === 'string' && value.length === 0) {
    details.push({ field, message: 'Must not be empty.' });
    return { present: false };
  }

  if (format !== undefined) {
    const formatRule = FORMAT_RULES[format];
    if (!formatRule) {
      throw new Error(`Unknown validation format: ${format}.`);
    }
    if (!formatRule.test(value)) {
      details.push({ field, message: formatRule.message });
      return { present: false };
    }
  }

  if (typeof value === 'number') {
    if (int && !Number.isInteger(value)) {
      details.push({ field, message: 'Must be an integer.' });
    }
    if (min !== undefined && value < min) {
      details.push({ field, message: `Must be at least ${min}.` });
    }
    if (max !== undefined && value > max) {
      details.push({ field, message: `Must be at most ${max}.` });
    }
  }

  if (allowed !== undefined) {
    if (!allowed.includes(value)) {
      details.push({
        field,
        message: `Must be one of: ${allowed.join(', ')}.`,
      });
      return { present: false };
    }
  }

  if (typeof value === 'string') {
    if (minLength !== undefined && value.length < minLength) {
      details.push({
        field,
        message: `Must be at least ${minLength} characters.`,
      });
    }
    if (maxLength !== undefined && value.length > maxLength) {
      details.push({
        field,
        message: `Must be at most ${maxLength} characters.`,
      });
    }
  }

  let normalized = value;

  if (schema !== undefined) {
    if (!isPlainObject(value)) {
      details.push({ field, message: 'Expected an object.' });
      return { present: false };
    }
    normalized = validateObject(value, schema, field, details);
  }

  if (items !== undefined) {
    if (!Array.isArray(value)) {
      details.push({ field, message: 'Expected an array.' });
      return { present: false };
    }
    if (minItems !== undefined && value.length < minItems) {
      details.push({
        field,
        message: `Must contain at least ${minItems} items.`,
      });
    }
    if (maxItems !== undefined && value.length > maxItems) {
      details.push({
        field,
        message: `Must contain at most ${maxItems} items.`,
      });
    }
    normalized = value.map((item, index) => {
      const outcome = validateField(
        item,
        items,
        `${field}[${index}]`,
        value,
        details,
      );
      return outcome.present ? outcome.value : item;
    });
  }

  if (typeof check === 'function') {
    const outcome = check(normalized, parent);
    if (outcome === false || typeof outcome === 'string') {
      details.push({
        field,
        message:
          typeof outcome === 'string'
            ? outcome
            : (message ?? 'Value is not valid.'),
      });
    }
  }

  return { present: true, value: normalized };
}

function validateObject(value, schema, prefix, details) {
  if (!isPlainObject(value)) {
    details.push({ field: prefix || 'body', message: 'Expected an object.' });
    return undefined;
  }

  const result = {};

  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(schema, key)) {
      details.push({ field: joinPath(prefix, key), message: 'Unknown field.' });
    }
  }

  for (const [key, rule] of Object.entries(schema)) {
    const field = joinPath(prefix, key);
    const outcome = validateField(
      Object.hasOwn(value, key) ? value[key] : undefined,
      rule,
      field,
      value,
      details,
    );
    if (outcome.present) {
      result[key] = outcome.value;
    }
  }

  return result;
}

/**
 * Validates `value` against a declarative field schema.
 *
 * Every field rule supports: `type` (string, number, boolean, array, object,
 * date, month, uuid, currency), `required`, `nullable`, `enum`, `min`, `max`,
 * `int`, `minLength`, `maxLength`, `minItems`, `maxItems`, `trim`, `items`
 * (rule for every array item), `schema` (nested object schema), `format`
 * (date, month, uuid), `check` (predicate; false or a message string fails),
 * `message` (message used when `check` fails) and `default`.
 *
 * A required string must be non-empty after trimming. `min` and `max` apply
 * to numbers; `minLength` and `maxLength` apply to strings.
 *
 * Returns the normalized value (trimmed strings, nested objects, array items)
 * with only the schema fields. Unknown fields, missing required fields and
 * every other violation are collected in `details`, then one
 * AppError("VALIDATION_ERROR", 400) is thrown. Validation is not fail-fast.
 */
export function validate(value, schema) {
  if (!isPlainObject(schema)) {
    throw new Error('Validation schema must be an object.');
  }
  const details = [];
  const normalized = validateObject(value, schema, '', details);
  if (details.length > 0) {
    throw new AppError(
      'VALIDATION_ERROR',
      400,
      'Request is not valid.',
      details,
    );
  }
  return normalized;
}

/**
 * Rule builders for the common entity fields. Each builder accepts overrides
 * merged over the defaults, so `rules.date({ nullable: true })` is a nullable
 * date and `rules.text(80)` is a required trimmed string of at most 80 chars.
 */
export const rules = Object.freeze({
  currency: (extra = {}) => ({ type: 'currency', required: true, ...extra }),
  date: (extra = {}) => ({ type: 'date', required: true, ...extra }),
  month: (extra = {}) => ({ type: 'month', required: true, ...extra }),
  uuid: (extra = {}) => ({ type: 'uuid', required: true, ...extra }),
  money: (extra = {}) => ({
    type: 'number',
    int: true,
    required: true,
    ...extra,
  }),
  text: (maxLength, extra = {}) => ({
    type: 'string',
    required: true,
    trim: true,
    maxLength,
    ...extra,
  }),
});
