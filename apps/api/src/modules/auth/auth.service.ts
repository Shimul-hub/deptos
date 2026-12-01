import {
  AUTH_ERROR_CODES,
  type AuthUser,
  type LinkPreview,
  type LoginRequest,
  type Role,
} from '@damp/shared';
import { env } from '../../config/env';
import type { AccountTokenType } from '../../generated/prisma/client';
import { recordAudit, type Db } from '../../lib/audit';
import { AppError } from '../../lib/errors';
import { mailer } from '../../lib/mailer';
import { hashPassword, verifyAgainstDummy, verifyPassword } from '../../lib/password';
import { prisma } from '../../lib/prisma';
import { generateToken, hashToken } from '../../lib/tokens';
import { authConfig } from './auth.config';
import {
  createSession,
  revokeUserSessions,
  type ClientInfo,
  type IssuedSession,
} from './session.service';

// ───────────────────────────── Helpers ─────────────────────────────

const invalidCredentials = () =>
  new AppError(401, AUTH_ERROR_CODES.INVALID_CREDENTIALS, 'The e-mail or password is not correct.');

const invalidLink = () =>
  new AppError(
    400,
    AUTH_ERROR_CODES.LINK_INVALID,
    'This link is not valid any more. It may have expired or already been used. Request a new one.',
  );

/** Everything the web app needs to know about the signed-in person. */
export async function loadAuthUser(db: Db, userId: string): Promise<AuthUser> {
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      fullName: true,
      roles: { select: { role: true }, orderBy: { role: 'asc' } },
      studentProfile: {
        select: {
          registrationNo: true,
          classRoll: true,
          batchId: true,
          batch: { select: { name: true } },
          crTerms: { where: { revokedAt: null }, select: { batchId: true } },
        },
      },
      teacherProfile: {
        select: { designation: true, initials: true, department: { select: { code: true } } },
      },
    },
  });

  const student = user.studentProfile;
  const teacher = user.teacherProfile;
  return {
    id: user.id,
    // A signed-in person always has an e-mail (database rule).
    email: user.email ?? '',
    fullName: user.fullName,
    roles: user.roles.map((r) => r.role as Role),
    student: student && {
      registrationNo: student.registrationNo,
      classRoll: student.classRoll,
      batchId: student.batchId,
      batchName: student.batch.name,
      isClassRepresentative: student.crTerms.some((term) => term.batchId === student.batchId),
    },
    teacher: teacher && {
      designation: teacher.designation,
      initials: teacher.initials,
      departmentCode: teacher.department.code,
    },
  };
}

/** Rejects passwords built from the person's own identifiers. */
async function assertPasswordNotPersonal(db: Db, userId: string, password: string): Promise<void> {
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { email: true, studentProfile: { select: { registrationNo: true } } },
  });
  const lowered = password.toLowerCase();
  const email = (user.email ?? '').toLowerCase();
  const localPart = email.split('@')[0] ?? '';
  const registrationNo = user.studentProfile?.registrationNo;

  if (
    (email !== '' && lowered === email) ||
    (localPart.length >= 4 && lowered.includes(localPart)) ||
    (registrationNo && lowered.includes(registrationNo))
  ) {
    throw AppError.badRequest(
      'Do not use your e-mail address or registration number as the password.',
      [{ path: 'password', message: 'Must not contain your e-mail or registration number.' }],
    );
  }
}

function linkFor(path: '/activate' | '/reset-password', token: string): string {
  // The token sits after "#", which browsers never send to servers, so it
  // cannot leak into access logs or Referer headers.
  return `${env.WEB_ORIGIN}${path}#token=${token}`;
}

async function issueAccountToken(
  db: Db,
  userId: string,
  type: AccountTokenType,
  issuedById: string | null,
): Promise<{ token: string; expiresAt: Date }> {
  const lifetimeMs =
    type === 'ACTIVATION'
      ? authConfig.activationLinkHours * 60 * 60 * 1000
      : authConfig.passwordResetLinkMinutes * 60 * 1000;
  const { token, tokenHash } = generateToken();
  const expiresAt = new Date(Date.now() + lifetimeMs);

  // Only the newest link of each kind works.
  await db.accountToken.deleteMany({ where: { userId, type, usedAt: null } });
  await db.accountToken.create({ data: { userId, type, tokenHash, expiresAt, issuedById } });
  return { token, expiresAt };
}

async function findUsableToken(db: Db, token: string, type: AccountTokenType) {
  const row = await db.accountToken.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: { select: { id: true, email: true, fullName: true, status: true } } },
  });
  if (!row || row.type !== type || row.usedAt || row.expiresAt <= new Date()) throw invalidLink();

  const expectedStatus = type === 'ACTIVATION' ? 'PENDING' : 'ACTIVE';
  if (row.user.status !== expectedStatus) throw invalidLink();
  return row;
}

/** Marks the token used; fails if another request used it first. */
async function consumeToken(db: Db, tokenId: string): Promise<void> {
  const consumed = await db.accountToken.updateMany({
    where: { id: tokenId, usedAt: null },
    data: { usedAt: new Date() },
  });
  if (consumed.count !== 1) throw invalidLink();
}

// ───────────────────────────── Sign in ─────────────────────────────

export async function login(
  input: LoginRequest,
  client: ClientInfo,
): Promise<{ session: IssuedSession; user: AuthUser }> {
  const user = await prisma.user.findUnique({
    where: { email: input.email },
    select: { id: true, status: true, passwordHash: true, lockedUntil: true },
  });

  if (!user || !user.passwordHash) {
    await verifyAgainstDummy(input.password);
    throw invalidCredentials();
  }

  const now = new Date();
  if (user.lockedUntil && user.lockedUntil > now) {
    const retryAfterSeconds = Math.ceil((user.lockedUntil.getTime() - now.getTime()) / 1000);
    throw new AppError(
      429,
      AUTH_ERROR_CODES.ACCOUNT_LOCKED,
      `Too many wrong passwords. Try again in ${Math.ceil(retryAfterSeconds / 60)} minute(s), or reset your password.`,
      { retryAfterSeconds },
    );
  }

  if (!(await verifyPassword(user.passwordHash, input.password))) {
    const updated = await prisma.user.update({
      where: { id: user.id },
      data: { failedLoginCount: { increment: 1 } },
      select: { failedLoginCount: true },
    });
    if (updated.failedLoginCount >= authConfig.maxFailedLogins) {
      await prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: user.id },
          data: {
            failedLoginCount: 0,
            lockedUntil: new Date(now.getTime() + authConfig.lockMinutes * 60_000),
          },
        });
        await recordAudit(tx, {
          action: 'auth.account_locked',
          entityType: 'User',
          entityId: user.id,
          summary: `Sign-in locked for ${authConfig.lockMinutes} minutes after ${authConfig.maxFailedLogins} wrong passwords.`,
          ipAddress: client.ipAddress,
        });
      });
    }
    throw invalidCredentials();
  }

  // Only someone who knows the password learns that the account is suspended.
  if (user.status !== 'ACTIVE') {
    throw new AppError(
      403,
      AUTH_ERROR_CODES.ACCOUNT_SUSPENDED,
      'This account has been deactivated. Contact the department office.',
    );
  }

  const session = await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: now },
    });
    return createSession(tx, user.id, client);
  });

  return { session, user: await loadAuthUser(prisma, user.id) };
}

// ─────────────────────────── Activation ───────────────────────────

/**
 * Creates an activation link for a pending account. Called by an
 * administrator (link returned to them) or by the person themself
 * (link e-mailed to the address on record).
 */
export async function issueActivationLink(
  userId: string,
  issuedById: string | null,
): Promise<{ link: string; expiresAt: Date; email: string; fullName: string }> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, fullName: true, status: true },
  });
  if (!user) throw AppError.notFound('User not found.');
  if (user.status !== 'PENDING') {
    throw AppError.conflict('This account is already activated.');
  }
  const email = user.email;
  if (!email) {
    throw AppError.conflict(
      'This person has no e-mail address on record. Add one before issuing an activation link.',
      'EMAIL_MISSING',
    );
  }

  const { token, expiresAt } = await prisma.$transaction(async (tx) => {
    const issued = await issueAccountToken(tx, user.id, 'ACTIVATION', issuedById);
    if (issuedById) {
      await recordAudit(tx, {
        action: 'auth.activation_link_issued',
        entityType: 'User',
        entityId: user.id,
        actorId: issuedById,
        actorRole: 'ADMIN',
        summary: `Issued an activation link for ${user.fullName}.`,
      });
    }
    return issued;
  });

  return {
    link: linkFor('/activate', token),
    expiresAt,
    email,
    fullName: user.fullName,
  };
}

/** Self-service: e-mails an activation link if the address has a pending account. */
export async function requestActivation(email: string): Promise<void> {
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, status: true },
  });
  // Same response whether or not the account exists (see the route).
  if (!user || user.status !== 'PENDING') return;

  const { link, fullName } = await issueActivationLink(user.id, null);
  await mailer.send({
    to: email,
    subject: 'Activate your Department Academic Platform account',
    text: [
      `Hello ${fullName},`,
      '',
      'An account has been prepared for you on the Department Academic Platform.',
      'Open the link below to choose your password and start using it:',
      '',
      link,
      '',
      `The link works once and expires in ${authConfig.activationLinkHours} hours.`,
      'If you did not ask for this, you can ignore this message.',
    ].join('\n'),
    link,
  });
}

export async function previewLink(token: string, type: AccountTokenType): Promise<LinkPreview> {
  const row = await findUsableToken(prisma, token, type);
  return { fullName: row.user.fullName, email: row.user.email ?? '' };
}

export async function completeActivation(
  token: string,
  password: string,
  client: ClientInfo,
): Promise<{ session: IssuedSession; user: AuthUser }> {
  const preview = await findUsableToken(prisma, token, 'ACTIVATION');
  await assertPasswordNotPersonal(prisma, preview.user.id, password);
  const passwordHash = await hashPassword(password);

  const session = await prisma.$transaction(async (tx) => {
    const row = await findUsableToken(tx, token, 'ACTIVATION');
    await consumeToken(tx, row.id);
    const now = new Date();
    await tx.user.update({
      where: { id: row.user.id },
      data: {
        passwordHash,
        status: 'ACTIVE',
        activatedAt: now,
        passwordChangedAt: now,
        lastLoginAt: now,
        failedLoginCount: 0,
        lockedUntil: null,
      },
    });
    await recordAudit(tx, {
      action: 'auth.account_activated',
      entityType: 'User',
      entityId: row.user.id,
      actorId: row.user.id,
      summary: `${row.user.fullName} activated their account.`,
      ipAddress: client.ipAddress,
    });
    return createSession(tx, row.user.id, client);
  });

  return { session, user: await loadAuthUser(prisma, preview.user.id) };
}

// ───────────────────────── Password reset ─────────────────────────

export async function requestPasswordReset(email: string): Promise<void> {
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, status: true, fullName: true },
  });
  if (!user || user.status !== 'ACTIVE') return;

  const { token } = await issueAccountToken(prisma, user.id, 'PASSWORD_RESET', null);
  const link = linkFor('/reset-password', token);
  await mailer.send({
    to: email,
    subject: 'Reset your Department Academic Platform password',
    text: [
      `Hello ${user.fullName},`,
      '',
      'Someone asked to reset the password for your account.',
      'Open the link below to choose a new password:',
      '',
      link,
      '',
      `The link works once and expires in ${authConfig.passwordResetLinkMinutes} minutes.`,
      'If this was not you, ignore this message; your password stays the same.',
    ].join('\n'),
    link,
  });
}

export async function resetPassword(
  token: string,
  password: string,
  client: ClientInfo,
): Promise<void> {
  const preview = await findUsableToken(prisma, token, 'PASSWORD_RESET');
  await assertPasswordNotPersonal(prisma, preview.user.id, password);
  const passwordHash = await hashPassword(password);

  await prisma.$transaction(async (tx) => {
    const row = await findUsableToken(tx, token, 'PASSWORD_RESET');
    await consumeToken(tx, row.id);
    await tx.user.update({
      where: { id: row.user.id },
      data: {
        passwordHash,
        passwordChangedAt: new Date(),
        failedLoginCount: 0,
        lockedUntil: null,
      },
    });
    // Whoever knew the old password is signed out everywhere.
    await revokeUserSessions(tx, row.user.id, 'password_reset');
    await recordAudit(tx, {
      action: 'auth.password_reset',
      entityType: 'User',
      entityId: row.user.id,
      actorId: row.user.id,
      summary: `${row.user.fullName} reset their password using an e-mailed link.`,
      ipAddress: client.ipAddress,
    });
  });
}

// ───────────────────────── Change password ─────────────────────────

export async function changePassword(
  userId: string,
  currentSessionId: string,
  currentPassword: string,
  newPassword: string,
  client: ClientInfo,
): Promise<void> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { passwordHash: true, fullName: true },
  });

  if (!user.passwordHash || !(await verifyPassword(user.passwordHash, currentPassword))) {
    throw AppError.badRequest('Your current password is not correct.', [
      { path: 'currentPassword', message: 'This is not your current password.' },
    ]);
  }
  if (currentPassword === newPassword) {
    throw AppError.badRequest('Choose a password that is different from the current one.', [
      { path: 'newPassword', message: 'Must be different from the current password.' },
    ]);
  }
  await assertPasswordNotPersonal(prisma, userId, newPassword);
  const passwordHash = await hashPassword(newPassword);

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: { passwordHash, passwordChangedAt: new Date() },
    });
    // Other devices are signed out; this one stays signed in.
    await revokeUserSessions(tx, userId, 'password_changed', currentSessionId);
    await tx.accountToken.deleteMany({ where: { userId, usedAt: null } });
    await recordAudit(tx, {
      action: 'auth.password_changed',
      entityType: 'User',
      entityId: userId,
      actorId: userId,
      summary: `${user.fullName} changed their password.`,
      ipAddress: client.ipAddress,
    });
  });
}
