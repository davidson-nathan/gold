import { AppError } from '../errors.js';
import { addDays, fromDayNumber, toDayNumber, weekday } from './dates.js';

const DEFAULT_COVERAGE = Object.freeze({ startYear: 2020, endYear: 2030 });
const CALENDAR_TIMEZONE = 'America/Sao_Paulo';
const calendarHolidaySets = new WeakMap();

function outOfCoverage(date, coverage) {
  return new AppError(
    'CALENDAR_OUT_OF_COVERAGE',
    400,
    `Date ${date} is outside calendar coverage (${coverage.startYear}-${coverage.endYear}).`,
  );
}

function validateCoverage(coverage) {
  if (
    !coverage ||
    !Number.isInteger(coverage.startYear) ||
    !Number.isInteger(coverage.endYear) ||
    coverage.startYear < 1 ||
    coverage.endYear > 9999 ||
    coverage.startYear > coverage.endYear
  ) {
    throw new TypeError(
      'Calendar coverage must contain a valid start and end year.',
    );
  }
  return Object.freeze({
    startYear: coverage.startYear,
    endYear: coverage.endYear,
  });
}

function validateHoliday(date, coverage) {
  toDayNumber(date);
  const year = Number(date.slice(0, 4));
  if (year < coverage.startYear || year > coverage.endYear) {
    throw new RangeError(`Holiday ${date} is outside calendar coverage.`);
  }
}

function easterSunday(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function holidaysForYear(year) {
  const easter = easterSunday(year);
  const holidays = [
    `${year}-01-01`, // New Year's Day
    `${year}-04-21`, // Tiradentes Day
    `${year}-05-01`, // Labour Day
    `${year}-09-07`, // Independence Day
    `${year}-10-12`, // Our Lady of Aparecida
    `${year}-11-02`, // All Souls' Day
    `${year}-11-15`, // Republic Proclamation Day
    `${year}-12-25`, // Christmas Day
    addDays(easter, -48), // Carnival Monday
    addDays(easter, -47), // Carnival Tuesday
    addDays(easter, -2), // Good Friday
    addDays(easter, 60), // Corpus Christi
  ];
  if (year >= 2024) {
    holidays.push(`${year}-11-20`); // Black Awareness Day
  }
  return holidays;
}

/**
 * Creates an immutable calendar. `holidays` is the complete closure set for
 * this calendar, so callers can add or remove default closures explicitly.
 */
export function createCalendar({ version, holidays, coverage }) {
  if (typeof version !== 'string' || version.length === 0) {
    throw new TypeError('Calendar version must be a non-empty string.');
  }
  if (!Array.isArray(holidays)) {
    throw new TypeError(
      'Calendar holidays must be an array of YYYY-MM-DD dates.',
    );
  }
  const normalizedCoverage = validateCoverage(coverage);
  const sortedHolidays = [...new Set(holidays)].sort();
  for (const date of sortedHolidays) {
    validateHoliday(date, normalizedCoverage);
  }
  const calendar = Object.freeze({
    version,
    timezone: CALENDAR_TIMEZONE,
    coverage: normalizedCoverage,
    holidays: Object.freeze(sortedHolidays),
  });
  calendarHolidaySets.set(calendar, new Set(sortedHolidays));
  return calendar;
}

const defaultHolidays = [];
for (
  let year = DEFAULT_COVERAGE.startYear;
  year <= DEFAULT_COVERAGE.endYear;
  year += 1
) {
  defaultHolidays.push(...holidaysForYear(year));
}

/**
 * Starting reference only, not a verified complete B3 closure calendar.
 * Review against current B3 announcements and add exceptional closures.
 */
export const BR_EXCHANGE_CALENDAR_V1 = createCalendar({
  version: 'BR-EXCHANGE-REFERENCE-1',
  coverage: DEFAULT_COVERAGE,
  holidays: defaultHolidays,
});

function ensureCovered(date, calendar) {
  if (!calendarHolidaySets.has(calendar)) {
    throw new TypeError('Calendar must be created with createCalendar.');
  }
  toDayNumber(date);
  const year = Number(date.slice(0, 4));
  if (year < calendar.coverage.startYear || year > calendar.coverage.endYear) {
    throw outOfCoverage(date, calendar.coverage);
  }
}

/** Returns whether a date is an exchange business day. */
export function isBusinessDay(date, calendar = BR_EXCHANGE_CALENDAR_V1) {
  ensureCovered(date, calendar);
  return (
    weekday(date) !== 0 &&
    weekday(date) !== 6 &&
    !calendarHolidaySets.get(calendar).has(date)
  );
}

/** Returns the first business day strictly after `date`. */
export function nextBusinessDay(date, calendar = BR_EXCHANGE_CALENDAR_V1) {
  ensureCovered(date, calendar);
  let candidate = addDays(date, 1);
  while (true) {
    if (isBusinessDay(candidate, calendar)) return candidate;
    candidate = addDays(candidate, 1);
  }
}

/** Returns the first business day strictly before `date`. */
export function previousBusinessDay(date, calendar = BR_EXCHANGE_CALENDAR_V1) {
  ensureCovered(date, calendar);
  let candidate = addDays(date, -1);
  while (true) {
    if (isBusinessDay(candidate, calendar)) return candidate;
    candidate = addDays(candidate, -1);
  }
}

/**
 * Counts business days in [start, end): start is included and end is excluded.
 * Reversed ranges return the negative count of the corresponding forward range.
 */
export function businessDaysBetween(
  start,
  end,
  calendar = BR_EXCHANGE_CALENDAR_V1,
) {
  ensureCovered(start, calendar);
  ensureCovered(end, calendar);
  const direction = start <= end ? 1 : -1;
  let count = 0;
  for (
    let day = toDayNumber(start), endDay = toDayNumber(end);
    direction > 0 ? day < endDay : day > endDay;
    day += direction
  ) {
    if (isBusinessDay(fromDayNumber(day), calendar)) count += direction;
  }
  return count;
}

/** Alias for the business-day count in the half-open range [start, end). */
export function businessDayCount(
  start,
  end,
  calendar = BR_EXCHANGE_CALENDAR_V1,
) {
  return businessDaysBetween(start, end, calendar);
}
