import express from 'express';
import { SignJWT } from 'jose';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { apiErrorSchema, authResponseSchema } from '@damp/shared';
import { createApp } from '../../app';
import { env } from '../../config/env';
import { outbox } from '../../lib/mailer';
import { prisma } from '../../lib/prisma';
import { createRateLimiter } from '../../lib/rate-limit';
import { resetDatabase } from '../../test/db';
import { createStudent, createUser, TEST_PASSWORD } from '../../test/factories';
import { authConfig } from './auth.config';

const app = createApp();
const NEW_PASSWORD = 'tea-garden-monsoon-42';

beforeEach(async () => {
  await resetDatabase();
  outbox.clear();
});

afterAll(async () => {
  await prisma.$disconnect();
});

// ───────────────────────────── Helpers ─────────────────────────────

const errorCode = (response: request.Response) => apiErrorSchema.parse(response.body).error.code;

function cookieValue(response: request.Response, name: string): string | undefined {
  const header = response.headers['set-cookie'] as unknown as string[] | undefined;
  const line = header?.find((c) => c.startsWith(`${name}=`));
  return line?.split(';')[0]?.slice(name.length + 1);
}

function cookieLine(response: request.Response, name: string): string {
  const header = response.headers['set-cookie'] as unknown as string[] | undefined;
  return header?.find((c) => c.startsWith(`${name}=`)) ?? '';
}

async function signIn(email: string, password = TEST_PASSWORD) {
  const agent = request.agent(app);
  const response = await agent.post('/api/auth/login').send({ email, password });
  return { agent, response };
}

const tokenFromLink = (link: string | undefined) => link?.split('#token=')[1] ?? '';
const latestMail = () => outbox.list()[0];

// ───────────────────────────── Sign in ─────────────────────────────

describe('POST /api/auth/login', () => {
  it('signs in with the right password and sets two protected cookies', async () => {
    const user = await createUser({ roles: ['TEACHER', 'ADMIN'] });
    const { agent, response } = await signIn(user.email);

    expect(response.status).toBe(200);
    const body = authResponseSchema.parse(response.body);
    expect(body.user.email).toBe(user.email);
    expect(body.user.roles).toEqual(['TEACHER', 'ADMIN']);
    expect(JSON.stringify(response.body)).not.toMatch(/password|hash/i);

    const access = cookieLine(response, authConfig.cookies.access);
    const refresh = cookieLine(response, authConfig.cookies.refresh);
    expect(access).toMatch(/HttpOnly/i);
    expect(access).toMatch(/SameSite=Lax/i);
    expect(refresh).toMatch(/HttpOnly/i);
    expect(refresh).toMatch(/SameSite=Strict/i);
    expect(refresh).toMatch(/Path=\/api\/auth/i);

    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(authResponseSchema.parse(me.body).user.id).toBe(user.id);

    const stored = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(stored.lastLoginAt).not.toBeNull();
  });

  it('accepts the e-mail in any letter case', async () => {
    await createUser({ email: 'sadia.islam@test.example' });
    const { response } = await signIn('Sadia.Islam@TEST.example');
    expect(response.status).toBe(200);
  });

  it('gives the same answer for a wrong password and an unknown e-mail', async () => {
    const user = await createUser();
    const wrong = await request(app)
      .post('/api/auth/login')
      .send({ email: user.email, password: 'not-the-password' });
    const unknown = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@test.example', password: 'not-the-password' });

    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(errorCode(wrong)).toBe('INVALID_CREDENTIALS');
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
    expect(wrong.headers['set-cookie']).toBeUndefined();
  });

  it('refuses an account that has not been activated', async () => {
    const user = await createUser({ status: 'PENDING' });
    const { response } = await signIn(user.email, 'anything-at-all-9');
    expect(response.status).toBe(401);
    expect(errorCode(response)).toBe('INVALID_CREDENTIALS');
  });

  it('tells a suspended user only when the password is right', async () => {
    const user = await createUser({ status: 'SUSPENDED' });

    const right = await signIn(user.email);
    expect(right.response.status).toBe(403);
    expect(errorCode(right.response)).toBe('ACCOUNT_SUSPENDED');
    expect(right.response.headers['set-cookie']).toBeUndefined();

    const wrong = await signIn(user.email, 'not-the-password');
    expect(errorCode(wrong.response)).toBe('INVALID_CREDENTIALS');
  });

  it('rejects a request without a password', async () => {
    const response = await request(app).post('/api/auth/login').send({ email: 'a@test.example' });
    expect(response.status).toBe(400);
    expect(errorCode(response)).toBe('VALIDATION_FAILED');
  });

  it('locks the account after five wrong passwords and records it', async () => {
    const user = await createUser();
    for (let i = 0; i < authConfig.maxFailedLogins; i++) {
      const { response } = await signIn(user.email, `wrong-password-${i}`);
      expect(response.status).toBe(401);
    }

    // Even the right password is refused while locked.
    const locked = await signIn(user.email);
    expect(locked.response.status).toBe(429);
    expect(errorCode(locked.response)).toBe('ACCOUNT_LOCKED');
    expect(locked.response.body.error.details.retryAfterSeconds).toBeGreaterThan(0);

    const audit = await prisma.auditLog.findMany({ where: { action: 'auth.account_locked' } });
    expect(audit).toHaveLength(1);
    expect(audit[0]?.entityId).toBe(user.id);

    // Once the lock time has passed, signing in works and the counter resets.
    await prisma.user.update({
      where: { id: user.id },
      data: { lockedUntil: new Date(Date.now() - 1000) },
    });
    const after = await signIn(user.email);
    expect(after.response.status).toBe(200);
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(stored.failedLoginCount).toBe(0);
    expect(stored.lockedUntil).toBeNull();
  });

  it('resets the wrong-password counter after a successful sign-in', async () => {
    const user = await createUser();
    for (let i = 0; i < authConfig.maxFailedLogins - 1; i++) {
      await signIn(user.email, 'wrong-password');
    }
    expect((await signIn(user.email)).response.status).toBe(200);
    for (let i = 0; i < authConfig.maxFailedLogins - 1; i++) {
      await signIn(user.email, 'wrong-password');
    }
    expect((await signIn(user.email)).response.status).toBe(200);
  });
});

// ─────────────────────────── Current user ───────────────────────────

describe('GET /api/auth/me', () => {
  it('requires signing in', async () => {
    const response = await request(app).get('/api/auth/me');
    expect(response.status).toBe(401);
    expect(errorCode(response)).toBe('UNAUTHENTICATED');
  });

  it('rejects a forged token', async () => {
    const forged = await new SignJWT({ sid: '00000000-0000-7000-8000-000000000000' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('00000000-0000-7000-8000-000000000001')
      .setIssuer(authConfig.issuer)
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode('a-different-secret-that-is-long-enough-123'));

    const response = await request(app)
      .get('/api/auth/me')
      .set('Cookie', `${authConfig.cookies.access}=${forged}`);
    expect(response.status).toBe(401);
    expect(errorCode(response)).toBe('UNAUTHENTICATED');
  });

  it('asks the client to refresh when the access token has expired', async () => {
    const user = await createUser();
    const { response: login } = await signIn(user.email);
    const session = await prisma.session.findFirstOrThrow({ where: { userId: user.id } });
    expect(cookieValue(login, authConfig.cookies.access)).toBeTruthy();

    const expired = await new SignJWT({ sid: session.id })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.id)
      .setIssuer(authConfig.issuer)
      .setIssuedAt(Math.floor(Date.now() / 1000) - 3600)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(new TextEncoder().encode(env.JWT_SECRET));

    const response = await request(app)
      .get('/api/auth/me')
      .set('Cookie', `${authConfig.cookies.access}=${expired}`);
    expect(response.status).toBe(401);
    expect(errorCode(response)).toBe('ACCESS_TOKEN_EXPIRED');
  });

  it('stops working the moment the account is suspended', async () => {
    const user = await createUser();
    const { agent } = await signIn(user.email);
    expect((await agent.get('/api/auth/me')).status).toBe(200);

    await prisma.user.update({ where: { id: user.id }, data: { status: 'SUSPENDED' } });
    expect((await agent.get('/api/auth/me')).status).toBe(401);
  });

  it('describes a student who is a class representative', async () => {
    const { user, profile, batch } = await createStudent({ registrationNo: '2021331001' });
    await prisma.classRepresentative.create({
      data: { studentId: profile.id, batchId: batch.id },
    });
    const { agent } = await signIn(user.email);

    const body = authResponseSchema.parse((await agent.get('/api/auth/me')).body);
    expect(body.user.student).toMatchObject({
      registrationNo: '2021331001',
      batchName: batch.name,
      isClassRepresentative: true,
    });
    expect(body.user.teacher).toBeNull();
  });
});

// ───────────────────────────── Refresh ─────────────────────────────

describe('POST /api/auth/refresh', () => {
  it('issues a new access token and replaces the refresh token', async () => {
    const user = await createUser();
    const { agent, response: login } = await signIn(user.email);
    const firstRefresh = cookieValue(login, authConfig.cookies.refresh);

    const refreshed = await agent.post('/api/auth/refresh');
    expect(refreshed.status).toBe(200);
    const secondRefresh = cookieValue(refreshed, authConfig.cookies.refresh);
    expect(secondRefresh).toBeTruthy();
    expect(secondRefresh).not.toBe(firstRefresh);
    expect(cookieValue(refreshed, authConfig.cookies.access)).toBeTruthy();

    expect((await agent.get('/api/auth/me')).status).toBe(200);
    // Refresh tokens are stored only as hashes.
    const session = await prisma.session.findFirstOrThrow({ where: { userId: user.id } });
    expect(session.refreshTokenHash).not.toBe(secondRefresh);
    expect(session.refreshTokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('fails without a refresh cookie', async () => {
    const response = await request(app).post('/api/auth/refresh');
    expect(response.status).toBe(401);
    expect(errorCode(response)).toBe('SESSION_EXPIRED');
  });

  it('tolerates the just-replaced token for a moment (two tabs refreshing together)', async () => {
    const user = await createUser();
    const { agent, response: login } = await signIn(user.email);
    const oldRefresh = cookieValue(login, authConfig.cookies.refresh)!;
    await agent.post('/api/auth/refresh');

    const second = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', `${authConfig.cookies.refresh}=${oldRefresh}`);
    expect(second.status).toBe(200);
    expect(cookieValue(second, authConfig.cookies.access)).toBeTruthy();
    // It must not hand out another refresh token for the stale one.
    expect(cookieValue(second, authConfig.cookies.refresh)).toBeUndefined();
    expect((await agent.get('/api/auth/me')).status).toBe(200);
  });

  it('ends the whole session when a long-replaced token is used again (stolen token)', async () => {
    const user = await createUser();
    const { agent, response: login } = await signIn(user.email);
    const stolen = cookieValue(login, authConfig.cookies.refresh)!;
    await agent.post('/api/auth/refresh');
    await prisma.session.updateMany({
      where: { userId: user.id },
      data: { rotatedAt: new Date(Date.now() - (authConfig.refreshGraceSeconds + 5) * 1000) },
    });

    const reuse = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', `${authConfig.cookies.refresh}=${stolen}`);
    expect(reuse.status).toBe(401);
    expect(errorCode(reuse)).toBe('SESSION_EXPIRED');

    // The legitimate browser is signed out too, and the event is recorded.
    expect((await agent.get('/api/auth/me')).status).toBe(401);
    expect((await agent.post('/api/auth/refresh')).status).toBe(401);
    expect(await prisma.auditLog.count({ where: { action: 'auth.refresh_token_reuse' } })).toBe(1);
  });

  it('fails once the session has passed its expiry', async () => {
    const user = await createUser();
    const { agent } = await signIn(user.email);
    await prisma.session.updateMany({
      where: { userId: user.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    expect((await agent.post('/api/auth/refresh')).status).toBe(401);
    expect((await agent.get('/api/auth/me')).status).toBe(401);
  });

  it('never extends a session past its absolute limit', async () => {
    const user = await createUser();
    const { agent } = await signIn(user.email);
    const soon = new Date(Date.now() + 60_000);
    await prisma.session.updateMany({
      where: { userId: user.id },
      data: { expiresAt: soon, absoluteExpiresAt: soon },
    });

    expect((await agent.post('/api/auth/refresh')).status).toBe(200);
    const session = await prisma.session.findFirstOrThrow({ where: { userId: user.id } });
    expect(session.expiresAt.getTime()).toBe(soon.getTime());
  });
});

// ───────────────────────────── Sign out ─────────────────────────────

describe('sign out', () => {
  it('ends the session so the old cookies stop working', async () => {
    const user = await createUser();
    const { agent, response: login } = await signIn(user.email);
    const access = cookieValue(login, authConfig.cookies.access)!;
    const refresh = cookieValue(login, authConfig.cookies.refresh)!;

    const out = await agent.post('/api/auth/logout');
    expect(out.status).toBe(200);
    expect(cookieLine(out, authConfig.cookies.access)).toMatch(/Expires=Thu, 01 Jan 1970/);

    // A copy of the old cookies is useless.
    const me = await request(app)
      .get('/api/auth/me')
      .set('Cookie', `${authConfig.cookies.access}=${access}`);
    expect(me.status).toBe(401);
    const again = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', `${authConfig.cookies.refresh}=${refresh}`);
    expect(again.status).toBe(401);
  });

  it('can sign out every device at once', async () => {
    const user = await createUser();
    const phone = await signIn(user.email);
    const laptop = await signIn(user.email);

    expect((await laptop.agent.post('/api/auth/logout-all')).status).toBe(200);
    expect((await phone.agent.get('/api/auth/me')).status).toBe(401);
    expect((await laptop.agent.get('/api/auth/me')).status).toBe(401);
  });
});

// ─────────────────────────── Activation ───────────────────────────

describe('account activation', () => {
  it('lets a pending user activate from an e-mailed link and signs them in', async () => {
    const user = await createUser({ status: 'PENDING', fullName: 'Abir Ahmed' });

    const asked = await request(app)
      .post('/api/auth/activation/request')
      .send({ email: user.email });
    expect(asked.status).toBe(200);
    const mail = latestMail();
    expect(mail?.to).toBe(user.email);
    expect(mail?.link).toContain(`${env.WEB_ORIGIN}/activate#token=`);
    const token = tokenFromLink(mail?.link);

    const preview = await request(app).post('/api/auth/activation/verify').send({ token });
    expect(preview.status).toBe(200);
    expect(preview.body).toEqual({ fullName: 'Abir Ahmed', email: user.email });

    const agent = request.agent(app);
    const done = await agent
      .post('/api/auth/activation/complete')
      .send({ token, password: NEW_PASSWORD });
    expect(done.status).toBe(200);
    expect(authResponseSchema.parse(done.body).user.id).toBe(user.id);
    expect((await agent.get('/api/auth/me')).status).toBe(200);

    const stored = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(stored.status).toBe('ACTIVE');
    expect(stored.activatedAt).not.toBeNull();
    expect(stored.passwordHash).toMatch(/^\$argon2id\$/);
    expect(stored.passwordHash).not.toContain(NEW_PASSWORD);
    expect(await prisma.auditLog.count({ where: { action: 'auth.account_activated' } })).toBe(1);

    expect((await signIn(user.email, NEW_PASSWORD)).response.status).toBe(200);
  });

  it('stores only a hash of the link token', async () => {
    const user = await createUser({ status: 'PENDING' });
    await request(app).post('/api/auth/activation/request').send({ email: user.email });
    const token = tokenFromLink(latestMail()?.link);

    const row = await prisma.accountToken.findFirstOrThrow({ where: { userId: user.id } });
    expect(row.tokenHash).not.toBe(token);
    expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('works only once', async () => {
    const user = await createUser({ status: 'PENDING' });
    await request(app).post('/api/auth/activation/request').send({ email: user.email });
    const token = tokenFromLink(latestMail()?.link);

    const first = await request(app)
      .post('/api/auth/activation/complete')
      .send({ token, password: NEW_PASSWORD });
    expect(first.status).toBe(200);

    const second = await request(app)
      .post('/api/auth/activation/complete')
      .send({ token, password: 'another-password-55' });
    expect(second.status).toBe(400);
    expect(errorCode(second)).toBe('LINK_INVALID');
    expect((await signIn(user.email, 'another-password-55')).response.status).toBe(401);
  });

  it('gives the same answer for unknown and already-active addresses, and sends nothing', async () => {
    const active = await createUser();
    const pending = await createUser({ status: 'PENDING' });

    const forPending = await request(app)
      .post('/api/auth/activation/request')
      .send({ email: pending.email });
    outbox.clear();
    const forUnknown = await request(app)
      .post('/api/auth/activation/request')
      .send({ email: 'nobody@test.example' });
    const forActive = await request(app)
      .post('/api/auth/activation/request')
      .send({ email: active.email });

    expect(forUnknown.status).toBe(200);
    expect(forUnknown.body).toEqual(forPending.body);
    expect(forActive.body).toEqual(forPending.body);
    expect(outbox.list()).toHaveLength(0);
  });

  it('rejects an expired link, and an older link once a newer one is issued', async () => {
    const user = await createUser({ status: 'PENDING' });
    await request(app).post('/api/auth/activation/request').send({ email: user.email });
    const older = tokenFromLink(latestMail()?.link);
    await request(app).post('/api/auth/activation/request').send({ email: user.email });
    const newer = tokenFromLink(latestMail()?.link);
    expect(newer).not.toBe(older);

    const withOlder = await request(app).post('/api/auth/activation/verify').send({ token: older });
    expect(errorCode(withOlder)).toBe('LINK_INVALID');

    await prisma.accountToken.updateMany({
      where: { userId: user.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expired = await request(app)
      .post('/api/auth/activation/complete')
      .send({ token: newer, password: NEW_PASSWORD });
    expect(expired.status).toBe(400);
    expect(errorCode(expired)).toBe('LINK_INVALID');
  });

  it('refuses weak passwords and passwords built from the registration number', async () => {
    const { user } = await createStudent({ status: 'PENDING', registrationNo: '2021331044' });
    await request(app).post('/api/auth/activation/request').send({ email: user.email });
    const token = tokenFromLink(latestMail()?.link);

    for (const password of ['short', 'password123', 'aaaaaaaaaa', 'cse-2021331044']) {
      const response = await request(app)
        .post('/api/auth/activation/complete')
        .send({ token, password });
      expect(response.status, password).toBe(400);
      expect(errorCode(response)).toBe('VALIDATION_FAILED');
    }
    // The link is still usable after rejected attempts.
    const ok = await request(app)
      .post('/api/auth/activation/complete')
      .send({ token, password: NEW_PASSWORD });
    expect(ok.status).toBe(200);
  });

  it('does not accept a password-reset link for activation', async () => {
    const user = await createUser();
    await request(app).post('/api/auth/password/forgot').send({ email: user.email });
    const resetToken = tokenFromLink(latestMail()?.link);

    const response = await request(app)
      .post('/api/auth/activation/complete')
      .send({ token: resetToken, password: NEW_PASSWORD });
    expect(errorCode(response)).toBe('LINK_INVALID');
  });
});

describe('administrator-issued activation link', () => {
  it('is available to administrators only', async () => {
    const admin = await createUser({ roles: ['ADMIN'] });
    const student = await createUser({ roles: ['STUDENT'] });
    const pending = await createUser({ status: 'PENDING' });
    const url = `/api/admin/users/${pending.id}/activation-link`;

    expect((await request(app).post(url)).status).toBe(401);
    const asStudent = await signIn(student.email);
    expect((await asStudent.agent.post(url)).status).toBe(403);

    const asAdmin = await signIn(admin.email);
    const issued = await asAdmin.agent.post(url);
    expect(issued.status).toBe(201);
    expect(issued.body.email).toBe(pending.email);

    const done = await request(app)
      .post('/api/auth/activation/complete')
      .send({ token: tokenFromLink(issued.body.link), password: NEW_PASSWORD });
    expect(done.status).toBe(200);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'auth.activation_link_issued' },
    });
    expect(audit.actorId).toBe(admin.id);
    expect(audit.entityId).toBe(pending.id);

    // An activated account cannot be issued another link.
    expect((await asAdmin.agent.post(url)).status).toBe(409);
  });

  it('returns 404 for an unknown user and 400 for a malformed id', async () => {
    const admin = await createUser({ roles: ['ADMIN'] });
    const { agent } = await signIn(admin.email);

    const unknown = await agent.post(
      '/api/admin/users/00000000-0000-7000-8000-000000000000/activation-link',
    );
    expect(unknown.status).toBe(404);
    expect((await agent.post('/api/admin/users/not-an-id/activation-link')).status).toBe(400);
  });
});

// ───────────────────────── Password reset ─────────────────────────

describe('password reset', () => {
  it('sets a new password, signs out every device and clears a lock', async () => {
    const user = await createUser();
    const existing = await signIn(user.email);
    await prisma.user.update({
      where: { id: user.id },
      data: { lockedUntil: new Date(Date.now() + 600_000) },
    });

    const asked = await request(app).post('/api/auth/password/forgot').send({ email: user.email });
    expect(asked.status).toBe(200);
    const mail = latestMail();
    expect(mail?.link).toContain(`${env.WEB_ORIGIN}/reset-password#token=`);
    const token = tokenFromLink(mail?.link);

    const preview = await request(app).post('/api/auth/password/reset/verify').send({ token });
    expect(preview.body.email).toBe(user.email);

    const reset = await request(app)
      .post('/api/auth/password/reset')
      .send({ token, password: NEW_PASSWORD });
    expect(reset.status).toBe(200);

    expect((await existing.agent.get('/api/auth/me')).status).toBe(401);
    expect((await signIn(user.email, TEST_PASSWORD)).response.status).toBe(401);
    expect((await signIn(user.email, NEW_PASSWORD)).response.status).toBe(200);
    expect(await prisma.auditLog.count({ where: { action: 'auth.password_reset' } })).toBe(1);

    const reuse = await request(app)
      .post('/api/auth/password/reset')
      .send({ token, password: 'yet-another-pass-77' });
    expect(errorCode(reuse)).toBe('LINK_INVALID');
  });

  it('sends nothing for unknown or not-yet-activated addresses, with the same answer', async () => {
    const pending = await createUser({ status: 'PENDING' });
    const active = await createUser();

    const real = await request(app).post('/api/auth/password/forgot').send({ email: active.email });
    outbox.clear();
    const unknown = await request(app)
      .post('/api/auth/password/forgot')
      .send({ email: 'nobody@test.example' });
    const notActivated = await request(app)
      .post('/api/auth/password/forgot')
      .send({ email: pending.email });

    expect(unknown.body).toEqual(real.body);
    expect(notActivated.body).toEqual(real.body);
    expect(outbox.list()).toHaveLength(0);
  });
});

// ───────────────────────── Change password ─────────────────────────

describe('POST /api/auth/password/change', () => {
  it('requires signing in', async () => {
    const response = await request(app)
      .post('/api/auth/password/change')
      .send({ currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD });
    expect(response.status).toBe(401);
  });

  it('changes the password, keeps this device signed in and signs out the others', async () => {
    const user = await createUser();
    const other = await signIn(user.email);
    const current = await signIn(user.email);

    const changed = await current.agent
      .post('/api/auth/password/change')
      .send({ currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD });
    expect(changed.status).toBe(200);

    expect((await current.agent.get('/api/auth/me')).status).toBe(200);
    expect((await other.agent.get('/api/auth/me')).status).toBe(401);
    expect((await signIn(user.email, TEST_PASSWORD)).response.status).toBe(401);
    expect((await signIn(user.email, NEW_PASSWORD)).response.status).toBe(200);
    expect(await prisma.auditLog.count({ where: { action: 'auth.password_changed' } })).toBe(1);
  });

  it('refuses a wrong current password or an unchanged password', async () => {
    const user = await createUser();
    const { agent } = await signIn(user.email);

    const wrong = await agent
      .post('/api/auth/password/change')
      .send({ currentPassword: 'not-my-password', newPassword: NEW_PASSWORD });
    expect(wrong.status).toBe(400);

    const same = await agent
      .post('/api/auth/password/change')
      .send({ currentPassword: TEST_PASSWORD, newPassword: TEST_PASSWORD });
    expect(same.status).toBe(400);

    expect((await signIn(user.email, TEST_PASSWORD)).response.status).toBe(200);
  });
});

// ──────────────────── Cross-site and rate limits ────────────────────

describe('request origin check', () => {
  it('refuses a state-changing request sent from another website', async () => {
    const user = await createUser();
    const response = await request(app)
      .post('/api/auth/login')
      .set('Origin', 'https://evil.example')
      .send({ email: user.email, password: TEST_PASSWORD });
    expect(response.status).toBe(403);
    expect(errorCode(response)).toBe('BAD_ORIGIN');
    expect(response.headers['set-cookie']).toBeUndefined();
  });

  it('accepts requests from the web app itself', async () => {
    const user = await createUser();
    const response = await request(app)
      .post('/api/auth/login')
      .set('Origin', env.WEB_ORIGIN)
      .send({ email: user.email, password: TEST_PASSWORD });
    expect(response.status).toBe(200);
  });
});

describe('rate limiter', () => {
  it('answers 429 in the standard error shape once the limit is passed', async () => {
    const mini = express();
    mini.use(
      createRateLimiter({
        limit: 2,
        windowMinutes: 1,
        message: 'Slow down.',
        enforceInTests: true,
      }),
    );
    mini.get('/', (_req, res) => res.json({ ok: true }));

    expect((await request(mini).get('/')).status).toBe(200);
    expect((await request(mini).get('/')).status).toBe(200);
    const blocked = await request(mini).get('/');
    expect(blocked.status).toBe(429);
    expect(apiErrorSchema.parse(blocked.body).error).toMatchObject({
      code: 'RATE_LIMITED',
      message: 'Slow down.',
    });
  });
});
