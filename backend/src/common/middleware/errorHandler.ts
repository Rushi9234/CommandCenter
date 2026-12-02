import { NextFunction, Request, Response } from 'express';
import { AppError, BadRequestError, ConflictError, NotFoundError } from '../errors';
import { getLogger } from '../logging/loggerFactory';

// DATA-06: Precise translation of PostgreSQL constraint codes to domain AppErrors
export const translatePgError = (err: any): AppError | null => {
  const code = err?.code;
  if (!code || typeof code !== 'string') return null;

  // Duplicate key violation (23505) -> 409 Conflict
  if (code === '23505') {
    return new ConflictError('This request conflicts with an existing record');
  }

  // Invalid text representation (22P02) -> 400 Bad Request
  if (code === '22P02') {
    return new BadRequestError('One or more identifiers in this request are invalid');
  }

  // Invalid datetime format (22007) or overflow (22008) -> 400 Bad Request
  if (code === '22007' || code === '22008') {
    return new BadRequestError('One or more date values in this request are invalid');
  }

  // Foreign key violation (23503)
  if (code === '23503') {
    const detail = typeof err?.detail === 'string' ? err.detail : '';

    // Inserting/updating a non-existent foreign reference -> 404 NotFoundError
    const notPresentMatch = detail.match(/Key \(([^)]+)\)=\([^)]+\) is not present in table "([^"]+)"/);
    if (notPresentMatch) {
      const rawTable = notPresentMatch[2];
      const resource = rawTable.endsWith('s') ? rawTable.slice(0, -1) : rawTable;
      return new NotFoundError(`Referenced ${resource} does not exist`);
    }

    // Deleting a parent row that still has child references -> 409 ConflictError
    const stillReferencedMatch = detail.match(/Key \(([^)]+)\)=\([^)]+\) is still referenced from table "([^"]+)"/);
    if (stillReferencedMatch) {
      const rawTable = stillReferencedMatch[2];
      return new ConflictError(`This action cannot be completed because related ${rawTable} still exist`);
    }

    return new ConflictError('This action cannot be completed because related records still exist');
  }

  return null;
};

// Single place that turns a thrown error into an HTTP response. Preserves the
// `{ error: string }` shape every controller already returned before this
// refactor. Known (AppError) failures keep their specific status and message;
// anything unexpected returns a generic 500 rather than leaking internals.
//
// Milestone 11: every branch now logs a structured line carrying the
// request ID (requestId.ts, registered before every route), HTTP method,
// route path, and the error's type/status -- enough to correlate a log
// line back to the request that produced it without ever including
// request bodies, headers, or the error's own message/stack for AppErrors
// (those are expected, user-facing failures, not something that needs a
// stack trace). Unexpected errors still log their message for debugging,
// same as before -- nothing in this app's error paths puts a secret in
// `err.message` (passwords/tokens are never echoed back in a thrown
// error), so this doesn't introduce a new leakage risk.
export const errorHandler = (err: any, req: Request, res: Response, _next: NextFunction) => {
  const logger = getLogger();

  if (err instanceof AppError) {
    logger.error('Request error', {
      event: 'request.error',
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      errorType: err.constructor.name,
      statusCode: err.status,
    });
    return res.status(err.status).json({ error: err.message });
  }

  // Handle malformed JSON bodies from express.json() / body-parser cleanly as 400 Bad Request
  if (err instanceof SyntaxError && (err as any).status === 400 && 'body' in err) {
    logger.error('Request error', {
      event: 'request.error',
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      errorType: 'BodyParseSyntaxError',
      statusCode: 400,
    });
    return res.status(400).json({ error: 'Invalid JSON request body' });
  }

  // Handle PayloadTooLargeError from express.json() cleanly as 413 Payload Too Large
  if (err?.type === 'entity.too.large' || err?.status === 413 || err?.name === 'PayloadTooLargeError') {
    logger.error('Request error', {
      event: 'request.error',
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      errorType: 'PayloadTooLargeError',
      statusCode: 413,
    });
    return res.status(413).json({ error: 'Attachment file size exceeds maximum limit of 5 MB' });
  }

  // Handle CORS rejection as 403 Forbidden instead of 500
  if (err?.message === 'Not allowed by CORS') {
    logger.error('Request error', {
      event: 'request.error',
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      errorType: 'CorsForbiddenError',
      statusCode: 403,
    });
    return res.status(403).json({ error: 'Not allowed by CORS' });
  }

  // Milestone 40: an untranslated raw Postgres error still gets logged with
  // its real code/message (debugging value, server-side only) but the
  // CLIENT only ever sees the safe, generic AppError this code maps to --
  // never the original err.message, which is exactly the thing that could
  // carry a table/constraint name.
  const translated = translatePgError(err);
  if (translated) {
    logger.error('Request error', {
      event: 'request.error',
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      errorType: 'PostgresError',
      pgCode: err.code,
      statusCode: translated.status,
    });
    return res.status(translated.status).json({ error: translated.message });
  }

  logger.error('Request error', {
    event: 'request.error',
    requestId: req.requestId,
    method: req.method,
    path: req.path,
    errorType: err?.constructor?.name || 'UnknownError',
    statusCode: 500,
    errorMessage: err?.message,
  });
  res.status(500).json({ error: 'Internal server error' });
};
