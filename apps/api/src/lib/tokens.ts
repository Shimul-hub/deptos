import { createHash, randomBytes } from 'node:crypto';

/** SHA-256 of a random token. Only this is stored; the token itself is given out once. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** A 256-bit random token in URL-safe form, with the hash to store. */
export function generateToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: hashToken(token) };
}
