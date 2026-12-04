import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  batchDetailSchema,
  courseListSchema,
  courseSchema,
  normalizeCourseCode,
  normalizeSession,
  offeringDetailSchema,
  semesterDetailSchema,
} from '@damp/shared';
import { createApp } from '../../app';
import { can } from '../../lib/permissions/authorize';
import { prisma } from '../../lib/prisma';
import { resetDatabase } from '../../test/db';
import { TEST_PASSWORD, uniqueSession } from '../../test/factories';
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

const code = (response: request.Response) => response.body?.error?.code as string;

// ───────────────────────────── Pure helpers ─────────────────────────────

describe('course codes and sessions', () => {
  it("puts the department's real course codes into one form", () => {
    expect(normalizeCourseCode('CSE 0613 1133')).toBe('CSE 0613 1133');
    expect(normalizeCourseCode('CSE 06131133')).toBe('CSE 0613 1133');
    expect(normalizeCourseCode('cse06131133')).toBe('CSE 0613 1133');
    expect(normalizeCourseCode('EEE 07131109D')).toBe('EEE 0713 1109D');
    expect(normalizeCourseCode('CSE 0011 2116i')).toBe('CSE 0011 2116I');
    expect(normalizeCourseCode('CSE 202b')).toBe('CSE 202B');
    expect(normalizeCourseCode('CSE  450')).toBe('CSE 450');
    expect(normalizeCourseCode('cse310')).toBe('CSE 310');
    expect(normalizeCourseCode('CSE 31')).toBeNull();
    expect(normalizeCourseCode('Project Work')).toBeNull();
    expect(normalizeCourseCode('CSE 123456')).toBeNull();
  });

  it('reads sessions written in several ways', () => {
    expect(normalizeSession('2021-22')).toBe('2021-22');
    expect(normalizeSession('2021-2022')).toBe('2021-22');
    expect(normalizeSession(' 2099 - 00 ')).toBe('2099-00');
    expect(normalizeSession('2021-23')).toBeNull();
    expect(normalizeSession('21-22')).toBeNull();
  });
});

// ───────────────────────────── Access ─────────────────────────────

describe('access', () => {
  it('is for administrators only', async () => {
    const urls = [
      ['get', '/api/admin/batches'],
      ['get', '/api/admin/courses'],
      ['get', '/api/admin/departments'],
      ['get', '/api/admin/academics/lookups'],
      ['get', `/api/admin/batches/${scenario.batchOne.id}`],
      ['get', `/api/admin/offerings/${scenario.offeringX.id}`],
      ['post', `/api/admin/offerings/${scenario.offeringX.id}/enrol-batch`],
      ['post', '/api/admin/course-imports'],
    ] as const;
    for (const [method, url] of urls) {
      expect((await request(app)[method](url)).status, url).toBe(401);
    }
    for (const who of ['student', 'cr', 'teacherA'] as const) {
      const agent = await agentFor(who);
      for (const [method, url] of urls) {
        expect((await agent[method](url)).status, `${who} ${url}`).toBe(403);
      }
    }
  });
});

// ───────────────────────────── Departments and batches ─────────────────────────────

describe('departments', () => {
  it('can be added and renamed, but not duplicated', async () => {
    const admin = await agentFor('admin');
    const added = await admin.post('/api/admin/departments').send({ code: 'eee', name: 'EEE' });
    expect(added.status).toBe(201);
    const eee = added.body.items.find((d: { code: string }) => d.code === 'EEE');
    expect(eee).toBeTruthy();

    const renamed = await admin
      .patch(`/api/admin/departments/${eee.id}`)
      .send({ name: 'Electrical and Electronic Engineering' });
    expect(renamed.status).toBe(200);

    const again = await admin.post('/api/admin/departments').send({ code: 'EEE', name: 'Again' });
    expect(again.status).toBe(409);
    expect(
      (await admin.post('/api/admin/departments').send({ code: 'E1', name: 'X y' })).status,
    ).toBe(400);
  });
});

describe('batches', () => {
  it('are created and listed with their current semester', async () => {
    const admin = await agentFor('admin');
    const created = await admin.post('/api/admin/batches').send({
      departmentId: scenario.department.id,
      name: 'CSE 2030',
      admissionSession: '2030-2031',
    });
    expect(created.status).toBe(201);
    const batch = batchDetailSchema.parse(created.body);
    expect(batch).toMatchObject({
      admissionSession: '2030-31',
      studentCount: 0,
      currentSemester: null,
    });

    const list = await admin.get(`/api/admin/batches?departmentId=${scenario.department.id}`);
    const one = list.body.items.find((b: { id: string }) => b.id === scenario.batchOne.id);
    expect(one.currentSemester).toMatchObject({ code: '3-2', status: 'ACTIVE' });
    expect(one.studentCount).toBe(3);
  });

  it('cannot share a name or an admission session within a department', async () => {
    const admin = await agentFor('admin');
    const sameSession = await admin.post('/api/admin/batches').send({
      departmentId: scenario.department.id,
      name: 'Another Name',
      admissionSession: scenario.batchOne.admissionSession,
    });
    expect(sameSession.status).toBe(409);
    expect(sameSession.body.error.details[0].path).toBe('admissionSession');

    const sameName = await admin.post('/api/admin/batches').send({
      departmentId: scenario.department.id,
      name: scenario.batchOne.name.toUpperCase(),
      admissionSession: uniqueSession(),
    });
    expect(sameName.status).toBe(409);

    const badSession = await admin.post('/api/admin/batches').send({
      departmentId: scenario.department.id,
      name: 'X 1',
      admissionSession: '2021-24',
    });
    expect(badSession.status).toBe(400);
  });

  it('can be renamed and marked graduated, with history', async () => {
    const admin = await agentFor('admin');
    const response = await admin
      .patch(`/api/admin/batches/${scenario.batchOne.id}`)
      .send({ name: 'Renamed Batch', status: 'GRADUATED' });
    expect(batchDetailSchema.parse(response.body)).toMatchObject({
      name: 'Renamed Batch',
      status: 'GRADUATED',
    });
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'batch.updated' } });
    expect(audit.after).toEqual({ name: 'Renamed Batch', status: 'GRADUATED' });
  });
});

// ───────────────────────────── Semesters ─────────────────────────────

describe('semesters', () => {
  it('may be created without dates, but only run with dates', async () => {
    const admin = await agentFor('admin');
    const url = `/api/admin/batches/${scenario.batchOne.id}/semesters`;

    const running = await admin
      .post(url)
      .send({ yearLevel: 4, term: 1, academicSession: '2021-22', status: 'ACTIVE' });
    expect(running.status).toBe(400);

    const upcoming = await admin
      .post(url)
      .send({ yearLevel: 4, term: 1, academicSession: '2021-22' });
    expect(upcoming.status).toBe(201);
    const semester = semesterDetailSchema.parse(upcoming.body);
    expect(semester).toMatchObject({ code: '4-1', status: 'UPCOMING', startDate: null });

    const duplicate = await admin
      .post(url)
      .send({ yearLevel: 4, term: 1, academicSession: '2021-22' });
    expect(duplicate.status).toBe(409);
    expect(code(duplicate)).toBe('SEMESTER_EXISTS');
  });

  it('allows only one running semester per batch', async () => {
    const admin = await agentFor('admin');
    const created = semesterDetailSchema.parse(
      (
        await admin.post(`/api/admin/batches/${scenario.batchOne.id}/semesters`).send({
          yearLevel: 4,
          term: 1,
          academicSession: '2021-22',
          startDate: '2027-01-03',
          endDate: '2027-06-17',
        })
      ).body,
    );

    const blocked = await admin
      .patch(`/api/admin/semesters/${created.id}`)
      .send({ status: 'ACTIVE' });
    expect(blocked.status).toBe(409);
    expect(code(blocked)).toBe('SEMESTER_ACTIVE_EXISTS');

    const current = await prisma.semester.findFirstOrThrow({
      where: { batchId: scenario.batchOne.id, status: 'ACTIVE' },
    });
    const completed = await admin
      .patch(`/api/admin/semesters/${current.id}`)
      .send({ status: 'COMPLETED' });
    expect(completed.status).toBe(200);
    expect(
      (await prisma.semester.findUniqueOrThrow({ where: { id: current.id } })).completedAt,
    ).not.toBeNull();

    expect(
      (await admin.patch(`/api/admin/semesters/${created.id}`).send({ status: 'ACTIVE' })).status,
    ).toBe(200);
  });

  it('checks dates', async () => {
    const admin = await agentFor('admin');
    const current = await prisma.semester.findFirstOrThrow({
      where: { batchId: scenario.batchOne.id },
    });
    const url = `/api/admin/semesters/${current.id}`;
    expect((await admin.patch(url).send({ endDate: '2026-01-01' })).status).toBe(400);
    expect((await admin.patch(url).send({ startDate: null, endDate: null })).status).toBe(400);
    expect((await admin.patch(url).send({ startDate: '2026-02-30' })).status).toBe(400);
  });

  it('cannot be changed once archived', async () => {
    const admin = await agentFor('admin');
    const current = await prisma.semester.findFirstOrThrow({
      where: { batchId: scenario.batchOne.id },
    });
    await prisma.semester.update({ where: { id: current.id }, data: { status: 'ARCHIVED' } });

    const edit = await admin
      .patch(`/api/admin/semesters/${current.id}`)
      .send({ academicSession: '2030-31' });
    expect(code(edit)).toBe('ARCHIVED');
    const enrol = await admin.post(`/api/admin/offerings/${scenario.offeringX.id}/enrol-batch`);
    expect(code(enrol)).toBe('ARCHIVED');
  });
});

// ───────────────────────────── Courses ─────────────────────────────

describe('course catalogue', () => {
  it('stores real codes in one form and finds them however they are typed', async () => {
    const admin = await agentFor('admin');
    const created = await admin.post('/api/admin/courses').send({
      code: 'cse06131133',
      title: 'Structured   Programming Language',
      credits: 3,
      type: 'THEORY',
      theoryHours: 3,
      labHours: 0,
      yearLevel: 1,
      term: 1,
      description: '',
    });
    expect(created.status).toBe(201);
    expect(courseSchema.parse(created.body)).toMatchObject({
      code: 'CSE 0613 1133',
      title: 'Structured Programming Language',
      theoryHours: 3,
      labHours: 0,
      department: { code: 'CSE' },
    });

    for (const search of ['CSE 06131133', '06131133', '1133', 'structured']) {
      const list = courseListSchema.parse(
        (await admin.get(`/api/admin/courses?search=${encodeURIComponent(search)}`)).body,
      );
      expect(
        list.items.map((c) => c.code),
        search,
      ).toContain('CSE 0613 1133');
    }

    const duplicate = await admin.post('/api/admin/courses').send({
      code: 'CSE 0613 1133',
      title: 'Copy',
      credits: 3,
      type: 'THEORY',
    });
    expect(duplicate.status).toBe(409);
  });

  it('needs the owning department to exist', async () => {
    const admin = await agentFor('admin');
    const response = await admin
      .post('/api/admin/courses')
      .send({ code: 'ZZZ 101', title: 'Unknown', credits: 3, type: 'THEORY' });
    expect(response.status).toBe(400);
    expect(response.body.error.message).toMatch(/no department ZZZ/);
  });

  it('records changes, and past semesters keep their own credits', async () => {
    const admin = await agentFor('admin');
    const response = await admin
      .patch(`/api/admin/courses/${scenario.courseX.id}`)
      .send({ credits: 4, title: 'Renamed Course' });
    expect(courseSchema.parse(response.body).credits).toBe(4);
    const offering = await prisma.courseOffering.findUniqueOrThrow({
      where: { id: scenario.offeringX.id },
    });
    expect(Number(offering.credits)).toBe(3);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'course.updated' } });
    expect(audit.before).toEqual({ title: scenario.courseX.title, credits: 3 });
  });
});

// ───────────────────────────── Offerings and enrolment ─────────────────────────────

describe('course offerings', () => {
  async function newCourse(admin: ReturnType<typeof request.agent>, c = 'CSE 499') {
    const created = await admin
      .post('/api/admin/courses')
      .send({ code: c, title: 'Elective', credits: 3, type: 'THEORY' });
    return courseSchema.parse(created.body);
  }

  it('are added with teachers, the first one primary', async () => {
    const admin = await agentFor('admin');
    const course = await newCourse(admin);
    const response = await admin
      .post(`/api/admin/semesters/${scenario.offeringX.semesterId}/offerings`)
      .send({
        courseId: course.id,
        teacherIds: [
          scenario.people.teacherB.teacherProfileId,
          scenario.people.teacherA.teacherProfileId,
        ],
      });
    expect(response.status).toBe(201);
    const offering = offeringDetailSchema.parse(response.body);
    expect(offering.teachers.map((t) => [t.teacherId, t.isPrimary])).toEqual([
      [scenario.people.teacherB.teacherProfileId, true],
      [scenario.people.teacherA.teacherProfileId, false],
    ]);
    expect(offering.notEnrolledCount).toBe(3);

    // The teacher's permissions follow at once.
    expect(
      await can(scenario.people.teacherB.actor, 'marks.manage', { offeringId: offering.id }),
    ).toBe(true);

    const again = await admin
      .post(`/api/admin/semesters/${scenario.offeringX.semesterId}/offerings`)
      .send({ courseId: course.id });
    expect(code(again)).toBe('OFFERING_EXISTS');
  });

  it('can change teachers, including who is primary', async () => {
    const admin = await agentFor('admin');
    const url = `/api/admin/offerings/${scenario.offeringX.id}/teachers`;
    const swapped = await admin.put(url).send({
      teachers: [
        { teacherId: scenario.people.teacherA.teacherProfileId, isPrimary: false },
        { teacherId: scenario.people.teacherB.teacherProfileId, isPrimary: true },
      ],
    });
    expect(swapped.status).toBe(200);
    const primary = offeringDetailSchema.parse(swapped.body).teachers.find((t) => t.isPrimary);
    expect(primary?.teacherId).toBe(scenario.people.teacherB.teacherProfileId);

    const twoPrimary = await admin.put(url).send({
      teachers: [
        { teacherId: scenario.people.teacherA.teacherProfileId, isPrimary: true },
        { teacherId: scenario.people.teacherB.teacherProfileId, isPrimary: true },
      ],
    });
    expect(twoPrimary.status).toBe(400);

    const removed = await admin.put(url).send({
      teachers: [{ teacherId: scenario.people.teacherB.teacherProfileId, isPrimary: true }],
    });
    expect(offeringDetailSchema.parse(removed.body).teachers).toHaveLength(1);
    expect(
      await can(scenario.people.teacherA.actor, 'marks.manage', {
        offeringId: scenario.offeringX.id,
      }),
    ).toBe(false);
  });

  it('can only be removed while nobody is enrolled', async () => {
    const admin = await agentFor('admin');
    const blocked = await admin.delete(`/api/admin/offerings/${scenario.offeringX.id}`);
    expect(code(blocked)).toBe('OFFERING_IN_USE');

    const course = await newCourse(admin, 'CSE 498');
    const created = offeringDetailSchema.parse(
      (
        await admin
          .post(`/api/admin/semesters/${scenario.offeringX.semesterId}/offerings`)
          .send({ courseId: course.id })
      ).body,
    );
    expect((await admin.delete(`/api/admin/offerings/${created.id}`)).status).toBe(204);
  });
});

describe('enrolment', () => {
  it('enrols the current students of the batch, once, and leaves withdrawn students alone', async () => {
    const admin = await agentFor('admin');
    // One more student in batch one who is not yet enrolled, and one who has graduated.
    const fresh = await prisma.user.create({
      data: {
        fullName: 'Fresh Student',
        studentProfile: { create: { registrationNo: '2021331500', batchId: scenario.batchOne.id } },
      },
    });
    await prisma.user.create({
      data: {
        fullName: 'Old Student',
        studentProfile: {
          create: {
            registrationNo: '2021331501',
            batchId: scenario.batchOne.id,
            status: 'GRADUATED',
          },
        },
      },
    });

    const url = `/api/admin/offerings/${scenario.offeringX.id}/enrol-batch`;
    const first = await admin.post(url);
    expect(first.body.added).toBe(1);
    const second = await admin.post(url);
    expect(second.body.added).toBe(0);

    const offering = offeringDetailSchema.parse(second.body.offering);
    expect(offering.enrolledCount).toBe(3);
    expect(offering.withdrawnCount).toBe(1);
    expect(offering.notEnrolledCount).toBe(0);
    expect(offering.enrollments.find((e) => e.student.userId === fresh.id)?.type).toBe('REGULAR');
    expect(
      offering.enrollments.find((e) => e.student.userId === scenario.people.withdrawn.userId)
        ?.status,
    ).toBe('WITHDRAWN');
  });

  it('enrols only the matching section when a course is split', async () => {
    const admin = await agentFor('admin');
    await prisma.studentProfile.update({
      where: { id: scenario.people.student.studentProfileId! },
      data: { section: 'A' },
    });
    await prisma.studentProfile.update({
      where: { id: scenario.people.cr.studentProfileId! },
      data: { section: 'B' },
    });
    const course = courseSchema.parse(
      (
        await admin
          .post('/api/admin/courses')
          .send({ code: 'CSE 0613 1134', title: 'SPL Lab', credits: 3, type: 'LAB' })
      ).body,
    );
    const sectionA = offeringDetailSchema.parse(
      (
        await admin
          .post(`/api/admin/semesters/${scenario.offeringX.semesterId}/offerings`)
          .send({ courseId: course.id, section: 'a' })
      ).body,
    );
    expect(sectionA.section).toBe('A');

    const result = await admin.post(`/api/admin/offerings/${sectionA.id}/enrol-batch`);
    const enrolled = offeringDetailSchema.parse(result.body.offering).enrollments;
    expect(enrolled.map((e) => e.student.userId)).toEqual([scenario.people.student.userId]);
  });

  it('enrols the whole semester at once', async () => {
    const admin = await agentFor('admin');
    await prisma.enrollment.deleteMany({ where: { offeringId: scenario.offeringX.id } });
    const response = await admin.post(
      `/api/admin/semesters/${scenario.offeringX.semesterId}/enrol-batch`,
    );
    expect(response.body.added).toBe(3);
    expect(semesterDetailSchema.parse(response.body.semester).enrollmentCount).toBe(3);
  });

  it('adds named students, marking those of another batch as retaking', async () => {
    const admin = await agentFor('admin');
    const other = await prisma.studentProfile.findUniqueOrThrow({
      where: { id: scenario.people.otherStudent.studentProfileId! },
    });
    const withdrawn = await prisma.studentProfile.findUniqueOrThrow({
      where: { id: scenario.people.withdrawn.studentProfileId! },
    });
    const enrolled = await prisma.studentProfile.findUniqueOrThrow({
      where: { id: scenario.people.student.studentProfileId! },
    });

    const response = await admin
      .post(`/api/admin/offerings/${scenario.offeringX.id}/enrollments`)
      .send({
        registrationNos: [
          other.registrationNo,
          withdrawn.registrationNo,
          enrolled.registrationNo,
          '2099999999',
        ],
      });
    expect(response.status).toBe(200);
    expect(response.body.result).toEqual({
      added: 1,
      reenrolled: 1,
      alreadyEnrolled: 1,
      notFound: ['2099999999'],
      notCurrent: [],
    });
    const offering = offeringDetailSchema.parse(response.body.offering);
    expect(offering.enrollments.find((e) => e.student.id === other.id)).toMatchObject({
      type: 'RETAKE',
      status: 'ENROLLED',
    });

    // The retaking student can now see the course; the other batch's CR still cannot manage it.
    expect(
      await can(scenario.people.otherStudent.actor, 'material.view', {
        offeringId: scenario.offeringX.id,
      }),
    ).toBe(true);
  });

  it('withdraws a student, which removes access to the course at once', async () => {
    const admin = await agentFor('admin');
    const enrollment = await prisma.enrollment.findFirstOrThrow({
      where: {
        offeringId: scenario.offeringX.id,
        studentId: scenario.people.student.studentProfileId!,
      },
    });
    const response = await admin
      .patch(`/api/admin/enrollments/${enrollment.id}`)
      .send({ status: 'WITHDRAWN' });
    expect(response.status).toBe(200);
    expect(
      await can(scenario.people.student.actor, 'material.view', {
        offeringId: scenario.offeringX.id,
      }),
    ).toBe(false);

    const stored = await prisma.enrollment.findUniqueOrThrow({ where: { id: enrollment.id } });
    expect(stored.withdrawnAt).not.toBeNull();
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'enrollment.withdrawn' },
    });
    expect(audit.offeringId).toBe(scenario.offeringX.id);
  });
});

describe('lookups', () => {
  it('lists departments and active teachers for the forms', async () => {
    const admin = await agentFor('admin');
    const response = await admin.get('/api/admin/academics/lookups');
    expect(response.body.homeDepartmentCode).toBe('CSE');
    expect(response.body.teachers).toHaveLength(2);
    expect(response.body.departments.map((d: { code: string }) => d.code)).toEqual(['CSE']);
  });
});
