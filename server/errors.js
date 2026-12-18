export class AppError extends Error {
  constructor(code, status, message, details) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

export function validationError(message = 'Request is not valid.', details) {
  return new AppError('VALIDATION_ERROR', 400, message, details);
}

export function unauthorized(message = 'A valid bearer token is required.') {
  return new AppError('UNAUTHORIZED', 401, message);
}

export function forbiddenOrigin(message = 'Origin is not allowed.') {
  return new AppError('FORBIDDEN_ORIGIN', 403, message);
}

export function notFound(message = 'Route not found.') {
  return new AppError('NOT_FOUND', 404, message);
}

export function bookClosed(message = 'No book is open.') {
  return new AppError('BOOK_CLOSED', 409, message);
}

export function methodNotAllowed(message = 'Method is not allowed.') {
  return new AppError('METHOD_NOT_ALLOWED', 405, message);
}

export function payloadTooLarge(
  message = 'Request body exceeds the 20 MB limit.',
) {
  return new AppError('PAYLOAD_TOO_LARGE', 413, message);
}

export function toErrorPayload(error) {
  const payload = {
    code: error.code,
    message: error.message,
  };
  if (error.details !== undefined) {
    payload.details = error.details;
  }
  return { error: payload };
}
