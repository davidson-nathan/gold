/**
 * Pure calendar helpers for the renderer.
 *
 * Persisted dates are local calendar strings in the YYYY-MM-DD form and
 * months use YYYY-MM. Arithmetic runs through UTC day numbers so daylight
 * saving changes never shift a calendar day.
 */

const MS_PER_DAY = 86_400_000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_PATTERN = /^(\d{4})-(\d{2})$/;
const MONTH_LENGTHS = Object.freeze([
  31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31,
]);

function pad(value, length) {
  return String(value).padStart(length, '0');
}

function formatParts(year, month, day) {
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

function invalidDate(value) {
  return new RangeError(`Invalid date: ${String(value)}`);
}

function invalidMonth(value) {
  return new RangeError(`Invalid month: ${String(value)}`);
}

function invalidInteger(field, value) {
  return new RangeError(`Invalid ${field}: ${String(value)}`);
}

/** Gregorian leap year test. */
export function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * Days in a month. Accepts `daysInMonth(2026, 2)` or `daysInMonth("2026-02")`.
 *
 * @param {number|string} yearOrMonth year number or YYYY-MM month
 * @param {number} [maybeMonth] month number when the first argument is a year
 * @returns {number} number of days in the month
 */
export function daysInMonth(yearOrMonth, maybeMonth) {
  let year;
  let month;
  let source;

  if (typeof yearOrMonth === 'string') {
    source = yearOrMonth;
    const match = MONTH_PATTERN.exec(yearOrMonth);
    if (!match) {
      throw invalidMonth(yearOrMonth);
    }
    year = Number(match[1]);
    month = Number(match[2]);
  } else {
    year = yearOrMonth;
    month = maybeMonth;
    source = `${year}-${month}`;
  }

  if (
    !Number.isInteger(year) ||
    year < 1 ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12
  ) {
    throw invalidMonth(source);
  }

  if (month === 2 && isLeapYear(year)) {
    return 29;
  }
  return MONTH_LENGTHS[month - 1];
}

function parseDate(value) {
  const match = typeof value === 'string' ? DATE_PATTERN.exec(value) : null;
  if (!match) {
    throw invalidDate(value);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1) {
    throw invalidDate(value);
  }
  if (day > daysInMonth(year, month)) {
    throw invalidDate(value);
  }
  return { year, month, day };
}

function parseMonth(value) {
  const match = typeof value === 'string' ? MONTH_PATTERN.exec(value) : null;
  if (!match) {
    throw invalidMonth(value);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (year < 1 || month < 1 || month > 12) {
    throw invalidMonth(value);
  }
  return { year, month };
}

/** Whole days between the Unix epoch and a calendar date. */
export function toDayNumber(date) {
  const { year, month, day } = parseDate(date);
  const utc = new Date(Date.UTC(2000, 0, 1));
  utc.setUTCHours(0, 0, 0, 0);
  utc.setUTCFullYear(year, month - 1, day);
  return Math.round(utc.getTime() / MS_PER_DAY);
}

/** Calendar date for a whole day number, inverse of `toDayNumber`. */
export function fromDayNumber(dayNumber) {
  if (!Number.isSafeInteger(dayNumber)) {
    throw invalidInteger('dayNumber', dayNumber);
  }
  const date = new Date(dayNumber * MS_PER_DAY);
  if (Number.isNaN(date.getTime())) {
    throw invalidInteger('dayNumber', dayNumber);
  }
  return formatParts(
    date.getUTCFullYear(),
    date.getUTCMonth() + 1,
    date.getUTCDate(),
  );
}

/** Shifts a calendar date by a number of whole days. */
export function addDays(date, amount) {
  if (!Number.isSafeInteger(amount)) {
    throw invalidInteger('amount', amount);
  }
  return fromDayNumber(toDayNumber(date) + amount);
}

/** Whole days from `other` to `date` (positive when `date` is later). */
export function diffDays(date, other) {
  return toDayNumber(date) - toDayNumber(other);
}

/**
 * Shifts a calendar date by months, clamping the day to the target month
 * length. Matches the server calendar helper for the same inputs.
 */
export function addMonths(date, amount) {
  if (!Number.isSafeInteger(amount)) {
    throw invalidInteger('amount', amount);
  }
  const { year, month, day } = parseDate(date);
  const total = year * 12 + (month - 1) + amount;
  const targetYear = Math.floor(total / 12);
  const targetMonth = (((total % 12) + 12) % 12) + 1;
  const targetDay = Math.min(day, daysInMonth(targetYear, targetMonth));
  return formatParts(targetYear, targetMonth, targetDay);
}

/** First and last calendar date of a YYYY-MM month. */
export function monthRange(month) {
  const { year, month: monthNumber } = parseMonth(month);
  return {
    start: `${month}-01`,
    end: `${month}-${pad(daysInMonth(year, monthNumber), 2)}`,
  };
}

/** First and last calendar date of the quarter containing a YYYY-MM month. */
export function quarterRange(month) {
  const { year, month: monthNumber } = parseMonth(month);
  const firstMonth = Math.floor((monthNumber - 1) / 3) * 3 + 1;
  const lastMonth = firstMonth + 2;
  return {
    start: `${pad(year, 4)}-${pad(firstMonth, 2)}-01`,
    end: monthRange(`${pad(year, 4)}-${pad(lastMonth, 2)}`).end,
  };
}

/** YYYY-MM of a calendar date. */
export function monthOf(date) {
  const { year, month } = parseDate(date);
  return `${pad(year, 4)}-${pad(month, 2)}`;
}

/** Local calendar date of an instant, in the YYYY-MM-DD form. */
export function today(now = new Date()) {
  const date = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(date.getTime())) {
    throw invalidDate(now);
  }
  return formatParts(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

/** Formats a calendar date for a locale without shifting the calendar day. */
export function formatDate(date, locale = 'en-US') {
  const utc = new Date(toDayNumber(date) * MS_PER_DAY);
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(utc);
}

/**
 * Formats a YYYY-MM month as a short label such as "Jun 2026".
 *
 * @param {string} month month in the YYYY-MM form
 * @param {string} [locale] BCP 47 locale, en-US by default
 * @returns {string} short month and year
 */
export function monthLabel(month, locale = 'en-US') {
  const { year, month: monthNumber } = parseMonth(month);
  const date = new Date(Date.UTC(year, monthNumber - 1, 1));
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

/**
 * Describes the distance between two calendar dates in English.
 *
 * @param {string} target calendar date in the YYYY-MM-DD form
 * @param {string} [reference] comparison date, today by default
 * @returns {string} Today, Tomorrow, Yesterday, in N days or N days ago
 */
export function relativeDays(target, reference = today()) {
  const delta = diffDays(target, reference);
  if (delta === 0) {
    return 'Today';
  }
  if (delta === 1) {
    return 'Tomorrow';
  }
  if (delta === -1) {
    return 'Yesterday';
  }
  return delta > 0 ? `in ${delta} days` : `${Math.abs(delta)} days ago`;
}
