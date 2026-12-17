import express from 'express';
import { API_PREFIX, APP_VERSION, BODY_LIMIT, HEALTH_PATH } from './config.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { createCorsMiddleware } from './middleware/cors.js';
import {
  errorHandler,
  methodNotAllowedHandler,
  notFoundHandler,
} from './middleware/errors.js';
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

  // Without a store there is no data to serve, so only the health endpoint
  // is mounted and every resource path answers 404 instead of a 500.
  if (store) {
    const router = express.Router();
    mountRoutes(router, { store, now });
    app.use(API_PREFIX, router);
  }

  app.use(API_PREFIX, notFoundHandler);
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
