import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { getSettings, updateSettings } from '../../server/services/settings.js';
import { createEmptyStore } from '../../server/store/empty-store.js';
import { repairRegistry } from '../../server/store/book-registry.js';
import { createBookManager } from '../../server/store/books.js';
import { openStore } from '../../server/store/sqlite-store.js';

const NOW = () => new Date('2026-12-18T12:34:56.000Z');

async function setup(t, theme = 'light') {
  const dataDir = await mkdtemp(join(tmpdir(), 'gold-device-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const data = createEmptyStore();
  data.settings.theme = theme;
  data.settings.accent = 'emerald';
  data.settings.locale = 'pt-BR';
  data.settings.firstDayOfWeek = 1;
  const store = await openStore({ dataDir, now: NOW });
  await store.replace(data);
  await store.close();
  await repairRegistry({ dataDir, now: NOW });
  const manager = createBookManager({ dataDir, now: NOW });
  await manager.initialize();
  await manager.open('personal');
  return { dataDir, manager };
}

describe('device-level settings', () => {
  it('copies preferences from the first opened book and overlays future books', async (t) => {
    const { dataDir, manager } = await setup(t);
    assert.deepEqual(JSON.parse(await readFile(join(dataDir, 'device.json'))), {
      theme: 'light',
      accent: 'emerald',
      locale: 'pt-BR',
      firstDayOfWeek: 1,
    });

    const second = await manager.create({
      source: { type: 'empty' },
      currency: 'USD',
    });
    assert.equal(second.sampleId, null);
    const secondStore = await openStore({
      dataDir: join(dataDir, 'books', second.id),
      now: NOW,
    });
    assert.deepEqual(
      {
        theme: secondStore.data.settings.theme,
        accent: secondStore.data.settings.accent,
        locale: secondStore.data.settings.locale,
        firstDayOfWeek: secondStore.data.settings.firstDayOfWeek,
      },
      {
        theme: 'light',
        accent: 'emerald',
        locale: 'pt-BR',
        firstDayOfWeek: 1,
      },
    );
    await secondStore.close();
    await manager.open(second.id);
    assert.deepEqual(
      {
        theme: getSettings({ store: manager }).theme,
        accent: getSettings({ store: manager }).accent,
        locale: getSettings({ store: manager }).locale,
        firstDayOfWeek: getSettings({ store: manager }).firstDayOfWeek,
      },
      {
        theme: 'light',
        accent: 'emerald',
        locale: 'pt-BR',
        firstDayOfWeek: 1,
      },
    );
    await manager.shutdown();
  });

  it('writes appearance changes to device.json without changing book settings', async (t) => {
    const { dataDir, manager } = await setup(t, 'light');
    await updateSettings({ store: manager }, { theme: 'dark' });
    assert.equal(getSettings({ store: manager }).theme, 'dark');
    assert.equal(manager.data.settings.theme, 'light');
    assert.deepEqual(JSON.parse(await readFile(join(dataDir, 'device.json'))), {
      theme: 'dark',
      accent: 'emerald',
      locale: 'pt-BR',
      firstDayOfWeek: 1,
    });

    const second = await manager.create({
      source: { type: 'empty' },
      currency: 'USD',
    });
    const store = await openStore({
      dataDir: join(dataDir, 'books', second.id),
      now: NOW,
    });
    await store.update((draft) => {
      draft.settings.theme = 'light';
    });
    await store.close();
    await manager.open(second.id);
    assert.equal(manager.data.settings.theme, 'dark');
    assert.equal(getSettings({ store: manager }).theme, 'dark');
    await manager.shutdown();
  });

  it('moves invalid device preferences aside and rebuilds from the opened book', async (t) => {
    const { dataDir, manager } = await setup(t, 'dark');
    await manager.shutdown();
    await writeFile(join(dataDir, 'device.json'), '{');

    const recovered = createBookManager({ dataDir, now: NOW });
    await recovered.initialize();
    await recovered.open('personal');
    assert.equal(getSettings({ store: recovered }).theme, 'dark');
    assert.deepEqual(
      (await readdir(dataDir)).filter((name) =>
        /^device\.corrupt-\d{8}-\d{6}\.json$/.test(name),
      ).length,
      1,
    );
    await recovered.shutdown();
  });
});
