// Proves that the database itself rejects invalid academic data, whatever
// the application code does (PRD section 35, "Data Integrity").
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../lib/prisma';
import { resetDatabase } from './db';
import { uniqueSession } from './factories';

let counter = 0;
const next = () => ++counter;

async function makeDepartment() {
  return prisma.department.upsert({
    where: { code: 'CSE' },
    update: {},
    create: { code: 'CSE', name: 'Computer Science and Engineering' },
  });
}

async function makeBatch() {
  const department = await makeDepartment();
  return prisma.batch.create({
    data: {
      departmentId: department.id,
      name: `Batch ${next()}`,
      admissionSession: uniqueSession(),
    },
  });
}

async function makeSemester(batchId: string, overrides: Record<string, unknown> = {}) {
  return prisma.semester.create({
    data: {
      batchId,
      yearLevel: 3,
      term: 2,
      academicSession: '2023-24',
      startDate: new Date('2026-07-05'),
      endDate: new Date('2026-12-24'),
      ...overrides,
    },
  });
}

async function makeCourse(overrides: Record<string, unknown> = {}) {
  const department = await makeDepartment();
  return prisma.course.create({
    data: {
      departmentId: department.id,
      code: `CSE ${300 + next()}`,
      title: 'Database Systems',
      credits: 3,
      ...overrides,
    },
  });
}

async function makeStudent(batchId: string) {
  const n = next();
  const user = await prisma.user.create({
    data: { email: `student${n}@test.example`, fullName: `Student ${n}` },
  });
  return prisma.studentProfile.create({
    data: { userId: user.id, registrationNo: `2021331${String(n).padStart(3, '0')}`, batchId },
  });
}

async function makeTeacher() {
  const n = next();
  const department = await makeDepartment();
  const user = await prisma.user.create({
    data: { email: `teacher${n}@test.example`, fullName: `Teacher ${n}` },
  });
  return prisma.teacherProfile.create({
    data: { userId: user.id, departmentId: department.id, designation: 'Lecturer' },
  });
}

async function makeOffering() {
  const batch = await makeBatch();
  const semester = await makeSemester(batch.id);
  const course = await makeCourse();
  const offering = await prisma.courseOffering.create({
    data: { courseId: course.id, semesterId: semester.id, credits: course.credits },
  });
  return { batch, semester, course, offering };
}

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('users', () => {
  it('treats e-mail addresses as case-insensitive', async () => {
    await prisma.user.create({ data: { email: 'Sadia.Islam@test.example', fullName: 'Sadia' } });

    await expect(
      prisma.user.create({ data: { email: 'sadia.islam@TEST.example', fullName: 'Copy' } }),
    ).rejects.toThrow();

    const found = await prisma.user.findUnique({ where: { email: 'SADIA.ISLAM@test.example' } });
    expect(found?.fullName).toBe('Sadia');
  });

  it('rejects a malformed e-mail and a blank name', async () => {
    await expect(
      prisma.user.create({ data: { email: 'not-an-email', fullName: 'X' } }),
    ).rejects.toThrow();
    await expect(
      prisma.user.create({ data: { email: 'ok@test.example', fullName: '   ' } }),
    ).rejects.toThrow();
  });

  it('rejects a second student with the same registration number', async () => {
    const batch = await makeBatch();
    const first = await makeStudent(batch.id);
    const user = await prisma.user.create({
      data: { email: 'other@test.example', fullName: 'Other' },
    });

    await expect(
      prisma.studentProfile.create({
        data: { userId: user.id, registrationNo: first.registrationNo, batchId: batch.id },
      }),
    ).rejects.toThrow();
  });

  it('rejects two students with the same class roll in one batch', async () => {
    const batch = await makeBatch();
    const a = await makeStudent(batch.id);
    const b = await makeStudent(batch.id);
    await prisma.studentProfile.update({ where: { id: a.id }, data: { classRoll: 5 } });

    await expect(
      prisma.studentProfile.update({ where: { id: b.id }, data: { classRoll: 5 } }),
    ).rejects.toThrow();
  });
});

describe('semesters', () => {
  it('allows only one active semester per batch', async () => {
    const batch = await makeBatch();
    await makeSemester(batch.id, { yearLevel: 3, term: 1, status: 'ACTIVE' });

    await expect(
      makeSemester(batch.id, { yearLevel: 3, term: 2, status: 'ACTIVE' }),
    ).rejects.toThrow();

    // A different batch can have its own active semester.
    const other = await makeBatch();
    await expect(makeSemester(other.id, { status: 'ACTIVE' })).resolves.toBeTruthy();
  });

  it('rejects the same year and term twice for one batch', async () => {
    const batch = await makeBatch();
    await makeSemester(batch.id);
    await expect(makeSemester(batch.id)).rejects.toThrow();
  });

  it('rejects an end date that is not after the start date', async () => {
    const batch = await makeBatch();
    await expect(
      makeSemester(batch.id, {
        startDate: new Date('2026-07-05'),
        endDate: new Date('2026-07-05'),
      }),
    ).rejects.toThrow();
  });

  it('rejects a year level or term outside the programme', async () => {
    const batch = await makeBatch();
    await expect(makeSemester(batch.id, { yearLevel: 5 })).rejects.toThrow();
    await expect(makeSemester(batch.id, { term: 3 })).rejects.toThrow();
  });
});

describe('courses and offerings', () => {
  it('rejects a duplicate course code', async () => {
    await makeCourse({ code: 'CSE 310' });
    await expect(makeCourse({ code: 'CSE 310' })).rejects.toThrow();
  });

  it('rejects a course code that is not in canonical form', async () => {
    await expect(makeCourse({ code: 'cse310' })).rejects.toThrow();
    await expect(makeCourse({ code: 'CSE  310' })).rejects.toThrow();
  });

  it('rejects zero, negative and absurd credits', async () => {
    await expect(makeCourse({ credits: 0 })).rejects.toThrow();
    await expect(makeCourse({ credits: -1 })).rejects.toThrow();
    await expect(makeCourse({ credits: 21 })).rejects.toThrow();
  });

  it('rejects offering the same course twice in one semester', async () => {
    const { course, semester } = await makeOffering();
    await expect(
      prisma.courseOffering.create({
        data: { courseId: course.id, semesterId: semester.id, credits: 3 },
      }),
    ).rejects.toThrow();
  });

  it('allows co-teachers but only one primary teacher', async () => {
    const { offering } = await makeOffering();
    const [a, b, c] = await Promise.all([makeTeacher(), makeTeacher(), makeTeacher()]);

    await prisma.offeringTeacher.create({
      data: { offeringId: offering.id, teacherId: a.id, isPrimary: true },
    });
    await prisma.offeringTeacher.create({
      data: { offeringId: offering.id, teacherId: b.id, isPrimary: false },
    });

    await expect(
      prisma.offeringTeacher.create({
        data: { offeringId: offering.id, teacherId: c.id, isPrimary: true },
      }),
    ).rejects.toThrow();
  });
});

describe('enrolment', () => {
  it('rejects enrolling the same student twice in one offering', async () => {
    const { batch, offering } = await makeOffering();
    const student = await makeStudent(batch.id);
    await prisma.enrollment.create({ data: { offeringId: offering.id, studentId: student.id } });

    await expect(
      prisma.enrollment.create({ data: { offeringId: offering.id, studentId: student.id } }),
    ).rejects.toThrow();
  });

  it('requires a withdrawal time exactly when the status is WITHDRAWN', async () => {
    const { batch, offering } = await makeOffering();
    const student = await makeStudent(batch.id);

    await expect(
      prisma.enrollment.create({
        data: { offeringId: offering.id, studentId: student.id, status: 'WITHDRAWN' },
      }),
    ).rejects.toThrow();
  });

  it('refuses to delete a batch that still has students', async () => {
    const batch = await makeBatch();
    await makeStudent(batch.id);
    await expect(prisma.batch.delete({ where: { id: batch.id } })).rejects.toThrow();
  });
});

describe('class representatives', () => {
  it('rejects a duplicate current assignment but keeps history after revoking', async () => {
    const batch = await makeBatch();
    const student = await makeStudent(batch.id);
    const first = await prisma.classRepresentative.create({
      data: { studentId: student.id, batchId: batch.id },
    });

    await expect(
      prisma.classRepresentative.create({ data: { studentId: student.id, batchId: batch.id } }),
    ).rejects.toThrow();

    await prisma.classRepresentative.update({
      where: { id: first.id },
      data: { revokedAt: new Date(Date.now() + 1000) },
    });
    await prisma.classRepresentative.create({ data: { studentId: student.id, batchId: batch.id } });

    expect(await prisma.classRepresentative.count({ where: { studentId: student.id } })).toBe(2);
  });
});

describe('rooms', () => {
  it('rejects a duplicate room code and a non-positive capacity', async () => {
    await prisma.room.create({ data: { code: '603', capacity: 70 } });
    await expect(prisma.room.create({ data: { code: '603', capacity: 40 } })).rejects.toThrow();
    await expect(prisma.room.create({ data: { code: '604', capacity: 0 } })).rejects.toThrow();
  });
});

describe('audit log', () => {
  it('can be written but never changed or deleted', async () => {
    const entry = await prisma.auditLog.create({
      data: {
        action: 'attendance.updated',
        entityType: 'AttendanceRecord',
        entityId: 'abc',
        summary: 'Changed Roll 01 from Absent to Present',
        before: { status: 'ABSENT' },
        after: { status: 'PRESENT' },
      },
    });

    await expect(
      prisma.auditLog.update({ where: { id: entry.id }, data: { summary: 'tampered' } }),
    ).rejects.toThrow(/append-only/);
    await expect(prisma.auditLog.delete({ where: { id: entry.id } })).rejects.toThrow(
      /append-only/,
    );
    await expect(prisma.auditLog.deleteMany()).rejects.toThrow(/append-only/);

    const stored = await prisma.auditLog.findUniqueOrThrow({ where: { id: entry.id } });
    expect(stored.summary).toBe('Changed Roll 01 from Absent to Present');
  });
});
