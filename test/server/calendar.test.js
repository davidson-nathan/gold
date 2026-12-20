import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BR_EXCHANGE_CALENDAR_V1,
  businessDayCount,
  businessDaysBetween,
  createCalendar,
  isBusinessDay,
  nextBusinessDay,
  previousBusinessDay,
} from '../../server/domain/calendar.js';

describe('business-day calendar', () => {
  it('exposes the version, timezone, and bounded coverage', () => {
    assert.equal(BR_EXCHANGE_CALENDAR_V1.version, 'BR-EXCHANGE-REFERENCE-1');
    assert.equal(BR_EXCHANGE_CALENDAR_V1.timezone, 'America/Sao_Paulo');
    assert.deepEqual(BR_EXCHANGE_CALENDAR_V1.coverage, {
      startYear: 2020,
      endYear: 2030,
    });
    assert.deepEqual(
      BR_EXCHANGE_CALENDAR_V1.holidays,
      [...BR_EXCHANGE_CALENDAR_V1.holidays].sort(),
    );
  });

  it('excludes weekends and Easter-relative exchange closures', () => {
    assert.equal(isBusinessDay('2024-06-15'), false);
    assert.equal(isBusinessDay('2024-06-16'), false);
    assert.equal(isBusinessDay('2024-02-12'), false);
    assert.equal(isBusinessDay('2024-02-13'), false);
    assert.equal(isBusinessDay('2024-03-29'), false);
    assert.equal(isBusinessDay('2024-05-30'), false);
    assert.equal(isBusinessDay('2024-02-14'), true);
  });

  it('includes fixed holidays and observes the 2024 start for November 20', () => {
    for (const date of [
      '2024-01-01',
      '2024-04-21',
      '2024-05-01',
      '2024-09-07',
      '2024-10-12',
      '2024-11-02',
      '2024-11-15',
      '2024-11-20',
      '2024-12-25',
    ]) {
      assert.equal(isBusinessDay(date), false, date);
    }
    assert.equal(isBusinessDay('2023-11-20'), true);
  });

  it('handles leap-year dates', () => {
    assert.equal(isBusinessDay('2024-02-29'), true);
    assert.equal(isBusinessDay('2020-02-24'), false);
  });

  it('throws a typed coverage error rather than assuming weekdays', () => {
    assert.throws(
      () => isBusinessDay('2031-01-01'),
      (error) => error.code === 'CALENDAR_OUT_OF_COVERAGE',
    );
  });

  it('allows explicit closure sets to add and remove closures without mutation', () => {
    const calendar = createCalendar({
      version: 'test',
      coverage: { startYear: 2024, endYear: 2024 },
      holidays: ['2024-02-14', '2024-01-01'],
    });
    assert.equal(isBusinessDay('2024-02-14', calendar), false);
    assert.equal(isBusinessDay('2024-01-01', calendar), false);
    assert.equal(isBusinessDay('2024-02-12', calendar), true);
    assert.equal(isBusinessDay('2024-02-12'), false);
    assert.equal(
      BR_EXCHANGE_CALENDAR_V1.holidays.includes('2024-02-14'),
      false,
    );
  });

  it('moves across consecutive closures to the next or previous business day', () => {
    assert.equal(nextBusinessDay('2024-02-09'), '2024-02-14');
    assert.equal(previousBusinessDay('2024-02-14'), '2024-02-09');
  });

  it('counts half-open business-day ranges across months and years', () => {
    assert.equal(businessDaysBetween('2024-01-01', '2024-02-01'), 22);
    assert.equal(businessDayCount('2023-12-29', '2024-01-03'), 2);
    assert.equal(businessDaysBetween('2024-01-03', '2023-12-29'), -2);
    assert.equal(businessDaysBetween('2024-01-01', '2024-01-01'), 0);
  });
});
