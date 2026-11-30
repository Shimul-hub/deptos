import { z } from 'zod';

/**
 * Every failed API response has this shape, so the web app can handle
 * errors in one place.
 */
export const apiErrorSchema = z.object({
  error: z.object({
    /** Stable machine-readable code, e.g. ROOM_UNAVAILABLE. */
    code: z.string(),
    /** Human-readable message that is safe to show to the user. */
    message: z.string(),
    /** Optional extra data, e.g. per-field validation problems. */
    details: z.unknown().optional(),
    /** Id of the request, for finding it in the server log. */
    requestId: z.string().optional(),
  }),
});

export type ApiErrorBody = z.infer<typeof apiErrorSchema>;

export const ERROR_CODES = {
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];
