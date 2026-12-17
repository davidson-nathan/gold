import { AppError } from '../errors.js';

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
  return new AppError(
    'VALIDATION_ERROR',
    400,
    `Invalid date: ${String(value)}.`,
    [
      {
        field: 'date',
        message: 'Expected a valid calendar date (YYYY-MM-DD).',
      },
    ],
  );
}

function invalidMonth(value) {
  return new AppError(
    'VALIDATION_ERROR',
    400,
    `Invalid month: ${String(value)}.`,
    [{ field: 'month', message: 'Expected a valid month (YYYY-MM).' }],
  );
}

function invalidInteger(field, value) {
  return new AppError(
    'VALIDATION_ERROR',
    400,
    `Invalid ${field}: ${String(value)}.`,
    [{ field, message: 'Expected an integer.' }],
  );
}

/** Gregorian leap year test. */
export function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * Days in a month. Accepts `daysInMonth(2026, 2)` or `daysInMonth("2026-02")`.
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

/** Shifts a calendar date by months, clamping the day to the month length. */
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
  const match = typeof month === 'string' ? MONTH_PATTERN.exec(month) : null;
  if (!match) {
    throw invalidMonth(month);
  }
  const year = Number(match[1]);
  const monthNumber = Number(match[2]);
  if (year < 1 || monthNumber < 1 || monthNumber > 12) {
    throw invalidMonth(month);
  }
  return {
    start: `${month}-01`,
    end: `${month}-${pad(daysInMonth(year, monthNumber), 2)}`,
  };
}

/** Day of week of a calendar date, Sunday 0 through Saturday 6. */
export function weekday(date) {
  const day = toDayNumber(date);
  return (((day + 4) % 7) + 7) % 7;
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
