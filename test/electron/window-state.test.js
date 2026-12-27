import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import {
  readWindowState,
  rememberWindowState,
  restoreWindowState,
  saveWindowState,
  validateWindowState,
} from '../../electron/window-state.js';

const primary = { workArea: { x: 0, y: 0, width: 1920, height: 1080 } };
const normal = { x: 100, y: 50, width: 1100, height: 800 };

it('validates, clamps and relocates bounds to a current work area', () => {
  assert.equal(
    validateWindowState({ bounds: { ...normal, x: NaN }, maximized: true }),
    null,
  );
  assert.equal(validateWindowState({ bounds: normal, maximized: 'yes' }), null);
  assert.deepEqual(
    restoreWindowState({ bounds: normal, maximized: true }, [primary], primary),
    { bounds: normal, maximized: true },
  );
  const removed = restoreWindowState(
    { bounds: { ...normal, x: -3000 }, maximized: true },
    [primary],
    primary,
  );
  assert.ok(removed.bounds.x >= 0);
  assert.equal(removed.maximized, true);
  const partial = restoreWindowState(
    { bounds: { ...normal, x: 1700 }, maximized: false },
    [primary],
    primary,
  );
  assert.equal(partial.bounds.x, 820);
  const left = { workArea: { x: -1920, y: 0, width: 1920, height: 1080 } };
  assert.equal(
    restoreWindowState(
      { bounds: { ...normal, x: -1500 }, maximized: false },
      [primary, left],
      primary,
    ).bounds.x,
    -1500,
  );
});

it('persists normal bounds while maximized and tolerates corrupt or unwritable state', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'gold-window-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'state.json');
  writeFileSync(file, '{');
  assert.equal(readWindowState(file), null);
  assert.equal(
    saveWindowState(join(dir, 'missing', 'state.json'), {
      bounds: normal,
      maximized: false,
    }),
    false,
  );
  const window = new EventEmitter();
  let maximized = false;
  Object.assign(window, {
    isDestroyed: () => false,
    isMinimized: () => false,
    isFullScreen: () => false,
    isMaximized: () => maximized,
    getBounds: () => normal,
    getNormalBounds: () => normal,
  });
  rememberWindowState(window, file, { bounds: normal, maximized: false });
  maximized = true;
  window.emit('maximize');
  window.emit('close');
  window.emit('closed');
  assert.deepEqual(readWindowState(file), { bounds: normal, maximized: true });
});
