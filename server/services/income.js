import { incomePlan } from '../domain/income.js';
import { AppError } from '../errors.js';
import { isValidMonth } from '../validation.js';

function monthError(value) {
  return new AppError('VALIDATION_ERROR', 400, 'Month is not valid.', [
    {
      field: 'month',
      message: `Invalid month: ${String(value)}. Expected YYYY-MM.`,
    },
  ]);
}

function queryString(value) {
  const text = Array.isArray(value) ? value[0] : value;
  return typeof text === 'string' && text.length > 0 ? text : undefined;
}

/**
 * Returns the income plan of one month. `month` is required as a YYYY-MM query
 * parameter; the aggregates are in the base currency and each rule keeps its
 * native amount, currency and allocation split.
 */
export function getIncomePlan({ store }, query = {}) {
  const month = queryString(query.month);
  if (!isValidMonth(month)) {
    throw monthError(month);
  }
  return incomePlan(store.data, month);
}
