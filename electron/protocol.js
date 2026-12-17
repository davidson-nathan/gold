import { net, protocol } from 'electron';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { APP_HOST, APP_SCHEME } from './security.js';

export function registerAppScheme() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
      },
    },
  ]);
}

function notFoundResponse() {
  return new Response('Not found', {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}

function resolveAssetPath(rootDir, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) {
    return null;
  }
  const relativePath =
    decoded === '/' || decoded === '' ? '/index.html' : decoded;
  const filePath = resolve(join(rootDir, relativePath));
  if (filePath !== rootDir && !filePath.startsWith(rootDir + sep)) {
    return null;
  }
  return filePath;
}

export function installAppProtocol(rootDir) {
  const root = resolve(rootDir);

  protocol.handle(APP_SCHEME, async (request) => {
    let url;
    try {
      url = new URL(request.url);
    } catch {
      return notFoundResponse();
    }
    if (url.host !== APP_HOST) {
      return notFoundResponse();
    }

    const filePath = resolveAssetPath(root, url.pathname);
    if (!filePath) {
      return notFoundResponse();
    }

    try {
      return await net.fetch(pathToFileURL(filePath).toString());
    } catch {
      return notFoundResponse();
    }
  });
}
