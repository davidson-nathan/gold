import { createHash, timingSafeEqual } from 'node:crypto';
import { unauthorized } from '../errors.js';

const BEARER_PATTERN = /^Bearer +(\S+)$/i;

export function parseBearerToken(header) {
  if (typeof header !== 'string') {
    return null;
  }
  const match = BEARER_PATTERN.exec(header.trim());
  return match ? match[1] : null;
}

function digest(value) {
  return createHash('sha256').update(value, 'utf8').digest();
}

export function tokensMatch(provided, expected) {
  if (
    typeof provided !== 'string' ||
    typeof expected !== 'string' ||
    expected.length === 0
  ) {
    return false;
  }
  return timingSafeEqual(digest(provided), digest(expected));
}

export function createAuthMiddleware({ token } = {}) {
  return function authMiddleware(req, res, next) {
    const provided = parseBearerToken(req.get('authorization'));
    if (!tokensMatch(provided, token)) {
      res.set('WWW-Authenticate', 'Bearer');
      next(unauthorized());
      return;
    }
    next();
  };
}
