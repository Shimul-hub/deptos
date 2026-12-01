import { AUTH_ERROR_CODES } from '@damp/shared';
import { signAccessToken } from '../../lib/access-token';
import { recordAudit, type Db } from '../../lib/audit';
import { AppError } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import { disconnectSession } from '../../lib/realtime';
import { generateToken, hashToken } from '../../lib/tokens';
import { authConfig } from './auth.config';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ClientInfo {
  ipAddress: string | null;
  userAgent: string | null;
}

export interface IssuedSession {
  sessionId: string;
  accessToken: string;
  /** Absent when an already-rotated token was accepted within the grace period. */
  refreshToken?: string;
  refreshExpiresAt: Date;
}

function idleExpiry(now: Date, absoluteExpiresAt: Date): Date {
  const idle = new Date(now.getTime() + authConfig.sessionIdleDays * DAY_MS);
  return idle < absoluteExpiresAt ? idle : absoluteExpiresAt;
}

/** Starts a session for a user who has just proved who they are. */
export async function createSession(
  db: Db,
  userId: string,
  client: ClientInfo,
): Promise<IssuedSession> {
  const now = new Date();
  const absoluteExpiresAt = new Date(now.getTime() + authConfig.sessionAbsoluteDays * DAY_MS);
  const { token, tokenHash } = generateToken();

  const session = await db.session.create({
    data: {
      userId,
      refreshTokenHash: tokenHash,
      expiresAt: idleExpiry(now, absoluteExpiresAt),
      absoluteExpiresAt,
      ipAddress: client.ipAddress,
      userAgent: client.userAgent?.slice(0, 300) ?? null,
    },
  });

  return {
    sessionId: session.id,
    accessToken: await signAccessToken({ userId, sessionId: session.id }),
    refreshToken: token,
    refreshExpiresAt: session.expiresAt,
  };
}

const sessionExpired = () =>
  new AppError(
    401,
    AUTH_ERROR_CODES.SESSION_EXPIRED,
    'Your session has ended. Please sign in again.',
  );

/**
 * Exchanges a refresh token for a new access token and replaces the refresh
 * token (rotation). Presenting a token that was replaced long ago means it
 * was copied, so the whole session is ended.
 */
export async function refreshSession(refreshToken: string): Promise<IssuedSession> {
  const presentedHash = hashToken(refreshToken);
  const now = new Date();

  const session = await prisma.session.findFirst({
    where: {
      OR: [{ refreshTokenHash: presentedHash }, { previousRefreshTokenHash: presentedHash }],
    },
    include: { user: { select: { status: true } } },
  });

  if (
    !session ||
    session.revokedAt ||
    session.expiresAt <= now ||
    session.user.status !== 'ACTIVE'
  ) {
    throw sessionExpired();
  }

  const accessToken = () => signAccessToken({ userId: session.userId, sessionId: session.id });
  const withinGrace =
    session.rotatedAt !== null &&
    now.getTime() - session.rotatedAt.getTime() <= authConfig.refreshGraceSeconds * 1000;

  if (session.previousRefreshTokenHash === presentedHash) {
    if (withinGrace) {
      // Another tab refreshed a moment ago; the browser already holds the new token.
      return {
        sessionId: session.id,
        accessToken: await accessToken(),
        refreshExpiresAt: session.expiresAt,
      };
    }
    await prisma.$transaction(async (tx) => {
      await tx.session.update({
        where: { id: session.id },
        data: { revokedAt: now, revokedReason: 'refresh_token_reuse' },
      });
      await recordAudit(tx, {
        action: 'auth.refresh_token_reuse',
        entityType: 'Session',
        entityId: session.id,
        actorId: session.userId,
        summary: 'A replaced sign-in token was used again; the session was ended as a precaution.',
      });
    });
    throw sessionExpired();
  }

  const { token, tokenHash } = generateToken();
  const expiresAt = idleExpiry(now, session.absoluteExpiresAt);
  // Conditional on the token still being current, so of two simultaneous
  // requests exactly one rotates.
  const rotated = await prisma.session.updateMany({
    where: { id: session.id, refreshTokenHash: presentedHash, revokedAt: null },
    data: {
      refreshTokenHash: tokenHash,
      previousRefreshTokenHash: presentedHash,
      rotatedAt: now,
      lastUsedAt: now,
      expiresAt,
    },
  });

  if (rotated.count === 0) {
    // Lost the race to a simultaneous refresh; that request set the new cookie.
    return { sessionId: session.id, accessToken: await accessToken(), refreshExpiresAt: expiresAt };
  }

  return {
    sessionId: session.id,
    accessToken: await accessToken(),
    refreshToken: token,
    refreshExpiresAt: expiresAt,
  };
}

export async function revokeSession(db: Db, sessionId: string, reason: string): Promise<void> {
  await db.session.updateMany({
    where: { id: sessionId, revokedAt: null },
    data: { revokedAt: new Date(), revokedReason: reason },
  });
  // Its open browsers stop receiving notifications at once.
  disconnectSession(sessionId);
}

/** Ends every session of a user, optionally keeping the one in use. Returns how many ended. */
export async function revokeUserSessions(
  db: Db,
  userId: string,
  reason: string,
  exceptSessionId?: string,
): Promise<number> {
  const where = {
    userId,
    revokedAt: null,
    ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}),
  };
  const ending = await db.session.findMany({ where, select: { id: true } });
  const result = await db.session.updateMany({
    where,
    data: { revokedAt: new Date(), revokedReason: reason },
  });
  for (const session of ending) disconnectSession(session.id);
  return result.count;
}

/** Ends the session that a refresh token belongs to (used by sign-out). */
export async function revokeByRefreshToken(refreshToken: string, reason: string): Promise<void> {
  const presentedHash = hashToken(refreshToken);
  const ending = await prisma.session.findMany({
    where: {
      revokedAt: null,
      OR: [{ refreshTokenHash: presentedHash }, { previousRefreshTokenHash: presentedHash }],
    },
    select: { id: true },
  });
  await prisma.session.updateMany({
    where: {
      revokedAt: null,
      OR: [{ refreshTokenHash: presentedHash }, { previousRefreshTokenHash: presentedHash }],
    },
    data: { revokedAt: new Date(), revokedReason: reason },
  });
  for (const session of ending) disconnectSession(session.id);
}
