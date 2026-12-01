/** Sign-in policy in one place. */
export const authConfig = {
  /** Lifetime of the short access token. */
  accessTokenTtlSeconds: 15 * 60,
  /** A session ends after this long without use. */
  sessionIdleDays: 14,
  /** A session can never live longer than this, however often it is used. */
  sessionAbsoluteDays: 60,
  /**
   * A just-replaced refresh token is still accepted for this long, so two
   * browser tabs refreshing at the same moment do not sign the user out.
   */
  refreshGraceSeconds: 30,
  /** Wrong passwords in a row before the account is locked. */
  maxFailedLogins: 5,
  lockMinutes: 15,
  activationLinkHours: 72,
  passwordResetLinkMinutes: 60,
  cookies: {
    access: 'damp_access',
    refresh: 'damp_refresh',
    /** The refresh cookie is only sent to these endpoints. */
    refreshPath: '/api/auth',
  },
  issuer: 'damp',
} as const;
