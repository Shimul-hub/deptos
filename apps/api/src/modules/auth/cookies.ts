import type { CookieOptions, Response } from 'express';
import { isProduction } from '../../config/env';
import { authConfig } from './auth.config';
import type { IssuedSession } from './session.service';

// httpOnly: page scripts cannot read the tokens, so a script-injection bug
// cannot steal a session. secure: sent over HTTPS only (production).
const base: CookieOptions = { httpOnly: true, secure: isProduction };

const accessOptions: CookieOptions = { ...base, sameSite: 'lax', path: '/' };
const refreshOptions: CookieOptions = {
  ...base,
  sameSite: 'strict',
  path: authConfig.cookies.refreshPath,
};

export function setSessionCookies(res: Response, session: IssuedSession): void {
  res.cookie(authConfig.cookies.access, session.accessToken, {
    ...accessOptions,
    maxAge: authConfig.accessTokenTtlSeconds * 1000,
  });
  if (session.refreshToken) {
    res.cookie(authConfig.cookies.refresh, session.refreshToken, {
      ...refreshOptions,
      expires: session.refreshExpiresAt,
    });
  }
}

export function clearSessionCookies(res: Response): void {
  res.clearCookie(authConfig.cookies.access, accessOptions);
  res.clearCookie(authConfig.cookies.refresh, refreshOptions);
}
