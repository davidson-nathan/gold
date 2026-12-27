import { forbiddenOrigin } from '../errors.js';

export const CORS_ALLOWED_METHODS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
export const CORS_ALLOWED_HEADERS = 'Authorization, Content-Type, X-Gold-Book';

export function createCorsMiddleware({ allowedOrigins = [] } = {}) {
  const allowed = new Set(allowedOrigins);

  return function corsMiddleware(req, res, next) {
    const origin = req.headers.origin;
    res.vary('Origin');

    if (origin && allowed.has(origin)) {
      res.set('Access-Control-Allow-Origin', origin);
      res.set('Access-Control-Allow-Methods', CORS_ALLOWED_METHODS);
      res.set('Access-Control-Allow-Headers', CORS_ALLOWED_HEADERS);
      res.set('Access-Control-Max-Age', '600');
    }

    if (req.method === 'OPTIONS') {
      if (origin && !allowed.has(origin)) {
        next(forbiddenOrigin());
        return;
      }
      res.status(204).end();
      return;
    }

    if (origin && !allowed.has(origin)) {
      next(forbiddenOrigin());
      return;
    }

    next();
  };
}
