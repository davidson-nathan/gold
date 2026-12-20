import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AppError } from '../../server/errors.js';
import {
  isValidDate,
  isValidMonth,
  isValidUuid,
  rules,
  validate,
} from '../../server/validation.js';

function expectValidationError(run) {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof AppError, 'expected an AppError');
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.equal(error.status, 400);
    assert.ok(Array.isArray(error.details), 'expected validation details');
    return error;
  }
  assert.fail('Expected validate() to throw a validation error.');
}

function detailFor(error, field) {
  return error.details.find((detail) => detail.field === field);
}

describe('validation', () => {
  it('returns a normalized value for valid input', () => {
    const schema = {
      name: { type: 'string', required: true, trim: true, maxLength: 40 },
      amount: { type: 'number', int: true, required: true, min: 0 },
      tags: {
        type: 'array',
        items: { type: 'string', trim: true },
        maxItems: 3,
      },
      when: { type: 'date', required: true },
      address: {
        type: 'object',
        schema: { city: { type: 'string', required: true } },
      },
      note: { type: 'string' },
    };

    const value = validate(
      {
        name: '  Coffee  ',
        amount: 1250,
        tags: [' food ', 'drink'],
        when: '2024-02-29',
        address: { city: 'Sao Paulo' },
      },
      schema,
    );

    assert.deepEqual(value, {
      name: 'Coffee',
      amount: 1250,
      tags: ['food', 'drink'],
      when: '2024-02-29',
      address: { city: 'Sao Paulo' },
    });
    assert.equal(Object.hasOwn(value, 'note'), false);
  });

  it('reports a missing required field', () => {
    const error = expectValidationError(() =>
      validate({}, { name: { type: 'string', required: true } }),
    );

    assert.deepEqual(error.details, [
      { field: 'name', message: 'Field is required.' },
    ]);
  });

  it('reports a wrong type', () => {
    const error = expectValidationError(() =>
      validate({ amount: '10.00' }, { amount: { type: 'number' } }),
    );

    assert.equal(detailFor(error, 'amount').message, 'Expected a number.');
  });

  it('reports an enum violation', () => {
    const error = expectValidationError(() =>
      validate(
        { status: 'posted' },
        { status: { type: 'string', enum: ['cleared', 'pending'] } },
      ),
    );

    assert.equal(
      detailFor(error, 'status').message,
      'Must be one of: cleared, pending.',
    );
  });

  it('reports a non-integer number', () => {
    const error = expectValidationError(() =>
      validate({ count: 1.5 }, { count: { type: 'number', int: true } }),
    );

    assert.equal(detailFor(error, 'count').message, 'Must be an integer.');
  });

  it('reports a min violation', () => {
    const error = expectValidationError(() =>
      validate({ amount: 0 }, { amount: { type: 'number', min: 1 } }),
    );

    assert.equal(detailFor(error, 'amount').message, 'Must be at least 1.');
  });

  it('reports a max violation', () => {
    const error = expectValidationError(() =>
      validate({ day: 29 }, { day: { type: 'number', max: 28 } }),
    );

    assert.equal(detailFor(error, 'day').message, 'Must be at most 28.');
  });

  it('reports an empty required string', () => {
    const error = expectValidationError(() =>
      validate(
        { name: '   ' },
        { name: { type: 'string', required: true, trim: true } },
      ),
    );

    assert.equal(detailFor(error, 'name').message, 'Must not be empty.');
  });

  it('reports a string shorter than minLength', () => {
    const error = expectValidationError(() =>
      validate({ code: 'ab' }, { code: { type: 'string', minLength: 3 } }),
    );

    assert.equal(
      detailFor(error, 'code').message,
      'Must be at least 3 characters.',
    );
  });

  it('reports an overlong string', () => {
    const error = expectValidationError(() =>
      validate(
        { name: 'x'.repeat(81) },
        { name: { type: 'string', maxLength: 80 } },
      ),
    );

    assert.equal(
      detailFor(error, 'name').message,
      'Must be at most 80 characters.',
    );
  });

  it('rejects 2026-02-30 as an invalid date', () => {
    const error = expectValidationError(() =>
      validate({ when: '2026-02-30' }, { when: { type: 'date' } }),
    );

    assert.equal(
      detailFor(error, 'when').message,
      'Expected a valid date (YYYY-MM-DD).',
    );
  });

  it('rejects 2026-13-01 as an invalid date', () => {
    const error = expectValidationError(() =>
      validate({ when: '2026-13-01' }, { when: { type: 'date' } }),
    );

    assert.equal(
      detailFor(error, 'when').message,
      'Expected a valid date (YYYY-MM-DD).',
    );
  });

  it('accepts a real leap day and rejects a non-leap one', () => {
    const schema = { when: { type: 'date', required: true } };

    assert.deepEqual(validate({ when: '2024-02-29' }, schema), {
      when: '2024-02-29',
    });
    const error = expectValidationError(() =>
      validate({ when: '2026-02-29' }, schema),
    );
    assert.equal(
      detailFor(error, 'when').message,
      'Expected a valid date (YYYY-MM-DD).',
    );
  });

  it('rejects an invalid month', () => {
    const error = expectValidationError(() =>
      validate({ month: '2026-13' }, { month: { type: 'month' } }),
    );

    assert.equal(
      detailFor(error, 'month').message,
      'Expected a valid month (YYYY-MM).',
    );
  });

  it('rejects an invalid uuid', () => {
    const error = expectValidationError(() =>
      validate(
        { id: '3f2504e0-4f89-11d3-9a0c-0305e82c3301' },
        { id: { type: 'uuid' } },
      ),
    );

    assert.equal(detailFor(error, 'id').message, 'Expected a valid UUID v4.');
  });

  it('rejects a non-boolean value', () => {
    const error = expectValidationError(() =>
      validate({ archived: 1 }, { archived: { type: 'boolean' } }),
    );

    assert.equal(detailFor(error, 'archived').message, 'Expected a boolean.');
  });

  it('reports an array item violation with an indexed field', () => {
    const error = expectValidationError(() =>
      validate(
        { tags: ['2026-01-01', '2026-02-30'] },
        { tags: { type: 'array', items: { type: 'date' } } },
      ),
    );

    assert.equal(
      detailFor(error, 'tags[1]').message,
      'Expected a valid date (YYYY-MM-DD).',
    );
  });

  it('reports a maxItems violation', () => {
    const error = expectValidationError(() =>
      validate(
        { tags: ['a', 'b', 'c'] },
        {
          tags: {
            type: 'array',
            items: { type: 'string' },
            maxItems: 2,
          },
        },
      ),
    );

    assert.equal(
      detailFor(error, 'tags').message,
      'Must contain at most 2 items.',
    );
  });

  it('reports nested object errors with dotted field paths', () => {
    const schema = {
      address: {
        type: 'object',
        required: true,
        schema: {
          city: { type: 'string', required: true },
          zip: { type: 'string', minLength: 5 },
        },
      },
    };

    const error = expectValidationError(() =>
      validate({ address: { zip: '12' } }, schema),
    );

    assert.equal(
      detailFor(error, 'address.city').message,
      'Field is required.',
    );
    assert.equal(
      detailFor(error, 'address.zip').message,
      'Must be at least 5 characters.',
    );
  });

  it('accepts null for a nullable field and omits a missing optional field', () => {
    const schema = { note: { type: 'string', nullable: true } };

    assert.deepEqual(validate({ note: null }, schema), { note: null });
    assert.deepEqual(validate({}, schema), {});
  });

  it('rejects an unknown field', () => {
    const error = expectValidationError(() =>
      validate(
        { name: 'Coffee', priceRefresh: true },
        { name: { type: 'string' } },
      ),
    );

    assert.deepEqual(error.details, [
      { field: 'priceRefresh', message: 'Unknown field.' },
    ]);
  });

  it('reports a custom predicate failure with its message', () => {
    const schema = {
      count: {
        type: 'number',
        int: true,
        check: (value) => value % 2 === 0,
        message: 'Must be even.',
      },
    };

    const error = expectValidationError(() => validate({ count: 3 }, schema));

    assert.equal(detailFor(error, 'count').message, 'Must be even.');
  });

  it('accepts a predicate message string as the failure message', () => {
    const schema = {
      amount: {
        type: 'number',
        check: (value) => (value > 0 ? true : 'Must be positive.'),
      },
    };

    const error = expectValidationError(() => validate({ amount: -5 }, schema));

    assert.equal(detailFor(error, 'amount').message, 'Must be positive.');
  });

  it('accepts all supported currency codes', () => {
    const schema = { currency: { type: 'currency', required: true } };

    assert.deepEqual(validate({ currency: 'USD' }, schema), {
      currency: 'USD',
    });
    assert.deepEqual(validate({ currency: 'BRL' }, schema), {
      currency: 'BRL',
    });
    assert.deepEqual(validate({ currency: 'JPY' }, schema), {
      currency: 'JPY',
    });
  });

  it('reports an unsupported currency with a field detail', () => {
    const error = expectValidationError(() =>
      validate(
        { currency: 'EUR' },
        { currency: { type: 'currency', required: true } },
      ),
    );

    assert.equal(
      detailFor(error, 'currency').message,
      'Expected one of: USD, BRL, JPY.',
    );
  });

  it('accepts the USD and BRL enum rule', () => {
    const schema = {
      currency: { type: 'string', enum: ['USD', 'BRL'], required: true },
    };

    assert.deepEqual(validate({ currency: 'BRL' }, schema), {
      currency: 'BRL',
    });
    const error = expectValidationError(() =>
      validate({ currency: 'EUR' }, schema),
    );
    assert.equal(
      detailFor(error, 'currency').message,
      'Must be one of: USD, BRL.',
    );
  });

  it('collects every violation instead of failing fast', () => {
    const schema = {
      name: { type: 'string', required: true, minLength: 1 },
      amount: { type: 'number', int: true },
      kind: { type: 'string', enum: ['income', 'expense'] },
      when: { type: 'date' },
    };

    const error = expectValidationError(() =>
      validate(
        { name: '', amount: 2.5, kind: 'transfer', when: '2026-02-30' },
        schema,
      ),
    );

    assert.deepEqual(error.details.map((detail) => detail.field).sort(), [
      'amount',
      'kind',
      'name',
      'when',
    ]);
  });

  it('validates a date through the format rule property', () => {
    const schema = { when: { type: 'string', format: 'date', required: true } };

    assert.deepEqual(validate({ when: '2026-02-28' }, schema), {
      when: '2026-02-28',
    });
    const error = expectValidationError(() =>
      validate({ when: '2026-02-30' }, schema),
    );
    assert.equal(
      detailFor(error, 'when').message,
      'Expected a valid date (YYYY-MM-DD).',
    );
  });

  it('exposes format predicates with real calendar checks', () => {
    assert.equal(isValidDate('2024-02-29'), true);
    assert.equal(isValidDate('2026-02-29'), false);
    assert.equal(isValidDate('2026-2-3'), false);
    assert.equal(isValidMonth('2026-12'), true);
    assert.equal(isValidMonth('2026-13'), false);
    assert.equal(isValidUuid('3f2504e0-4f89-41d3-9a0c-0305e82c3301'), true);
    assert.equal(isValidUuid('not-a-uuid'), false);
  });

  it('builds common rules with the rules helper', () => {
    const schema = {
      currency: rules.currency(),
      date: rules.date(),
      name: rules.text(10),
    };

    assert.deepEqual(
      validate(
        { currency: 'USD', date: '2026-06-15', name: '  Cash  ' },
        schema,
      ),
      { currency: 'USD', date: '2026-06-15', name: 'Cash' },
    );
  });
});
