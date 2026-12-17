import {
  AppError,
  methodNotAllowed,
  notFound,
  payloadTooLarge,
  toErrorPayload,
  validationError,
} from '../errors.js';

function isPayloadTooLarge(error) {
  return Boolean(
    error &&
    (error.type === 'entity.too.large' ||
      error.status === 413 ||
      error.statusCode === 413),
  );
}

function isInvalidBody(error) {
  if (!error) {
    return false;
  }
  if (error.type === 'entity.parse.failed') {
    return true;
  }
  return (
    error instanceof SyntaxError && error.status === 400 && 'body' in error
  );
}

export function mapError(error) {
  if (error instanceof AppError) {
    return error;
  }
  if (isPayloadTooLarge(error)) {
    return payloadTooLarge();
  }
  if (isInvalidBody(error)) {
    return validationError('Request body is not valid JSON.');
  }
  return new AppError('INTERNAL', 500, 'Internal server error.');
}

export function notFoundHandler(req, res, next) {
  next(notFound(`No route matches ${req.method} ${req.originalUrl}.`));
}

export function methodNotAllowedHandler(req, res, next) {
  next(
    methodNotAllowed(`${req.method} is not allowed for ${req.originalUrl}.`),
  );
}

export function errorHandler(error, req, res, next) {
  if (res.headersSent) {
    next(error);
    return;
  }
  const mapped = mapError(error);
  if (mapped.status >= 500) {
    const stack =
      error && typeof error.stack === 'string' ? error.stack : error;
    console.error(`[${mapped.code}] ${stack}`);
  }
  res.status(mapped.status).json(toErrorPayload(mapped));
}
