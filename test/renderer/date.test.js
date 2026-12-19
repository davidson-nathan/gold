import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  daysInMonth,
  diffDays,
  formatDate,
  fromDayNumber,
  monthLabel,
  monthOf,
  monthRange,
  quarterRange,
  relativeDays,
  toDayNumber,
  today,
} from '../../src/lib/date.js';

describe('monthLabel', () => {
  it('renders a short month and year in en-US', () => {
    expect(monthLabel('2026-06', 'en-US')).toBe('Jun 2026');
  });

  it('renders the short month for another month', () => {
    expect(monthLabel('2026-01', 'en-US')).toBe('Jan 2026');
  });

  it('throws for an invalid month', () => {
    expect(() => monthLabel('2026-13')).toThrow(RangeError);
  });
});

describe('relativeDays', () => {
  it('labels the reference date as Today', () => {
    expect(relativeDays('2026-12-16', '2026-12-16')).toBe('Today');
  });

  it('labels the next day as Tomorrow', () => {
    expect(relativeDays('2026-12-17', '2026-12-16')).toBe('Tomorrow');
  });

  it('labels future distances in days', () => {
    expect(relativeDays('2026-12-21', '2026-12-16')).toBe('in 5 days');
  });

  it('labels past distances in days', () => {
    expect(relativeDays('2026-12-13', '2026-12-16')).toBe('3 days ago');
  });

  it('labels the previous day as Yesterday', () => {
    expect(relativeDays('2026-12-15', '2026-12-16')).toBe('Yesterday');
  });
});

describe('addMonths', () => {
  it('clamps a 31 day month to a shorter target month', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
  });

  it('clamps to a leap February', () => {
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29');
  });

  it('clamps backwards across a year boundary', () => {
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-28');
    expect(addMonths('2026-01-15', -1)).toBe('2025-12-15');
  });

  it('keeps a valid day when the target month is long enough', () => {
    expect(addMonths('2026-06-30', 1)).toBe('2026-07-30');
  });

  it('rejects a non-integer month shift', () => {
    expect(() => addMonths('2026-01-31', 1.5)).toThrow(RangeError);
  });
});

describe('monthRange', () => {
  it('returns the first and last day of a normal month', () => {
    expect(monthRange('2026-02')).toEqual({
      start: '2026-02-01',
      end: '2026-02-28',
    });
  });

  it('returns the leap day for a leap February', () => {
    expect(monthRange('2024-02')).toEqual({
      start: '2024-02-01',
      end: '2024-02-29',
    });
  });

  it('throws for an invalid month', () => {
    expect(() => monthRange('2026-00')).toThrow(RangeError);
  });
});

describe('quarterRange', () => {
  it('returns the quarter containing a month in the middle of the year', () => {
    expect(quarterRange('2026-06')).toEqual({
      start: '2026-04-01',
      end: '2026-06-30',
    });
  });

  it('returns a quarter crossing the year boundary', () => {
    expect(quarterRange('2026-01')).toEqual({
      start: '2026-01-01',
      end: '2026-03-31',
    });
  });
});

describe('calendar arithmetic', () => {
  it('converts between dates and day numbers', () => {
    const day = toDayNumber('2026-12-16');
    expect(fromDayNumber(day)).toBe('2026-12-16');
  });

  it('adds days across a month boundary', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('reports signed day differences', () => {
    expect(diffDays('2026-12-21', '2026-12-16')).toBe(5);
    expect(diffDays('2026-12-13', '2026-12-16')).toBe(-3);
  });

  it('reports leap year month lengths', () => {
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth('2026-02')).toBe(28);
  });

  it('extracts the month and formats a date without shifting the day', () => {
    expect(monthOf('2026-12-16')).toBe('2026-12');
    expect(formatDate('2026-12-16', 'en-US')).toBe('Dec 16, 2026');
  });

  it('formats today as a calendar date', () => {
    expect(today(new Date(2026, 11, 16, 23, 30))).toBe('2026-12-16');
  });

  it('rejects an invalid calendar date', () => {
    expect(() => addDays('2026-02-30', 1)).toThrow(RangeError);
  });
});
