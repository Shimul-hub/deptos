import type { Request, RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { ERROR_CODES, type ApiErrorBody } from '@damp/shared';
import { isTest } from '../config/env';

interface LimiterOptions {
  /** Requests allowed per window. */
  limit: number;
  windowMinutes: number;
  /** What to tell the person who hit the limit. */
  message: string;
  /** Extra text added to the client address to form the counting key (e.g. the e-mail typed). */
  keySuffix?: (req: Request) => string;
  /** Tests switch limiting off by default so they can make many requests. */
  enforceInTests?: boolean;
}

export function createRateLimiter(options: LimiterOptions): RequestHandler {
  const { limit, windowMinutes, message, keySuffix, enforceInTests = false } = options;

  return rateLimit({
    windowMs: windowMinutes * 60_000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: () => isTest && !enforceInTests,
    keyGenerator: (req) => {
      const address = ipKeyGenerator(req.ip ?? 'unknown');
      return keySuffix ? `${address}|${keySuffix(req)}` : address;
    },
    handler: (req, res) => {
      const body: ApiErrorBody = {
        error: { code: ERROR_CODES.RATE_LIMITED, message, requestId: String(req.id ?? '') },
      };
      res.status(429).json(body);
    },
  });
}
