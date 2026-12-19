/* global require */

const { contextBridge, ipcRenderer } = require('electron');

const MAX_CONTENT_BYTES = 20 * 1024 * 1024;
const THEME_SOURCES = ['system', 'light', 'dark'];

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function assertString(value, name, maxLength) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError(`${name} must be a non-empty string.`);
  }
  if (maxLength !== undefined && value.length > maxLength) {
    throw new RangeError(`${name} exceeds the allowed length.`);
  }
}

function validateSaveFile(options) {
  if (!isPlainObject(options)) {
    throw new TypeError('saveFile options must be an object.');
  }
  assertString(options.defaultName, 'defaultName', 255);
  if (typeof options.content !== 'string') {
    throw new TypeError('content must be a string.');
  }
  if (new TextEncoder().encode(options.content).length > MAX_CONTENT_BYTES) {
    throw new RangeError('content exceeds the 20 MB limit.');
  }
  return { defaultName: options.defaultName, content: options.content };
}

function validatePrintPdf(options) {
  if (!isPlainObject(options)) {
    throw new TypeError('printPdf options must be an object.');
  }
  const name = options.defaultName;
  assertString(name, 'defaultName', 255);
  if (name.includes('/') || name.includes('\\')) {
    throw new TypeError('defaultName must be a plain file name.');
  }
  return { defaultName: name };
}

function validateOpenFile(options) {
  if (options === undefined || options === null) {
    return { filters: [] };
  }
  if (!isPlainObject(options)) {
    throw new TypeError('openFile options must be an object.');
  }
  const filters = options.filters ?? [];
  if (!Array.isArray(filters)) {
    throw new TypeError('filters must be an array.');
  }
  const normalized = filters.map((filter) => {
    if (!isPlainObject(filter)) {
      throw new TypeError('Each filter must be an object.');
    }
    const extensions = filter.extensions ?? [];
    if (!Array.isArray(extensions)) {
      throw new TypeError('Filter extensions must be an array.');
    }
    return {
      name: typeof filter.name === 'string' ? filter.name : '',
      extensions: extensions.map((extension) => String(extension)),
    };
  });
  return { filters: normalized };
}

contextBridge.exposeInMainWorld('gold', {
  platform: process.platform,
  serverInfo: () => ipcRenderer.invoke('gold:server-info'),
  saveFile: (options) =>
    ipcRenderer.invoke('gold:save-file', validateSaveFile(options)),
  printPdf: (options) =>
    ipcRenderer.invoke('gold:print-pdf', validatePrintPdf(options)),
  openFile: (options) =>
    ipcRenderer.invoke('gold:open-file', validateOpenFile(options)),
  showInFolder: (targetPath) => {
    assertString(targetPath, 'path');
    return ipcRenderer.invoke('gold:show-in-folder', targetPath);
  },
  setThemeSource: (mode) => {
    if (!THEME_SOURCES.includes(mode)) {
      throw new TypeError(`mode must be one of ${THEME_SOURCES.join(', ')}.`);
    }
    return ipcRenderer.invoke('gold:set-theme-source', mode);
  },
});
