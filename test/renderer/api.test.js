import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/api/client.js', () => ({ request: vi.fn() }));

import { request } from '../../src/api/client.js';
import { api } from '../../src/api/index.js';

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue({});
});

describe('api query building', () => {
  it('passes dates, arrays and defined values with pagination defaults', () => {
    api.transactions.list({
      accountId: 'acc-1',
      from: '2026-01-01',
      to: '2026-03-31',
      tags: ['rent', 'home'],
      q: undefined,
    });

    expect(request).toHaveBeenCalledWith('/api/transactions', {
      query: {
        accountId: 'acc-1',
        from: '2026-01-01',
        to: '2026-03-31',
        tags: ['rent', 'home'],
        page: 1,
        limit: 50,
      },
    });
  });

  it('keeps caller pagination instead of the defaults', () => {
    api.transactions.list({ page: 3, limit: 10 });

    expect(request).toHaveBeenCalledWith('/api/transactions', {
      query: { page: 3, limit: 10 },
    });
  });

  it('URL-encodes path parameters', () => {
    api.accounts.get('a/b c');

    expect(request).toHaveBeenCalledWith('/api/accounts/a%2Fb%20c');
  });
});

describe('api endpoints', () => {
  it('reads data information without a query string', () => {
    api.data.info();

    expect(request).toHaveBeenCalledWith('/api/data/info');
  });

  it('loads demo profiles and lists the profile catalog', () => {
    api.data.demo('mixed');
    api.data.demo();
    api.data.demoProfiles();

    expect(request).toHaveBeenNthCalledWith(1, '/api/data/demo', {
      method: 'POST',
      body: { profile: 'mixed' },
    });
    expect(request).toHaveBeenNthCalledWith(2, '/api/data/demo', {
      method: 'POST',
    });
    expect(request).toHaveBeenNthCalledWith(3, '/api/data/demo-profiles');
  });

  it('lists samples without a query string', () => {
    api.samples.list();

    expect(request).toHaveBeenCalledWith('/api/samples');
  });

  it('loads a sample with the given mode and defaults to replace', () => {
    api.samples.load('freelancer', 'append');
    api.samples.load('freelancer');

    expect(request).toHaveBeenNthCalledWith(1, '/api/samples/freelancer', {
      method: 'POST',
      body: { mode: 'append' },
    });
    expect(request).toHaveBeenNthCalledWith(2, '/api/samples/freelancer', {
      method: 'POST',
      body: { mode: 'replace' },
    });
  });

  it('adds every sample with append by default', () => {
    api.samples.addAll();
    api.samples.addAll('replace');

    expect(request).toHaveBeenNthCalledWith(1, '/api/samples/add-all', {
      method: 'POST',
      body: { mode: 'append' },
    });
    expect(request).toHaveBeenNthCalledWith(2, '/api/samples/add-all', {
      method: 'POST',
      body: { mode: 'replace' },
    });
  });

  it('removes one batch and every sample', () => {
    api.samples.removeBatch('batch/1');
    api.samples.removeAll();

    expect(request).toHaveBeenNthCalledWith(
      1,
      '/api/samples/batches/batch%2F1',
      { method: 'DELETE' },
    );
    expect(request).toHaveBeenNthCalledWith(2, '/api/samples', {
      method: 'DELETE',
    });
  });

  it('posts a recurring rule with an optional amount body', () => {
    api.recurring.post('rule/1');
    api.recurring.post('rule/1', { amount: 1500 });

    expect(request).toHaveBeenNthCalledWith(1, '/api/recurring/rule%2F1/post', {
      method: 'POST',
    });
    expect(request).toHaveBeenNthCalledWith(2, '/api/recurring/rule%2F1/post', {
      method: 'POST',
      body: { amount: 1500 },
    });
  });

  it('archives an account with the archived flag', () => {
    api.accounts.archive('abc', true);

    expect(request).toHaveBeenCalledWith('/api/accounts/abc/archive', {
      method: 'POST',
      body: { archived: true },
    });
  });

  it('forwards a create body unchanged', () => {
    const body = {
      date: '2026-12-16',
      kind: 'expense',
      amount: 1299,
      accountId: 'acc-1',
      categoryId: 'cat-2',
    };
    api.transactions.create(body);

    expect(request).toHaveBeenCalledWith('/api/transactions', {
      method: 'POST',
      body,
    });
  });

  it('sends a partial settings update', () => {
    api.settings.update({ currency: 'BRL' });

    expect(request).toHaveBeenCalledWith('/api/settings', {
      method: 'PUT',
      body: { currency: 'BRL' },
    });
  });
});
