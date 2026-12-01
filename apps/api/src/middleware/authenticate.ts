import type { RequestHandler } from 'express';
import { AUTH_ERROR_CODES, type Role } from '@damp/shared';
import { verifyAccessToken } from '../lib/access-token';
import { AppError } from '../lib/errors';
import { createActor } from '../lib/permissions/actor';
import { prisma } from '../lib/prisma';
import { authConfig } from '../modules/auth/auth.config';
import type { AuthContext } from '../types/express';

type AuthFailure = 'missing' | 'expired' | 'invalid';

/**
 * Identifies the caller from the access-token cookie. Never rejects: routes
 * that need a signed-in user add `requireAuth`.
 *
 * The token proves which session is calling; the session and the account are
 * then checked in the database on every request, so signing out, suspending
 * a user or changing a role takes effect immediately.
 */
/**
 * Who an access token belongs to, checked against the session and the account
 * in the database. Shared by HTTP requests and the realtime connection.
 */
export async function resolveAccessToken(
  token: unknown,
): Promise<{ ok: true; auth: AuthContext } | { ok: false; reason: AuthFailure }> {
  if (typeof token !== 'string' || token === '') return { ok: false, reason: 'missing' };

  const verified = await verifyAccessToken(token);
  if (!verified.ok) return { ok: false, reason: verified.reason };

  const session = await prisma.session.findUnique({
    where: { id: verified.claims.sessionId },
    select: {
      id: true,
      userId: true,
      revokedAt: true,
      expiresAt: true,
      user: {
        select: {
          status: true,
          roles: { select: { role: true } },
          studentProfile: { select: { id: true } },
          teacherProfile: { select: { id: true } },
        },
      },
    },
  });

  const usable =
    session !== null &&
    session.userId === verified.claims.userId &&
    session.revokedAt === null &&
    session.expiresAt > new Date() &&
    session.user.status === 'ACTIVE';
  if (!usable) return { ok: false, reason: 'invalid' };

  return {
    ok: true,
    auth: {
      userId: session.userId,
      sessionId: session.id,
      roles: session.user.roles.map((r) => r.role as Role),
      studentProfileId: session.user.studentProfile?.id ?? null,
      teacherProfileId: session.user.teacherProfile?.id ?? null,
    },
  };
}

export const authenticate: RequestHandler = async (req, _res, next) => {
  const result = await resolveAccessToken(req.cookies?.[authConfig.cookies.access]);
  if (!result.ok) {
    req.authFailure = result.reason;
    return next();
  }
  req.auth = result.auth;
  req.actor = createActor(req.auth);
  next();
};

export const requireAuth: RequestHandler = (req, _res, next) => {
  if (req.auth) return next();
  if (req.authFailure === 'expired') {
    // The web app reacts to this code by refreshing the session and retrying.
    return next(
      new AppError(401, AUTH_ERROR_CODES.ACCESS_TOKEN_EXPIRED, 'Your session needs refreshing.'),
    );
  }
  next(AppError.unauthenticated());
};

/** Allows the request only when the user holds at least one of the roles. */
export function requireRole(...roles: Role[]): RequestHandler {
  return (req, res, next) => {
    requireAuth(req, res, (error?: unknown) => {
      if (error) return next(error);
      if (req.auth!.roles.some((role) => roles.includes(role))) return next();
      next(AppError.forbidden());
    });
  };
}
