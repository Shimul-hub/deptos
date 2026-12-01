import type { RequestHandler } from 'express';
import { AUTH_ERROR_CODES } from '@damp/shared';
import { env } from '../config/env';
import { AppError } from '../lib/errors';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Cross-site request forgery protection. Sign-in uses cookies, so a request
 * that changes something is only accepted when the browser says it came from
 * our own web app. Browsers always send `Origin` on such requests; tools
 * without an Origin header (scripts, tests) carry no browser cookies of a
 * victim and are let through.
 */
export const originCheck: RequestHandler = (req, _res, next) => {
  if (SAFE_METHODS.has(req.method)) return next();

  const origin = req.get('origin');
  if (origin === undefined || origin === env.WEB_ORIGIN) return next();

  next(
    new AppError(
      403,
      AUTH_ERROR_CODES.BAD_ORIGIN,
      'This request did not come from the application.',
    ),
  );
};
