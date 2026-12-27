import express from 'express';
import { API_PREFIX, APP_VERSION, BODY_LIMIT, HEALTH_PATH } from './config.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { createCorsMiddleware } from './middleware/cors.js';
import {
  errorHandler,
  methodNotAllowedHandler,
  notFoundHandler,
} from './middleware/errors.js';
import { bookClosed } from './errors.js';
import { mountRoutes } from './routes/index.js';

export function createApp({
  store = null,
  allowedOrigins = [],
  now = () => new Date(),
  token = null,
} = {}) {
  const app = express();
  app.disable('x-powered-by');

  app.use(createCorsMiddleware({ allowedOrigins }));

  app.get(HEALTH_PATH, (req, res) => {
    res.status(200).json({ status: 'ok', version: APP_VERSION });
  });
  app.all(HEALTH_PATH, methodNotAllowedHandler);

  app.use(
    API_PREFIX,
    express.json({ limit: BODY_LIMIT, type: 'application/json' }),
  );
  app.use(API_PREFIX, createAuthMiddleware({ token }));

  if (store) {
    app.use(API_PREFIX, (req, res, next) => {
      const expectedBook = req.get('X-Gold-Book');
      if (expectedBook && expectedBook !== store.active?.id) {
        next(
          bookClosed('The active book changed. Retry in the intended book.'),
        );
        return;
      }
      if (store.active) {
        next();
        return;
      }
      const isBooksRoute =
        req.path === '/books' || req.path.startsWith('/books/');
      const isDeviceRoute = req.path === '/device';
      if (isBooksRoute || isDeviceRoute) {
        next();
        return;
      }
      next(bookClosed());
    });

    const router = express.Router();
    mountRoutes(router, { store, now });
    app.use(API_PREFIX, router);
  }

  app.use(API_PREFIX, notFoundHandler);
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
