import { ERROR_CODES } from '@damp/shared';

/**
 * An error that is safe to show to the user. Anything that is not an
 * AppError is reported to the client as a generic 500.
 */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }

  static badRequest(message: string, details?: unknown) {
    return new AppError(400, ERROR_CODES.VALIDATION_FAILED, message, details);
  }

  static unauthenticated(message = 'Please sign in to continue.') {
    return new AppError(401, ERROR_CODES.UNAUTHENTICATED, message);
  }

  static forbidden(message = 'You do not have permission to do this.') {
    return new AppError(403, ERROR_CODES.FORBIDDEN, message);
  }

  static notFound(message = 'Not found.') {
    return new AppError(404, ERROR_CODES.NOT_FOUND, message);
  }

  /** `code` can be a specific business code such as ROOM_UNAVAILABLE. */
  static conflict(message: string, code: string = ERROR_CODES.CONFLICT, details?: unknown) {
    return new AppError(409, code, message, details);
  }
}
