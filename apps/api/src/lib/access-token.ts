import { SignJWT, errors, jwtVerify } from 'jose';
import { env } from '../config/env';
import { authConfig } from '../modules/auth/auth.config';

const secret = new TextEncoder().encode(env.JWT_SECRET);

export interface AccessTokenClaims {
  userId: string;
  sessionId: string;
}

export function signAccessToken(claims: AccessTokenClaims): Promise<string> {
  return new SignJWT({ sid: claims.sessionId })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(claims.userId)
    .setIssuer(authConfig.issuer)
    .setIssuedAt()
    .setExpirationTime(`${authConfig.accessTokenTtlSeconds}s`)
    .sign(secret);
}

export type AccessTokenResult =
  { ok: true; claims: AccessTokenClaims } | { ok: false; reason: 'expired' | 'invalid' };

export async function verifyAccessToken(token: string): Promise<AccessTokenResult> {
  try {
    const { payload } = await jwtVerify(token, secret, {
      issuer: authConfig.issuer,
      algorithms: ['HS256'],
    });
    if (typeof payload.sub !== 'string' || typeof payload.sid !== 'string') {
      return { ok: false, reason: 'invalid' };
    }
    return { ok: true, claims: { userId: payload.sub, sessionId: payload.sid } };
  } catch (error) {
    return { ok: false, reason: error instanceof errors.JWTExpired ? 'expired' : 'invalid' };
  }
}
