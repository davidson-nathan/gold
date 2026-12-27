import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

export const WINDOW_MIN = Object.freeze({ width: 800, height: 700 });
const DEFAULT_SIZE = { width: 1280, height: 800 };

function validBounds(bounds) {
  return (
    bounds &&
    ['x', 'y', 'width', 'height'].every(
      (key) =>
        Number.isSafeInteger(bounds[key]) && Math.abs(bounds[key]) <= 100000,
    ) &&
    bounds.width >= WINDOW_MIN.width &&
    bounds.height >= WINDOW_MIN.height
  );
}

export function validateWindowState(value) {
  if (
    !value ||
    typeof value.maximized !== 'boolean' ||
    !validBounds(value.bounds)
  )
    return null;
  const { x, y, width, height } = value.bounds;
  return { bounds: { x, y, width, height }, maximized: value.maximized };
}

function overlap(a, b) {
  return (
    Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  );
}

export function restoreWindowState(saved, displays, primary) {
  const areas = displays.map((display) => display.workArea);
  const state = validateWindowState(saved);
  const best =
    state &&
    areas.reduce(
      (winner, area) =>
        !winner || overlap(state.bounds, area) > overlap(state.bounds, winner)
          ? area
          : winner,
      null,
    );
  const visible =
    best &&
    overlap(state.bounds, best) >=
      Math.min(120, best.width) * Math.min(48, best.height);
  const area = visible ? best : primary.workArea;
  const width = Math.min(
    area.width,
    visible ? state.bounds.width : DEFAULT_SIZE.width,
  );
  const height = Math.min(
    area.height,
    visible ? state.bounds.height : DEFAULT_SIZE.height,
  );
  const x = visible
    ? Math.max(area.x, Math.min(state.bounds.x, area.x + area.width - width))
    : area.x + Math.floor((area.width - width) / 2);
  const y = visible
    ? Math.max(area.y, Math.min(state.bounds.y, area.y + area.height - height))
    : area.y + Math.floor((area.height - height) / 2);
  return {
    bounds: { x, y, width, height },
    maximized: state?.maximized ?? false,
  };
}

export function readWindowState(file) {
  try {
    return validateWindowState(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    return null;
  }
}

export function saveWindowState(file, state) {
  const valid = validateWindowState(state);
  if (!valid) return false;
  try {
    const temporary = `${file}.${randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify(valid), { flag: 'wx' });
    renameSync(temporary, file);
    return true;
  } catch {
    return false;
  }
}

export function rememberWindowState(window, file, initial, delay = 250) {
  let normal = initial.bounds;
  let maximized = initial.maximized;
  let timer;
  function capture() {
    if (window.isDestroyed()) return;
    if (!window.isMinimized() && !window.isFullScreen()) {
      maximized = window.isMaximized();
      const bounds = maximized ? window.getNormalBounds() : window.getBounds();
      if (validBounds(bounds)) normal = bounds;
    }
  }
  function flush() {
    clearTimeout(timer);
    capture();
    saveWindowState(file, { bounds: normal, maximized });
  }
  function schedule() {
    capture();
    clearTimeout(timer);
    timer = setTimeout(flush, delay);
  }
  for (const event of ['move', 'resize', 'maximize', 'unmaximize'])
    window.on(event, schedule);
  window.on('close', flush);
  window.on('closed', () => clearTimeout(timer));
}
