/**
 * Calendar helpers bound to the application locale.
 *
 * Every pure helper from the date library is re-exported unchanged; the
 * locale-aware ones use the locale from the app store.
 */
import { useAppStore } from '../stores/app.js';
import * as dateHelpers from '../lib/date.js';

export function useDate() {
  const store = useAppStore();

  return {
    ...dateHelpers,
    /**
     * @param {string} date calendar date in the YYYY-MM-DD form
     * @returns {string} localized date
     */
    formatDate: (date) => dateHelpers.formatDate(date, store.locale),
    /**
     * @param {string} month month in the YYYY-MM form
     * @returns {string} localized short month and year
     */
    monthLabel: (month) => dateHelpers.monthLabel(month, store.locale),
    /**
     * @param {string} target calendar date
     * @param {string} [reference] comparison date, today by default
     * @returns {string} relative description
     */
    relativeDays: (target, reference) =>
      dateHelpers.relativeDays(target, reference),
  };
}
