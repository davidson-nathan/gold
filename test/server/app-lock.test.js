import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { describe, it } from 'node:test';
import { createAppLock } from '../../electron/app-lock.js';
import { createApp } from '../../server/app.js';
import { createEmptyStore } from '../../server/store/empty-store.js';

function fixture() {
  let stored = null;
  let time = 1000;
  let changes = [];
  const options = {
    file: 'unused',
    now: () => time,
    load: () => (stored && !stored.disabled ? structuredClone(stored) : null),
    persist: (_file, value) => {
      stored = structuredClone(value);
    },
    onChange: (locked) => {
      changes.push(locked);
    },
  };
  return {
    options,
    advance: (ms) => {
      time += ms;
    },
    stored: () => stored,
    changes,
  };
}

describe('device app lock', () => {
  it('starts disabled, stores a salted verifier and locks on restart', () => {
    const f = fixture();
    const lock = createAppLock(f.options);
    assert.equal(lock.status().enabled, false);
    lock.configure({ passphrase: 'correct horse battery', idleMinutes: 5 });
    assert.equal(
      JSON.stringify(f.stored()).includes('correct horse battery'),
      false,
    );
    assert.equal(f.stored().salt.length, 32);
    const restarted = createAppLock(f.options);
    assert.equal(restarted.locked, true);
    assert.throws(() => restarted.unlock('incorrect'));
    restarted.unlock('correct horse battery');
    restarted.lock();
    assert.deepEqual(f.changes, [false, true]);
  });

  it('limits failures and requires reauthentication to change or disable', () => {
    const f = fixture();
    const lock = createAppLock(f.options);
    lock.configure({ passphrase: 'first passphrase', idleMinutes: 1 });
    lock.lock();
    for (let i = 0; i < 3; i++) assert.throws(() => lock.unlock('wrong'));
    assert.throws(() => lock.unlock('first passphrase'), /Too many/);
    f.advance(1000);
    lock.unlock('first passphrase');
    assert.throws(() =>
      lock.configure({
        currentPassphrase: 'wrong',
        passphrase: 'second passphrase',
        idleMinutes: 2,
      }),
    );
    lock.configure({
      currentPassphrase: 'first passphrase',
      passphrase: 'second passphrase',
      idleMinutes: 2,
    });
    assert.throws(() => lock.disable('first passphrase'));
    lock.disable('second passphrase');
    assert.equal(createAppLock(f.options).status().enabled, false);
  });

  it('rejects direct book and data API access while locked', async (t) => {
    const f = fixture();
    const lock = createAppLock(f.options);
    lock.configure({ passphrase: 'correct passphrase', idleMinutes: 5 });
    const store = { active: true, data: createEmptyStore() };
    const server = createServer(
      createApp({ store, token: () => (lock.locked ? null : 'test-token') }),
    );
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const url = `http://127.0.0.1:${server.address().port}`;
    const headers = { authorization: 'Bearer test-token' };
    assert.equal((await fetch(url + '/api/export', { headers })).status, 200);
    lock.lock();
    for (const path of [
      '/api/export',
      '/api/books',
      '/api/transactions',
      '/api/settings',
    ]) {
      assert.equal((await fetch(url + path, { headers })).status, 401);
    }
    assert.equal((await fetch(url + '/api/health')).status, 200);
  });
});
