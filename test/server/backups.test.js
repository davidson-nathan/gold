import assert from 'node:assert/strict';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { STORE_VERSION } from '../../server/store/migrations.js';
import { openStore } from '../../server/store/sqlite-store.js';
import { startTestServer } from '../helpers.js';

const now = () => new Date('2026-12-27T12:00:00.000Z');
const post = (body) => ({ method: 'POST', body });
const account = {
  name: 'Checking',
  type: 'checking',
  currency: 'USD',
  initialBalance: 10000,
};

async function backups(api) {
  return (await api('/api/data/backups')).body.backups;
}

describe('book backups', () => {
  it('authenticates, verifies and restores while preserving the previous state', async () => {
    const server = await startTestServer({ now });
    const { api, dataDir } = server;
    try {
      assert.equal(
        (await api('/api/data/backups', { token: null })).status,
        401,
      );
      assert.deepEqual(await backups(api), []);
      assert.equal((await api('/api/accounts', post(account))).status, 201);
      const daily = (await backups(api)).find((item) => item.type === 'daily');
      assert.ok(daily);
      assert.equal(daily.status, 'unverified');
      const verified = await api(
        `/api/data/backups/${daily.id}/verify`,
        post(),
      );
      assert.equal(verified.status, 200);
      assert.equal(verified.body.counts.accounts, 0);
      assert.equal(
        (await api(`/api/data/backups/${daily.id}/restore`, post({}))).status,
        400,
      );
      const restored = await api(
        `/api/data/backups/${daily.id}/restore`,
        post({ confirm: true }),
      );
      assert.equal(restored.status, 200);
      assert.equal(restored.body.counts.accounts, 0);
      assert.equal((await api('/api/accounts')).body.items.length, 0);
      const recovery = (await backups(api)).find(
        (item) => item.type === 'recovery',
      );
      assert.ok(recovery);
      const check = await api(
        `/api/data/backups/${recovery.id}/verify`,
        post(),
      );
      assert.equal(check.body.counts.accounts, 1);
      const database = new DatabaseSync(join(dataDir, 'gold.db'), {
        readOnly: true,
      });
      try {
        assert.equal(
          database.prepare('SELECT version FROM store_metadata').get().version,
          STORE_VERSION,
        );
      } finally {
        database.close();
      }
    } finally {
      await server.close();
    }
  });

  it('rejects corrupt, future, foreign, missing and symlinked backups', async () => {
    const server = await startTestServer({ now });
    const { api, dataDir } = server;
    const dir = join(dataDir, 'backups');
    try {
      await api('/api/accounts', post(account));
      const original = (await backups(api))[0];
      const file = join(dir, original.name);
      await writeFile(join(dir, 'gold-2026-12-26.db'), 'not sqlite');
      await copyFile(file, join(dir, 'gold-2026-12-25.db'));
      const future = new DatabaseSync(join(dir, 'gold-2026-12-25.db'));
      future.exec('UPDATE store_metadata SET version = 999');
      future.close();
      await symlink(file, join(dir, 'gold-2026-12-24.db'));
      const list = await backups(api);
      assert.ok(!list.some((item) => item.name === 'gold-2026-12-24.db'));
      for (const name of ['gold-2026-12-26.db', 'gold-2026-12-25.db']) {
        const item = list.find((entry) => entry.name === name);
        assert.ok(item);
        assert.equal(
          (await api(`/api/data/backups/${item.id}/verify`, post())).status,
          name.includes('25') ? 409 : 422,
        );
        assert.notEqual(
          (
            await api(
              `/api/data/backups/${item.id}/restore`,
              post({ confirm: true }),
            )
          ).status,
          200,
        );
      }
      assert.equal((await api('/api/accounts')).body.items.length, 1);
      assert.equal(
        (await api('/api/data/backups/not-an-id/verify', post())).status,
        404,
      );
      const second = await api(
        '/api/books',
        post({ source: { type: 'empty' }, name: 'Other' }),
      );
      await api(`/api/books/${second.body.id}/open`, post());
      assert.equal(
        (await api(`/api/data/backups/${original.id}/verify`, post())).status,
        404,
      );
      const otherDir = join(dataDir, 'books', second.body.id, 'backups');
      await mkdir(otherDir, { recursive: true });
      await copyFile(file, join(otherDir, original.name));
      const foreign = (await backups(api))[0];
      const rejected = await api(
        `/api/data/backups/${foreign.id}/verify`,
        post(),
      );
      assert.equal(rejected.status, 422);
      assert.match(rejected.body.error.message, /different book/);
    } finally {
      await server.close();
    }
  });

  it('serializes restore with writes and leaves live state intact on snapshot or commit failure', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'gold-restore-test-'));
    let fail = '';
    const store = await openStore({
      dataDir,
      now,
      bookId: 'test',
      openDatabase(file) {
        const db = new DatabaseSync(file);
        return new Proxy(db, {
          get(target, key) {
            if (key === 'exec')
              return (sql) => {
                if (
                  (fail === 'backup' && sql.startsWith('VACUUM INTO')) ||
                  (fail === 'commit' && sql === 'COMMIT')
                ) {
                  throw new Error(`simulated ${fail} failure`);
                }
                return target.exec(sql);
              };
            const value = Reflect.get(target, key);
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
      },
    });
    try {
      const initial = createEmptyStore();
      await store.commitSchema(initial, STORE_VERSION, { backup: false });
      await store.update((draft) => {
        draft.settings.currency = 'BRL';
      });
      for (const failure of ['backup', 'commit']) {
        fail = failure;
        await assert.rejects(
          store.restoreBackup(() => initial, STORE_VERSION),
          failure === 'backup' ? /recovery backup/ : /simulated/,
        );
        assert.equal(store.data.settings.currency, 'BRL');
      }
      fail = '';
      const write = store.update((draft) => {
        draft.settings.currency = 'JPY';
      });
      const restore = store.restoreBackup(() => initial, STORE_VERSION);
      const later = store.update((draft) => {
        draft.settings.currency = 'BRL';
      });
      await Promise.all([write, restore, later]);
      assert.equal(store.data.settings.currency, 'BRL');
      assert.ok(
        (await readdir(join(dataDir, 'backups'))).some((name) =>
          name.startsWith('pre-restore-'),
        ),
      );
    } finally {
      await store.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});
