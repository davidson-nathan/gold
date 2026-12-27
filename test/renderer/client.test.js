import { describe, expect, it, vi } from 'vitest';
import { setRequestBook } from '../../src/api/book-scope.js';
import {
  ApiError,
  connect,
  getConnection,
  request,
  resetConnection,
} from '../../src/api/client.js';

const PORT = 43123;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const TOKEN = 'test-token-123';

function jsonResponse(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (payload === undefined ? '' : JSON.stringify(payload)),
  };
}

function installBridge() {
  window.gold = {
    serverInfo: vi.fn(async () => ({
      port: PORT,
      token: TOKEN,
      version: '0.1.0',
      isPackaged: false,
    })),
  };
}

async function capture(promise) {
  return promise.then(
    (value) => ({ value }),
    (error) => ({ error }),
  );
}

describe('request', () => {
  it('scopes book data requests while leaving book management available', async () => {
    const send = vi.fn(async () => jsonResponse(200, {}));
    setRequestBook('book-1');
    try {
      await request('/api/data/reset', {
        baseUrl: BASE_URL,
        token: TOKEN,
        fetch: send,
      });
      await request('/api/books', {
        baseUrl: BASE_URL,
        token: TOKEN,
        fetch: send,
      });
      expect(send.mock.calls[0][1].headers['x-gold-book']).toBe('book-1');
      expect(send.mock.calls[1][1].headers['x-gold-book']).toBeUndefined();
    } finally {
      setRequestBook(null);
    }
  });
  it('sends the bearer token to the resolved loopback base URL', async () => {
    resetConnection();
    installBridge();
    const send = vi.fn(async () => jsonResponse(200, { status: 'ok' }));

    await expect(request('/api/health', { fetch: send })).resolves.toEqual({
      status: 'ok',
    });

    expect(send).toHaveBeenCalledTimes(1);
    const [url, init] = send.mock.calls[0];
    expect(url).toBe(`${BASE_URL}/api/health`);
    expect(init.method).toBe('GET');
    expect(init.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(init.headers.accept).toBe('application/json');
  });

  it('serializes the body and encodes the query string', async () => {
    resetConnection();
    const send = vi.fn(async () => jsonResponse(201, { id: 'abc' }));

    await request('/api/transactions', {
      baseUrl: BASE_URL,
      token: TOKEN,
      method: 'POST',
      body: { payee: 'Café & Bar' },
      query: { accountId: 'a1', tags: ['x', 'y'], note: undefined, page: 2 },
      fetch: send,
    });

    const [url, init] = send.mock.calls[0];
    expect(url).toBe(
      `${BASE_URL}/api/transactions?accountId=a1&tags=x&tags=y&page=2`,
    );
    expect(init.method).toBe('POST');
    expect(init.headers['content-type']).toBe('application/json');
    expect(init.body).toBe(JSON.stringify({ payee: 'Café & Bar' }));
  });

  it('maps a non-2xx JSON response to an ApiError', async () => {
    const details = [{ field: 'id', message: 'Referenced by a transaction.' }];
    const send = vi.fn(async () =>
      jsonResponse(409, {
        error: { code: 'IN_USE', message: 'Record is in use.', details },
      }),
    );

    const { error } = await capture(
      request('/api/accounts/abc', {
        baseUrl: BASE_URL,
        token: TOKEN,
        fetch: send,
      }),
    );

    expect(error).toBeInstanceOf(ApiError);
    expect(error.name).toBe('ApiError');
    expect(error.status).toBe(409);
    expect(error.code).toBe('IN_USE');
    expect(error.message).toBe('Record is in use.');
    expect(error.details).toEqual(details);
  });

  it('maps a non-JSON error response to HTTP_ERROR', async () => {
    const send = vi.fn(async () => ({
      ok: false,
      status: 502,
      text: async () => '<html>Bad gateway</html>',
    }));

    const { error } = await capture(
      request('/api/health', { baseUrl: BASE_URL, token: null, fetch: send }),
    );

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 502, code: 'HTTP_ERROR' });
    expect(error.details).toEqual([]);
    expect(send.mock.calls[0][1].headers.authorization).toBeUndefined();
  });

  it('returns null for 204', async () => {
    const send = vi.fn(async () => jsonResponse(204));

    await expect(
      request('/api/transactions/abc', {
        baseUrl: BASE_URL,
        token: TOKEN,
        method: 'DELETE',
        fetch: send,
      }),
    ).resolves.toBeNull();
  });

  it('maps a network failure to NETWORK_ERROR', async () => {
    const send = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });

    const { error } = await capture(
      request('/api/health', { baseUrl: BASE_URL, token: null, fetch: send }),
    );

    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('NETWORK_ERROR');
    expect(error.status).toBe(0);
    expect(error.cause).toBeInstanceOf(TypeError);
  });

  it('maps an aborted request to ABORTED', async () => {
    const send = vi.fn(async () => {
      const abortError = new Error('The operation was aborted.');
      abortError.name = 'AbortError';
      throw abortError;
    });

    const { error } = await capture(
      request('/api/health', { baseUrl: BASE_URL, token: null, fetch: send }),
    );

    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('ABORTED');
  });

  it('refuses any target other than the loopback server', async () => {
    const send = vi.fn();

    for (const baseUrl of [
      'https://127.0.0.1:43123',
      'http://localhost:43123',
      'http://example.com',
      'not a url',
    ]) {
      const { error } = await capture(
        request('/api/health', { baseUrl, token: null, fetch: send }),
      );
      expect(error, baseUrl).toBeInstanceOf(ApiError);
      expect(error.code, baseUrl).toBe('INVALID_TARGET');
    }

    const { error } = await capture(
      request('https://example.com/', {
        baseUrl: BASE_URL,
        token: null,
        fetch: send,
      }),
    );
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('INVALID_TARGET');
    expect(send).not.toHaveBeenCalled();
  });
});

describe('connect', () => {
  it('resolves the base URL and token through the bridge and probes health', async () => {
    resetConnection();
    installBridge();
    const send = vi.fn(async () =>
      jsonResponse(200, { status: 'ok', version: '0.1.0' }),
    );

    const result = await connect({ fetch: send });

    expect(window.gold.serverInfo).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toBe(`${BASE_URL}/api/health`);
    expect(send.mock.calls[0][1].headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(result).toMatchObject({
      baseUrl: BASE_URL,
      token: TOKEN,
      port: PORT,
      version: '0.1.0',
    });
    expect(result.health).toEqual({ status: 'ok', version: '0.1.0' });
    expect(typeof result.elapsedMs).toBe('number');
    expect(getConnection()).toMatchObject({ baseUrl: BASE_URL, token: TOKEN });
  });

  it('rejects when the health probe fails', async () => {
    resetConnection();
    installBridge();
    const send = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });

    const { error } = await capture(connect({ fetch: send }));

    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('NETWORK_ERROR');
    expect(getConnection()).toBeNull();
  });

  it('rejects when the bridge is missing', async () => {
    resetConnection();
    delete window.gold;

    const { error } = await capture(connect());

    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('BRIDGE_UNAVAILABLE');
  });
});
