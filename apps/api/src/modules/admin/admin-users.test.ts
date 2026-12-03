import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { adminUserDetailSchema, adminUserListSchema, adminLookupsSchema } from '@damp/shared';
import { createApp } from '../../app';
import { prisma } from '../../lib/prisma';
import { resetDatabase } from '../../test/db';
import { TEST_PASSWORD } from '../../test/factories';
import { createScenario, type Scenario } from '../../test/scenario';

const app = createApp();
let scenario: Scenario;

beforeEach(async () => {
  await resetDatabase();
  scenario = await createScenario();
}, 60_000);

afterAll(async () => {
  await prisma.$disconnect();
});

async function agentFor(who: keyof Scenario['people']) {
  const agent = request.agent(app);
  const login = await agent
    .post('/api/auth/login')
    .send({ email: scenario.people[who].email, password: TEST_PASSWORD });
  expect(login.status).toBe(200);
  return agent;
}

const errorCode = (response: request.Response) => response.body?.error?.code as string;

describe('access', () => {
  it('is closed to everyone except administrators', async () => {
    const target = scenario.people.student.userId;
    expect((await request(app).get('/api/admin/users')).status).toBe(401);

    for (const who of ['student', 'cr', 'teacherA'] as const) {
      const agent = await agentFor(who);
      expect((await agent.get('/api/admin/users')).status, who).toBe(403);
      expect((await agent.get(`/api/admin/users/${target}`)).status).toBe(403);
      expect((await agent.post('/api/admin/users').send({})).status).toBe(403);
      expect((await agent.patch(`/api/admin/users/${target}`).send({})).status).toBe(403);
      expect((await agent.post(`/api/admin/users/${target}/suspend`)).status).toBe(403);
      expect(
        (await agent.put(`/api/admin/users/${target}/admin-role`).send({ isAdmin: true })).status,
      ).toBe(403);
      expect((await agent.post('/api/admin/imports')).status).toBe(403);
    }
  });
});

describe('GET /api/admin/users', () => {
  it('lists everyone with paging', async () => {
    const agent = await agentFor('admin');
    const response = await agent.get('/api/admin/users?pageSize=3');
    expect(response.status).toBe(200);
    const list = adminUserListSchema.parse(response.body);
    expect(list.total).toBe(7);
    expect(list.items).toHaveLength(3);

    const last = adminUserListSchema.parse(
      (await agent.get('/api/admin/users?pageSize=3&page=3')).body,
    );
    expect(last.items).toHaveLength(1);
    expect(JSON.stringify(response.body)).not.toMatch(/passwordHash|password_hash|argon2/);
  });

  it('filters by role, batch, status and Class Representative', async () => {
    const agent = await agentFor('admin');
    const get = async (query: string) =>
      adminUserListSchema.parse((await agent.get(`/api/admin/users?${query}`)).body);

    expect((await get('role=TEACHER')).total).toBe(2);
    expect((await get('role=ADMIN')).total).toBe(1);
    expect((await get('role=STUDENT')).total).toBe(4);
    expect((await get(`batchId=${scenario.batchOne.id}`)).total).toBe(3);
    expect((await get('status=PENDING')).total).toBe(0);

    const crs = await get('role=CR');
    expect(crs.total).toBe(1);
    expect(crs.items[0]?.id).toBe(scenario.people.cr.userId);
    expect(crs.items[0]?.student?.isClassRepresentative).toBe(true);
  });

  it('searches by name, e-mail and registration number', async () => {
    const agent = await agentFor('admin');
    const student = await prisma.user.findUniqueOrThrow({
      where: { id: scenario.people.student.userId },
      include: { studentProfile: true },
    });
    const get = async (search: string) =>
      adminUserListSchema.parse(
        (await agent.get(`/api/admin/users?search=${encodeURIComponent(search)}`)).body,
      );

    expect((await get(student.email!)).items.map((u) => u.id)).toEqual([student.id]);
    expect((await get(student.studentProfile!.registrationNo)).items.map((u) => u.id)).toEqual([
      student.id,
    ]);
    expect((await get(student.fullName.toUpperCase())).items.map((u) => u.id)).toContain(
      student.id,
    );
    // Characters that are special in SQL patterns are treated as plain text.
    expect((await get("%' OR 1=1 --")).total).toBe(0);
  });

  it('lists people who have no e-mail', async () => {
    const agent = await agentFor('admin');
    const created = await agent.post('/api/admin/users').send({
      kind: 'STUDENT',
      fullName: 'No Mail Student',
      email: '',
      phone: '',
      registrationNo: '2021331990',
      classRoll: '',
      batchId: scenario.batchOne.id,
    });
    expect(created.status).toBe(201);

    const list = adminUserListSchema.parse((await agent.get('/api/admin/users?hasEmail=no')).body);
    expect(list.items.map((u) => u.fullName)).toEqual(['No Mail Student']);
  });

  it('rejects invalid query values', async () => {
    const agent = await agentFor('admin');
    expect((await agent.get('/api/admin/users?pageSize=1000')).status).toBe(400);
    expect((await agent.get('/api/admin/users?role=SUPERUSER')).status).toBe(400);
    expect((await agent.get('/api/admin/users?batchId=abc')).status).toBe(400);
  });

  it('provides batches and departments for the forms', async () => {
    const agent = await agentFor('admin');
    const lookups = adminLookupsSchema.parse((await agent.get('/api/admin/users/lookups')).body);
    expect(lookups.batches).toHaveLength(2);
    expect(lookups.batches.find((b) => b.id === scenario.batchOne.id)?.studentCount).toBe(3);
    expect(lookups.departments.map((d) => d.code)).toContain('CSE');
  });
});

describe('POST /api/admin/users', () => {
  it('adds a student who then activates through a link', async () => {
    const agent = await agentFor('admin');
    const response = await agent.post('/api/admin/users').send({
      kind: 'STUDENT',
      fullName: '  Nabila   Rahman ',
      email: 'Nabila@Test.example',
      phone: '01712345678',
      registrationNo: '2021331901',
      classRoll: 41,
      batchId: scenario.batchOne.id,
    });
    expect(response.status).toBe(201);
    const user = adminUserDetailSchema.parse(response.body);
    expect(user).toMatchObject({
      fullName: 'Nabila Rahman',
      email: 'nabila@test.example',
      status: 'PENDING',
      roles: ['STUDENT'],
    });
    expect(user.student).toMatchObject({ registrationNo: '2021331901', classRoll: 41 });

    const link = await agent.post(`/api/admin/users/${user.id}/activation-link`);
    expect(link.status).toBe(201);
    const detail = adminUserDetailSchema.parse(
      (await agent.get(`/api/admin/users/${user.id}`)).body,
    );
    expect(detail.activationLinkExpiresAt).not.toBeNull();

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'user.created', entityId: user.id },
    });
    expect(audit.actorId).toBe(scenario.people.admin.userId);
    expect(audit.batchId).toBe(scenario.batchOne.id);
  });

  it('adds a teacher, optionally as an administrator, and a staff administrator', async () => {
    const agent = await agentFor('admin');
    const teacher = await agent.post('/api/admin/users').send({
      kind: 'TEACHER',
      fullName: 'Dr. New Teacher',
      email: 'new.teacher@test.example',
      phone: null,
      designation: 'Assistant Professor',
      initials: 'nt',
      departmentId: scenario.department.id,
      isAdmin: true,
    });
    expect(teacher.status).toBe(201);
    const parsed = adminUserDetailSchema.parse(teacher.body);
    expect(parsed.roles).toEqual(['TEACHER', 'ADMIN']);
    expect(parsed.teacher).toMatchObject({ initials: 'NT', designation: 'Assistant Professor' });

    const staff = await agent.post('/api/admin/users').send({
      kind: 'STAFF',
      fullName: 'Office Technician',
      email: 'tech@test.example',
      phone: '',
    });
    expect(staff.status).toBe(201);
    expect(adminUserDetailSchema.parse(staff.body).roles).toEqual(['ADMIN']);
  });

  it('refuses duplicates with a message naming the field', async () => {
    const agent = await agentFor('admin');
    const existing = await prisma.user.findUniqueOrThrow({
      where: { id: scenario.people.student.userId },
      include: { studentProfile: true },
    });
    const base = {
      kind: 'STUDENT',
      fullName: 'Someone Else',
      email: 'unique@test.example',
      phone: null,
      registrationNo: '2021331902',
      classRoll: null,
      batchId: scenario.batchOne.id,
    };

    const sameEmail = await agent
      .post('/api/admin/users')
      .send({ ...base, email: existing.email!.toUpperCase() });
    expect(sameEmail.status).toBe(409);
    expect(errorCode(sameEmail)).toBe('EMAIL_TAKEN');

    const sameRegistration = await agent
      .post('/api/admin/users')
      .send({ ...base, registrationNo: existing.studentProfile!.registrationNo });
    expect(sameRegistration.status).toBe(409);
    expect(errorCode(sameRegistration)).toBe('REGISTRATION_TAKEN');

    expect(await prisma.user.count()).toBe(7);
  });

  it('validates the input', async () => {
    const agent = await agentFor('admin');
    const cases = [
      {
        kind: 'STUDENT',
        fullName: 'X',
        registrationNo: '2021331903',
        batchId: scenario.batchOne.id,
      },
      {
        kind: 'STUDENT',
        fullName: 'Valid Name',
        registrationNo: 'ABC',
        batchId: scenario.batchOne.id,
      },
      { kind: 'STUDENT', fullName: 'Valid Name', registrationNo: '2021331903', batchId: 'nope' },
      {
        kind: 'TEACHER',
        fullName: 'Valid Name',
        designation: '',
        departmentId: scenario.department.id,
      },
      { kind: 'STAFF', fullName: 'Valid Name', email: '' },
      { kind: 'ROBOT', fullName: 'Valid Name' },
    ];
    for (const body of cases) {
      const response = await agent.post('/api/admin/users').send(body);
      expect(response.status, JSON.stringify(body)).toBe(400);
    }
    const missingBatch = await agent.post('/api/admin/users').send({
      kind: 'STUDENT',
      fullName: 'Valid Name',
      email: null,
      phone: null,
      registrationNo: '2021331903',
      classRoll: null,
      batchId: '00000000-0000-7000-8000-000000000000',
    });
    expect(missingBatch.status).toBe(400);
  });
});

describe('PATCH /api/admin/users/:userId', () => {
  it('changes official details and records before and after', async () => {
    const agent = await agentFor('admin');
    const id = scenario.people.student.userId;
    const response = await agent
      .patch(`/api/admin/users/${id}`)
      .send({ fullName: 'Corrected Name', classRoll: 12, phone: '01811111111' });
    expect(response.status).toBe(200);
    const user = adminUserDetailSchema.parse(response.body);
    expect(user.fullName).toBe('Corrected Name');
    expect(user.student?.classRoll).toBe(12);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'user.updated', entityId: id },
    });
    expect(audit.after).toMatchObject({ fullName: 'Corrected Name', classRoll: 12 });
    expect(Object.keys(audit.before as object).sort()).toEqual(['classRoll', 'fullName', 'phone']);
  });

  it('writes nothing when the values are the same', async () => {
    const agent = await agentFor('admin');
    const id = scenario.people.student.userId;
    const current = await prisma.user.findUniqueOrThrow({ where: { id } });
    await agent.patch(`/api/admin/users/${id}`).send({ fullName: current.fullName });
    expect(await prisma.auditLog.count({ where: { action: 'user.updated' } })).toBe(0);
  });

  it('will not remove the e-mail of an active account or reuse a taken one', async () => {
    const agent = await agentFor('admin');
    const id = scenario.people.student.userId;

    const removed = await agent.patch(`/api/admin/users/${id}`).send({ email: '' });
    expect(removed.status).toBe(400);

    const taken = await agent
      .patch(`/api/admin/users/${id}`)
      .send({ email: scenario.people.cr.email });
    expect(taken.status).toBe(409);
    expect(errorCode(taken)).toBe('EMAIL_TAKEN');
  });

  it('ends Class Representative duty when the student moves to another batch', async () => {
    const agent = await agentFor('admin');
    const id = scenario.people.cr.userId;
    const response = await agent
      .patch(`/api/admin/users/${id}`)
      .send({ batchId: scenario.batchTwo.id });
    expect(response.status).toBe(200);
    const user = adminUserDetailSchema.parse(response.body);
    expect(user.student?.batchId).toBe(scenario.batchTwo.id);
    expect(user.student?.isClassRepresentative).toBe(false);
  });

  it('refuses student fields for a teacher', async () => {
    const agent = await agentFor('admin');
    const response = await agent
      .patch(`/api/admin/users/${scenario.people.teacherA.userId}`)
      .send({ registrationNo: '2021331999' });
    expect(response.status).toBe(400);
  });
});

describe('deactivating and reactivating', () => {
  it('signs the person out immediately and blocks sign-in until reactivated', async () => {
    const admin = await agentFor('admin');
    const student = await agentFor('student');
    const id = scenario.people.student.userId;
    expect((await student.get('/api/auth/me')).status).toBe(200);

    const suspended = await admin
      .post(`/api/admin/users/${id}/suspend`)
      .send({ reason: 'Left the university' });
    expect(suspended.status).toBe(200);
    expect(adminUserDetailSchema.parse(suspended.body).status).toBe('SUSPENDED');

    expect((await student.get('/api/auth/me')).status).toBe(401);
    expect((await student.post('/api/auth/refresh')).status).toBe(401);
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: scenario.people.student.email, password: TEST_PASSWORD });
    expect(login.status).toBe(403);

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'user.suspended' } });
    expect(audit.reason).toBe('Left the university');

    expect((await admin.post(`/api/admin/users/${id}/reactivate`)).status).toBe(200);
    const again = await request(app)
      .post('/api/auth/login')
      .send({ email: scenario.people.student.email, password: TEST_PASSWORD });
    expect(again.status).toBe(200);
  });

  it('protects the administrator from locking themself or the department out', async () => {
    const admin = await agentFor('admin');
    const self = await admin.post(`/api/admin/users/${scenario.people.admin.userId}/suspend`);
    expect(self.status).toBe(409);
    expect(errorCode(self)).toBe('SELF_ACTION');

    // A second administrator may not deactivate the only other active one... unless another remains.
    await admin
      .put(`/api/admin/users/${scenario.people.teacherA.userId}/admin-role`)
      .send({ isAdmin: true });
    const second = await agentFor('teacherA');
    const first = await second.post(`/api/admin/users/${scenario.people.admin.userId}/suspend`);
    expect(first.status).toBe(200);

    // teacherA is now the last active administrator and cannot give the role up.
    const giveUp = await second
      .put(`/api/admin/users/${scenario.people.teacherA.userId}/admin-role`)
      .send({ isAdmin: false });
    expect(giveUp.status).toBe(409);
    expect(errorCode(giveUp)).toBe('SELF_ACTION');
  });
});

describe('administrator role', () => {
  it('can be given to a teacher and taken away, taking effect at once', async () => {
    const admin = await agentFor('admin');
    const teacher = await agentFor('teacherA');
    const id = scenario.people.teacherA.userId;
    expect((await teacher.get('/api/admin/users')).status).toBe(403);

    const granted = await admin.put(`/api/admin/users/${id}/admin-role`).send({ isAdmin: true });
    expect(adminUserDetailSchema.parse(granted.body).roles).toEqual(['TEACHER', 'ADMIN']);
    expect((await teacher.get('/api/admin/users')).status).toBe(200);

    await admin.put(`/api/admin/users/${id}/admin-role`).send({ isAdmin: false });
    expect((await teacher.get('/api/admin/users')).status).toBe(403);

    const actions = (
      await prisma.auditLog.findMany({ where: { entityId: id }, orderBy: { id: 'asc' } })
    ).map((entry) => entry.action);
    expect(actions).toEqual(['role.admin_granted', 'role.admin_revoked']);
  });

  it('cannot be given to a student', async () => {
    const admin = await agentFor('admin');
    const response = await admin
      .put(`/api/admin/users/${scenario.people.student.userId}/admin-role`)
      .send({ isAdmin: true });
    expect(response.status).toBe(409);
  });

  it('cannot be removed when it would leave no active administrator', async () => {
    const admin = await agentFor('admin');
    await admin
      .put(`/api/admin/users/${scenario.people.teacherA.userId}/admin-role`)
      .send({ isAdmin: true });
    await prisma.user.update({
      where: { id: scenario.people.admin.userId },
      data: { status: 'SUSPENDED' },
    });
    const teacherB = scenario.people.teacherB.userId;
    await prisma.userRole.create({ data: { userId: teacherB, role: 'ADMIN' } });
    const second = await agentFor('teacherB');

    // teacherA and teacherB are active administrators: one can be removed, the last cannot.
    const first = await second
      .put(`/api/admin/users/${scenario.people.teacherA.userId}/admin-role`)
      .send({ isAdmin: false });
    expect(first.status).toBe(200);
    const last = await second
      .put(`/api/admin/users/${teacherB}/admin-role`)
      .send({ isAdmin: false });
    expect(last.status).toBe(409);
  });
});

describe('Class Representative', () => {
  it('is assigned and removed by an administrator, with history kept', async () => {
    const admin = await agentFor('admin');
    const id = scenario.people.student.userId;
    const url = `/api/admin/users/${id}/class-representative`;

    const assigned = await admin.put(url).send({ isClassRepresentative: true });
    expect(adminUserDetailSchema.parse(assigned.body).student?.isClassRepresentative).toBe(true);
    // Repeating the request changes nothing.
    await admin.put(url).send({ isClassRepresentative: true });

    const removed = await admin.put(url).send({ isClassRepresentative: false });
    expect(adminUserDetailSchema.parse(removed.body).student?.isClassRepresentative).toBe(false);

    const terms = await prisma.classRepresentative.findMany({
      where: { studentId: scenario.people.student.studentProfileId! },
    });
    expect(terms).toHaveLength(1);
    expect(terms[0]?.revokedAt).not.toBeNull();
    expect(terms[0]?.assignedById).toBe(scenario.people.admin.userId);
    expect(
      await prisma.auditLog.count({ where: { action: { in: ['cr.assigned', 'cr.revoked'] } } }),
    ).toBe(2);
  });

  it('cannot be given to a teacher', async () => {
    const admin = await agentFor('admin');
    const response = await admin
      .put(`/api/admin/users/${scenario.people.teacherA.userId}/class-representative`)
      .send({ isClassRepresentative: true });
    expect(response.status).toBe(409);
  });
});

describe('people without an e-mail', () => {
  it('exist on record but cannot be issued an activation link', async () => {
    const admin = await agentFor('admin');
    const created = await admin.post('/api/admin/users').send({
      kind: 'STUDENT',
      fullName: 'No Mail Student',
      email: null,
      phone: null,
      registrationNo: '2021331991',
      classRoll: null,
      batchId: scenario.batchOne.id,
    });
    const user = adminUserDetailSchema.parse(created.body);
    expect(user.email).toBeNull();

    const link = await admin.post(`/api/admin/users/${user.id}/activation-link`);
    expect(link.status).toBe(409);
    expect(errorCode(link)).toBe('EMAIL_MISSING');

    await admin.patch(`/api/admin/users/${user.id}`).send({ email: 'now@test.example' });
    expect((await admin.post(`/api/admin/users/${user.id}/activation-link`)).status).toBe(201);
  });
});
