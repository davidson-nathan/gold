import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { BODY_LIMIT_BYTES } from '../../server/config.js';
import { AppError } from '../../server/errors.js';
import { errorHandler } from '../../server/middleware/errors.js';
import { startTestServer, requestRaw } from '../helpers.js';

const ALLOWED_ORIGIN = 'app://gold';
const DISALLOWED_ORIGIN = 'https://evil.example';

describe('server app', () => {
  let server;

  before(async () => {
    server = await startTestServer({ allowedOrigins: [ALLOWED_ORIGIN] });
  });

  after(async () => {
    await server.close();
  });

  it('serves health without a token', async () => {
    const response = await server.api('/api/health', { token: null });

    assert.equal(response.status, 200);
    assert.match(response.headers['content-type'], /^application\/json/);
    assert.equal(response.body.status, 'ok');
    assert.equal(typeof response.body.version, 'string');
    assert.ok(response.body.version.length > 0);
  });

  it('rejects a protected path without a token', async () => {
    const response = await server.api('/api/nope', { token: null });

    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, 'UNAUTHORIZED');
    assert.equal(response.headers['www-authenticate'], 'Bearer');
  });

  it('rejects a protected path with a wrong token', async () => {
    const response = await server.api('/api/nope', { token: 'wrong-token' });

    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, 'UNAUTHORIZED');
  });

  it('rejects an authorization header without the bearer scheme', async () => {
    const response = await server.api('/api/nope', {
      token: null,
      headers: { authorization: `Token ${server.token}` },
    });

    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, 'UNAUTHORIZED');
  });

  it('answers a preflight from an allowed origin', async () => {
    const response = await server.api('/api/transactions', {
      method: 'OPTIONS',
      token: null,
      headers: {
        origin: ALLOWED_ORIGIN,
        'access-control-request-method': 'GET',
        'access-control-request-headers': 'authorization, content-type',
      },
    });

    assert.equal(response.status, 204);
    assert.equal(
      response.headers['access-control-allow-origin'],
      ALLOWED_ORIGIN,
    );
    const allowHeaders =
      response.headers['access-control-allow-headers'].toLowerCase();
    assert.ok(allowHeaders.includes('authorization'));
    assert.ok(allowHeaders.includes('content-type'));
    assert.match(response.headers['access-control-allow-methods'], /GET/);
    assert.equal(response.text, '');
  });

  it('rejects a preflight from a disallowed origin', async () => {
    const response = await server.api('/api/transactions', {
      method: 'OPTIONS',
      token: null,
      headers: { origin: DISALLOWED_ORIGIN },
    });

    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'FORBIDDEN_ORIGIN');
  });

  it('returns JSON 404 for an unknown API path', async () => {
    const response = await server.api('/api/nope');

    assert.equal(response.status, 404);
    assert.equal(response.body.error.code, 'NOT_FOUND');
  });

  it('returns JSON 405 for an unsupported method on a known path', async () => {
    const response = await server.api('/api/health', {
      method: 'POST',
      token: null,
    });

    assert.equal(response.status, 405);
    assert.equal(response.body.error.code, 'METHOD_NOT_ALLOWED');
  });

  it('returns JSON 400 for a malformed JSON body', async () => {
    const response = await server.api('/api/nope', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"broken": ',
    });

    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
  });

  it('returns JSON 413 for a body over 20 MB', async () => {
    const response = await server.api('/api/nope', {
      method: 'POST',
      body: { pad: 'x'.repeat(BODY_LIMIT_BYTES) },
    });

    assert.equal(response.status, 413);
    assert.equal(response.body.error.code, 'PAYLOAD_TOO_LARGE');
  });
});

describe('error middleware', () => {
  let stubServer;
  let stubBaseUrl;

  before(async () => {
    const app = express();
    app.get('/api/app-error', () => {
      throw new AppError('IN_USE', 409, 'Record is in use.', [
        { field: 'id', message: 'Referenced by transactions.' },
      ]);
    });
    app.get('/api/unknown-error', () => {
      throw new Error('unexpected failure with secret details');
    });
    app.use(errorHandler);

    stubServer = createServer(app);
    await new Promise((resolve, reject) => {
      stubServer.once('error', reject);
      stubServer.listen(0, '127.0.0.1', resolve);
    });
    stubBaseUrl = `http://127.0.0.1:${stubServer.address().port}`;
  });

  after(async () => {
    await new Promise((resolve, reject) => {
      stubServer.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
      stubServer.closeAllConnections?.();
    });
  });

  it('maps AppError to its status, code and details', async () => {
    const response = await requestRaw(`${stubBaseUrl}/api/app-error`);
    const body = JSON.parse(response.text);

    assert.equal(response.status, 409);
    assert.deepEqual(body, {
      error: {
        code: 'IN_USE',
        message: 'Record is in use.',
        details: [{ field: 'id', message: 'Referenced by transactions.' }],
      },
    });
  });

  it('maps an unknown error to INTERNAL without leaking a stack', async (t) => {
    t.mock.method(console, 'error', () => {});

    const response = await requestRaw(`${stubBaseUrl}/api/unknown-error`);
    const body = JSON.parse(response.text);

    assert.equal(response.status, 500);
    assert.equal(body.error.code, 'INTERNAL');
    assert.equal(typeof body.error.message, 'string');
    assert.deepEqual(Object.keys(body.error).sort(), ['code', 'message']);
    assert.ok(
      !response.text.includes('unexpected failure with secret details'),
    );
    assert.ok(!response.text.includes('stack'));
  });
});
