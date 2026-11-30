import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { ERROR_CODES, type ApiErrorBody } from '@damp/shared';
import { AppError } from '../lib/errors';

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(AppError.notFound(`No API route for ${req.method} ${req.path}`));
};

interface HttpLikeError {
  status?: number;
  statusCode?: number;
  type?: string;
}

function isPrismaError(err: unknown, code: string): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { name?: unknown }).name === 'PrismaClientKnownRequestError' &&
    (err as { code?: unknown }).code === code
  );
}

/** The database's exclusion constraints refused an overlapping use of a room. */
export function isRoomOverlap(err: unknown): boolean {
  return /class_sessions_no_room_overlap|room_bookings_no_overlap|23P01/.test(
    String((err as Error | null)?.message),
  );
}

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const requestId = String(req.id ?? '');
  let status = 500;
  let body: ApiErrorBody['error'] = {
    code: ERROR_CODES.INTERNAL_ERROR,
    message: 'Something went wrong on the server. Please try again.',
  };

  if (err instanceof AppError) {
    status = err.status;
    body = { code: err.code, message: err.message, details: err.details };
  } else if (err instanceof ZodError) {
    status = 400;
    body = {
      code: ERROR_CODES.VALIDATION_FAILED,
      message: 'Some of the submitted information is not valid.',
      details: err.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    };
  } else if ((err as { name?: unknown } | null)?.name === 'MulterError') {
    // Upload limits (file too large, too many files).
    const tooLarge = (err as { code?: unknown }).code === 'LIMIT_FILE_SIZE';
    status = tooLarge ? 413 : 400;
    body = {
      code: ERROR_CODES.VALIDATION_FAILED,
      message: tooLarge ? 'The file is too large.' : 'The upload could not be accepted.',
    };
  } else if (isPrismaError(err, 'P2002')) {
    // Safety net: a uniqueness rule in the database caught a duplicate that
    // the service did not check for first (e.g. two requests at once).
    status = 409;
    body = { code: ERROR_CODES.CONFLICT, message: 'That already exists.' };
  } else if (isRoomOverlap(err)) {
    // The database refused two things in one room at the same time.
    status = 409;
    body = {
      code: 'ROOM_UNAVAILABLE',
      message: 'That room is already booked at that time.',
    };
  } else if (isPrismaError(err, 'P2025')) {
    status = 404;
    body = { code: ERROR_CODES.NOT_FOUND, message: 'Not found.' };
  } else {
    // Errors raised by Express body parsing (bad JSON, body too large).
    const httpError = err as HttpLikeError;
    const httpStatus = httpError.status ?? httpError.statusCode;
    if (httpStatus && httpStatus >= 400 && httpStatus < 500) {
      status = httpStatus;
      body = {
        code: ERROR_CODES.VALIDATION_FAILED,
        message:
          httpError.type === 'entity.too.large'
            ? 'The request is too large.'
            : 'The request could not be understood.',
      };
    }
  }

  if (status >= 500) {
    req.log.error({ err }, 'Unhandled error');
  } else {
    req.log.debug({ code: body.code, status }, body.message);
  }

  res.status(status).json({ error: { ...body, requestId } } satisfies ApiErrorBody);
};
