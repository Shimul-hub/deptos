import { Router, type Request } from 'express';
import {
  changePasswordRequestSchema,
  emailOnlyRequestSchema,
  loginRequestSchema,
  setPasswordWithTokenRequestSchema,
  verifyLinkRequestSchema,
  type AuthResponse,
  type LinkPreview,
  type MessageResponse,
} from '@damp/shared';
import { createRateLimiter } from '../../lib/rate-limit';
import { prisma } from '../../lib/prisma';
import { requireAuth } from '../../middleware/authenticate';
import { authConfig } from './auth.config';
import * as authService from './auth.service';
import { clearSessionCookies, setSessionCookies } from './cookies';
import {
  refreshSession,
  revokeByRefreshToken,
  revokeSession,
  revokeUserSessions,
  type ClientInfo,
} from './session.service';

export const authRouter = Router();

const clientInfo = (req: Request): ClientInfo => ({
  ipAddress: req.ip ?? null,
  userAgent: req.get('user-agent') ?? null,
});

const typedEmail = (req: Request) =>
  String(req.body?.email ?? '')
    .toLowerCase()
    .slice(0, 254);

// Limits per client address. The per-account lock (5 wrong passwords) is
// separate and lives in the service.
const loginLimiter = createRateLimiter({
  limit: 30,
  windowMinutes: 15,
  message: 'Too many sign-in attempts from this device. Wait a few minutes and try again.',
});
const linkRequestLimiter = createRateLimiter({
  limit: 5,
  windowMinutes: 60,
  message: 'A link was requested too many times. Check your inbox, or try again in an hour.',
  keySuffix: typedEmail,
});
const linkUseLimiter = createRateLimiter({
  limit: 30,
  windowMinutes: 15,
  message: 'Too many attempts. Wait a few minutes and try again.',
});
const refreshLimiter = createRateLimiter({
  limit: 120,
  windowMinutes: 15,
  message: 'Too many requests. Wait a moment and try again.',
});

// ── Sign in / out ─────────────────────────────────────────────────

authRouter.post('/login', loginLimiter, async (req, res) => {
  const input = loginRequestSchema.parse(req.body);
  const { session, user } = await authService.login(input, clientInfo(req));
  setSessionCookies(res, session);
  res.json({ user } satisfies AuthResponse);
});

authRouter.post('/refresh', refreshLimiter, async (req, res) => {
  const token: unknown = req.cookies?.[authConfig.cookies.refresh];
  if (typeof token !== 'string' || token === '') {
    clearSessionCookies(res);
    res.status(401).json({
      error: {
        code: 'SESSION_EXPIRED',
        message: 'Your session has ended. Please sign in again.',
        requestId: String(req.id ?? ''),
      },
    });
    return;
  }
  try {
    const session = await refreshSession(token);
    setSessionCookies(res, session);
    res.json({ message: 'Session refreshed.' } satisfies MessageResponse);
  } catch (error) {
    clearSessionCookies(res);
    throw error;
  }
});

authRouter.post('/logout', async (req, res) => {
  // Works even when the access token has expired: the refresh token is enough.
  if (req.auth) await revokeSession(prisma, req.auth.sessionId, 'logout');
  const token: unknown = req.cookies?.[authConfig.cookies.refresh];
  if (typeof token === 'string' && token !== '') await revokeByRefreshToken(token, 'logout');
  clearSessionCookies(res);
  res.json({ message: 'Signed out.' } satisfies MessageResponse);
});

authRouter.post('/logout-all', requireAuth, async (req, res) => {
  await revokeUserSessions(prisma, req.auth!.userId, 'logout_all');
  clearSessionCookies(res);
  res.json({ message: 'Signed out on all devices.' } satisfies MessageResponse);
});

authRouter.get('/me', requireAuth, async (req, res) => {
  const user = await authService.loadAuthUser(prisma, req.auth!.userId);
  res.json({ user } satisfies AuthResponse);
});

// ── Activation ────────────────────────────────────────────────────

authRouter.post('/activation/request', linkRequestLimiter, async (req, res) => {
  const { email } = emailOnlyRequestSchema.parse(req.body);
  await authService.requestActivation(email);
  // Deliberately the same answer whether or not the address has an account.
  res.json({
    message:
      'If that address has an account waiting to be activated, an activation link has been sent to it.',
  } satisfies MessageResponse);
});

authRouter.post('/activation/verify', linkUseLimiter, async (req, res) => {
  const { token } = verifyLinkRequestSchema.parse(req.body);
  res.json((await authService.previewLink(token, 'ACTIVATION')) satisfies LinkPreview);
});

authRouter.post('/activation/complete', linkUseLimiter, async (req, res) => {
  const { token, password } = setPasswordWithTokenRequestSchema.parse(req.body);
  const { session, user } = await authService.completeActivation(token, password, clientInfo(req));
  setSessionCookies(res, session);
  res.json({ user } satisfies AuthResponse);
});

// ── Password ──────────────────────────────────────────────────────

authRouter.post('/password/forgot', linkRequestLimiter, async (req, res) => {
  const { email } = emailOnlyRequestSchema.parse(req.body);
  await authService.requestPasswordReset(email);
  res.json({
    message: 'If that address has an active account, a password reset link has been sent to it.',
  } satisfies MessageResponse);
});

authRouter.post('/password/reset/verify', linkUseLimiter, async (req, res) => {
  const { token } = verifyLinkRequestSchema.parse(req.body);
  res.json((await authService.previewLink(token, 'PASSWORD_RESET')) satisfies LinkPreview);
});

authRouter.post('/password/reset', linkUseLimiter, async (req, res) => {
  const { token, password } = setPasswordWithTokenRequestSchema.parse(req.body);
  await authService.resetPassword(token, password, clientInfo(req));
  clearSessionCookies(res);
  res.json({
    message: 'Your password has been changed. Sign in with the new password.',
  } satisfies MessageResponse);
});

authRouter.post('/password/change', requireAuth, linkUseLimiter, async (req, res) => {
  const input = changePasswordRequestSchema.parse(req.body);
  await authService.changePassword(
    req.auth!.userId,
    req.auth!.sessionId,
    input.currentPassword,
    input.newPassword,
    clientInfo(req),
  );
  res.json({
    message: 'Your password has been changed. Other devices have been signed out.',
  } satisfies MessageResponse);
});
