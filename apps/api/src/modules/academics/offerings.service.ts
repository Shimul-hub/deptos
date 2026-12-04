// Courses taught in a semester, their teachers, and who is enrolled (PRD section 40).
import {
  semesterCode,
  type CreateOfferingRequest,
  type EnrollmentResult,
  type OfferingDetail,
  type OfferingSummary,
  type SemesterDetail,
  type SetOfferingTeachersRequest,
} from '@damp/shared';
import type { Prisma } from '../../generated/prisma/client';
import { recordAudit, type AuditActor, type Db } from '../../lib/audit';
import { AppError } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import { fromDate } from './structure.service';

const offeringInclude = {
  course: {
    select: {
      id: true,
      code: true,
      title: true,
      type: true,
      department: { select: { code: true } },
    },
  },
  teachers: {
    orderBy: [{ isPrimary: 'desc' }, { assignedAt: 'asc' }],
    select: {
      isPrimary: true,
      teacher: {
        select: { id: true, initials: true, user: { select: { id: true, fullName: true } } },
      },
    },
  },
  enrollments: { select: { status: true } },
} satisfies Prisma.CourseOfferingInclude;

type OfferingRow = Prisma.CourseOfferingGetPayload<{ include: typeof offeringInclude }>;

function toOfferingSummary(row: OfferingRow): OfferingSummary {
  return {
    id: row.id,
    section: row.section,
    credits: Number(row.credits),
    course: {
      id: row.course.id,
      code: row.course.code,
      title: row.course.title,
      type: row.course.type,
      departmentCode: row.course.department.code,
    },
    teachers: row.teachers.map((t) => ({
      teacherId: t.teacher.id,
      userId: t.teacher.user.id,
      fullName: t.teacher.user.fullName,
      initials: t.teacher.initials,
      isPrimary: t.isPrimary,
    })),
    enrolledCount: row.enrollments.filter((e) => e.status === 'ENROLLED').length,
    withdrawnCount: row.enrollments.filter((e) => e.status === 'WITHDRAWN').length,
  };
}

/** Archived semesters are history; nothing in them changes (PRD section 31). */
function assertEditable(status: string) {
  if (status === 'ARCHIVED') {
    throw AppError.conflict('This semester is archived and can no longer be changed.', 'ARCHIVED');
  }
}

/** Current students of the batch who belong in an offering (its section, if it has one). */
function batchStudentsWhere(batchId: string, section: string): Prisma.StudentProfileWhereInput {
  return { batchId, status: 'ACTIVE', ...(section ? { section } : {}) };
}

// ───────────────────────────── Semester view ─────────────────────────────

export async function getSemester(id: string): Promise<SemesterDetail> {
  const semester = await prisma.semester.findUnique({
    where: { id },
    include: {
      batch: {
        select: {
          id: true,
          name: true,
          admissionSession: true,
          department: { select: { code: true } },
          _count: { select: { students: true } },
        },
      },
      offerings: {
        include: offeringInclude,
        orderBy: [{ course: { code: 'asc' } }, { section: 'asc' }],
      },
    },
  });
  if (!semester) throw AppError.notFound('Semester not found.');

  const offerings = semester.offerings.map(toOfferingSummary);
  return {
    id: semester.id,
    code: semesterCode(semester.yearLevel, semester.term),
    yearLevel: semester.yearLevel,
    term: semester.term,
    academicSession: semester.academicSession,
    status: semester.status,
    startDate: fromDate(semester.startDate),
    endDate: fromDate(semester.endDate),
    offeringCount: offerings.length,
    enrollmentCount: offerings.reduce((sum, o) => sum + o.enrolledCount, 0),
    batch: {
      id: semester.batch.id,
      name: semester.batch.name,
      admissionSession: semester.batch.admissionSession,
      departmentCode: semester.batch.department.code,
      studentCount: semester.batch._count.students,
    },
    offerings,
  };
}

// ───────────────────────────── Offerings ─────────────────────────────

async function assertTeachersExist(db: Db, teacherIds: string[]) {
  if (teacherIds.length === 0) return;
  const found = await db.teacherProfile.count({ where: { id: { in: teacherIds } } });
  if (found !== teacherIds.length) {
    throw AppError.badRequest('One of the chosen teachers does not exist.', [
      { path: 'teachers', message: 'Choose teachers from the list.' },
    ]);
  }
}

export async function createOffering(
  semesterId: string,
  input: CreateOfferingRequest,
  audit: AuditActor,
): Promise<string> {
  return prisma.$transaction(async (tx) => {
    const semester = await tx.semester.findUnique({
      where: { id: semesterId },
      include: { batch: { select: { name: true } } },
    });
    if (!semester) throw AppError.notFound('Semester not found.');
    assertEditable(semester.status);
    const course = await tx.course.findUnique({ where: { id: input.courseId } });
    if (!course) {
      throw AppError.badRequest('That course does not exist.', [
        { path: 'courseId', message: 'Choose a course from the catalogue.' },
      ]);
    }
    const clash = await tx.courseOffering.findUnique({
      where: {
        courseId_semesterId_section: { courseId: course.id, semesterId, section: input.section },
      },
    });
    if (clash) {
      throw AppError.conflict(
        `${course.code}${input.section ? ` section ${input.section}` : ''} is already in this semester.`,
        'OFFERING_EXISTS',
        [{ path: 'courseId', message: 'Already in this semester.' }],
      );
    }
    const teacherIds = [...new Set(input.teacherIds)];
    await assertTeachersExist(tx, teacherIds);

    const offering = await tx.courseOffering.create({
      data: {
        courseId: course.id,
        semesterId,
        section: input.section,
        credits: course.credits,
        teachers: {
          create: teacherIds.map((teacherId, index) => ({ teacherId, isPrimary: index === 0 })),
        },
      },
    });
    await recordAudit(tx, {
      ...audit,
      action: 'offering.created',
      entityType: 'CourseOffering',
      entityId: offering.id,
      offeringId: offering.id,
      semesterId,
      batchId: semester.batchId,
      summary: `Added ${course.code}${input.section ? ` (section ${input.section})` : ''} to semester ${semesterCode(semester.yearLevel, semester.term)} of ${semester.batch.name}.`,
      after: { teacherIds },
    });
    return offering.id;
  });
}

export async function getOffering(id: string): Promise<OfferingDetail> {
  const row = await prisma.courseOffering.findUnique({
    where: { id },
    include: {
      ...offeringInclude,
      semester: {
        select: {
          id: true,
          yearLevel: true,
          term: true,
          academicSession: true,
          status: true,
          batchId: true,
          batch: { select: { id: true, name: true, department: { select: { code: true } } } },
        },
      },
    },
  });
  if (!row) throw AppError.notFound('Course offering not found.');

  const [enrollments, notEnrolledCount] = await Promise.all([
    prisma.enrollment.findMany({
      where: { offeringId: id },
      orderBy: [{ student: { registrationNo: 'asc' } }],
      select: {
        id: true,
        status: true,
        type: true,
        enrolledAt: true,
        withdrawnAt: true,
        student: {
          select: {
            id: true,
            registrationNo: true,
            classRoll: true,
            section: true,
            batch: { select: { name: true } },
            user: { select: { id: true, fullName: true } },
          },
        },
      },
    }),
    prisma.studentProfile.count({
      where: {
        ...batchStudentsWhere(row.semester.batchId, row.section),
        enrollments: { none: { offeringId: id } },
      },
    }),
  ]);

  return {
    ...toOfferingSummary(row),
    semester: {
      id: row.semester.id,
      code: semesterCode(row.semester.yearLevel, row.semester.term),
      academicSession: row.semester.academicSession,
      status: row.semester.status,
      batch: {
        id: row.semester.batch.id,
        name: row.semester.batch.name,
        departmentCode: row.semester.batch.department.code,
      },
    },
    enrollments: enrollments.map((e) => ({
      id: e.id,
      status: e.status,
      type: e.type,
      enrolledAt: e.enrolledAt.toISOString(),
      withdrawnAt: e.withdrawnAt?.toISOString() ?? null,
      student: {
        id: e.student.id,
        userId: e.student.user.id,
        fullName: e.student.user.fullName,
        registrationNo: e.student.registrationNo,
        classRoll: e.student.classRoll,
        section: e.student.section,
        batchName: e.student.batch.name,
      },
    })),
    notEnrolledCount,
  };
}

async function loadOfferingForChange(db: Db, id: string) {
  const offering = await db.courseOffering.findUnique({
    where: { id },
    include: {
      course: { select: { code: true } },
      semester: { select: { id: true, status: true, batchId: true } },
    },
  });
  if (!offering) throw AppError.notFound('Course offering not found.');
  assertEditable(offering.semester.status);
  return offering;
}

const scope = (offering: { id: string; semester: { id: string; batchId: string } }) => ({
  offeringId: offering.id,
  semesterId: offering.semester.id,
  batchId: offering.semester.batchId,
});

export async function deleteOffering(id: string, audit: AuditActor) {
  await prisma.$transaction(async (tx) => {
    const offering = await loadOfferingForChange(tx, id);
    const enrolled = await tx.enrollment.count({ where: { offeringId: id } });
    if (enrolled > 0) {
      throw AppError.conflict(
        'Students have been enrolled in this course, so it cannot be removed. Withdraw them instead.',
        'OFFERING_IN_USE',
      );
    }
    await tx.courseOffering.delete({ where: { id } });
    await recordAudit(tx, {
      ...audit,
      ...scope(offering),
      action: 'offering.deleted',
      entityType: 'CourseOffering',
      entityId: id,
      summary: `Removed ${offering.course.code} from the semester.`,
    });
  });
}

export async function setOfferingTeachers(
  id: string,
  input: SetOfferingTeachersRequest,
  audit: AuditActor,
) {
  await prisma.$transaction(async (tx) => {
    const offering = await loadOfferingForChange(tx, id);
    const wanted = input.teachers;
    await assertTeachersExist(
      tx,
      wanted.map((t) => t.teacherId),
    );

    const current = await tx.offeringTeacher.findMany({
      where: { offeringId: id },
      select: { teacherId: true, isPrimary: true },
    });
    const describe = (list: { teacherId: string; isPrimary: boolean }[]) =>
      [...list]
        .sort((a, b) => a.teacherId.localeCompare(b.teacherId))
        .map((t) => `${t.teacherId}${t.isPrimary ? '*' : ''}`)
        .join(',');
    if (describe(current) === describe(wanted)) return;

    // Clear the primary flag first so the "one primary" rule holds at every moment.
    await tx.offeringTeacher.updateMany({ where: { offeringId: id }, data: { isPrimary: false } });
    await tx.offeringTeacher.deleteMany({
      where: { offeringId: id, teacherId: { notIn: wanted.map((t) => t.teacherId) } },
    });
    // A teacher who leaves the course also leaves its classes in the routine.
    await tx.routineEntryTeacher.deleteMany({
      where: { entry: { offeringId: id }, teacherId: { notIn: wanted.map((t) => t.teacherId) } },
    });
    for (const teacher of wanted.filter((t) => !t.isPrimary)) {
      await tx.offeringTeacher.upsert({
        where: { offeringId_teacherId: { offeringId: id, teacherId: teacher.teacherId } },
        update: {},
        create: { offeringId: id, teacherId: teacher.teacherId, isPrimary: false },
      });
    }
    const primary = wanted.find((t) => t.isPrimary);
    if (primary) {
      await tx.offeringTeacher.upsert({
        where: { offeringId_teacherId: { offeringId: id, teacherId: primary.teacherId } },
        update: { isPrimary: true },
        create: { offeringId: id, teacherId: primary.teacherId, isPrimary: true },
      });
    }

    await recordAudit(tx, {
      ...audit,
      ...scope(offering),
      action: 'offering.teachers_changed',
      entityType: 'CourseOffering',
      entityId: id,
      summary: `Changed the teachers of ${offering.course.code}.`,
      before: { teachers: current },
      after: { teachers: wanted },
    });
  });
}

// ───────────────────────────── Enrolment ─────────────────────────────

async function enrolBatch(
  db: Db,
  offering: { id: string; section: string; semester: { batchId: string } },
): Promise<number> {
  const students = await db.studentProfile.findMany({
    where: batchStudentsWhere(offering.semester.batchId, offering.section),
    select: { id: true },
  });
  // Existing rows (including withdrawn students) are left exactly as they are.
  const result = await db.enrollment.createMany({
    data: students.map((s) => ({ offeringId: offering.id, studentId: s.id })),
    skipDuplicates: true,
  });
  return result.count;
}

export async function enrolBatchInOffering(id: string, audit: AuditActor): Promise<number> {
  return prisma.$transaction(async (tx) => {
    const offering = await loadOfferingForChange(tx, id);
    const added = await enrolBatch(tx, offering);
    if (added > 0) {
      await recordAudit(tx, {
        ...audit,
        ...scope(offering),
        action: 'enrollment.batch_enrolled',
        entityType: 'CourseOffering',
        entityId: id,
        summary: `Enrolled ${added} student(s) of the batch in ${offering.course.code}.`,
        after: { added },
      });
    }
    return added;
  });
}

export async function enrolBatchInSemester(semesterId: string, audit: AuditActor): Promise<number> {
  return prisma.$transaction(async (tx) => {
    const semester = await tx.semester.findUnique({
      where: { id: semesterId },
      include: { offerings: { select: { id: true, section: true } }, batch: true },
    });
    if (!semester) throw AppError.notFound('Semester not found.');
    assertEditable(semester.status);

    let added = 0;
    for (const offering of semester.offerings) {
      added += await enrolBatch(tx, { ...offering, semester: { batchId: semester.batchId } });
    }
    if (added > 0) {
      await recordAudit(tx, {
        ...audit,
        action: 'enrollment.batch_enrolled',
        entityType: 'Semester',
        entityId: semesterId,
        semesterId,
        batchId: semester.batchId,
        summary: `Enrolled the students of ${semester.batch.name} in the courses of semester ${semesterCode(semester.yearLevel, semester.term)} (${added} enrolment(s)).`,
        after: { added },
      });
    }
    return added;
  });
}

/** Enrols named students; students of another batch are recorded as retaking the course. */
export async function addEnrollments(
  id: string,
  registrationNos: string[],
  audit: AuditActor,
): Promise<EnrollmentResult> {
  return prisma.$transaction(async (tx) => {
    const offering = await loadOfferingForChange(tx, id);
    const wanted = [...new Set(registrationNos)];
    const students = await tx.studentProfile.findMany({
      where: { registrationNo: { in: wanted } },
      select: {
        id: true,
        registrationNo: true,
        batchId: true,
        status: true,
        enrollments: { where: { offeringId: id }, select: { id: true, status: true } },
      },
    });
    const byRegistration = new Map(students.map((s) => [s.registrationNo, s]));
    const result: EnrollmentResult = {
      added: 0,
      reenrolled: 0,
      alreadyEnrolled: 0,
      notFound: [],
      notCurrent: [],
    };

    for (const registrationNo of wanted) {
      const student = byRegistration.get(registrationNo);
      if (!student) {
        result.notFound.push(registrationNo);
        continue;
      }
      const existing = student.enrollments[0];
      if (existing?.status === 'ENROLLED') {
        result.alreadyEnrolled++;
        continue;
      }
      if (student.status !== 'ACTIVE') {
        result.notCurrent.push(registrationNo);
        continue;
      }
      if (existing) {
        await tx.enrollment.update({
          where: { id: existing.id },
          data: { status: 'ENROLLED', withdrawnAt: null },
        });
        result.reenrolled++;
      } else {
        await tx.enrollment.create({
          data: {
            offeringId: id,
            studentId: student.id,
            type: student.batchId === offering.semester.batchId ? 'REGULAR' : 'RETAKE',
          },
        });
        result.added++;
      }
    }

    if (result.added + result.reenrolled > 0) {
      await recordAudit(tx, {
        ...audit,
        ...scope(offering),
        action: 'enrollment.added',
        entityType: 'CourseOffering',
        entityId: id,
        summary: `Enrolled ${result.added + result.reenrolled} student(s) in ${offering.course.code}.`,
        after: { registrationNos: wanted, added: result.added, reenrolled: result.reenrolled },
      });
    }
    return result;
  });
}

export async function setEnrollmentStatus(
  enrollmentId: string,
  status: 'ENROLLED' | 'WITHDRAWN',
  audit: AuditActor,
): Promise<string> {
  return prisma.$transaction(async (tx) => {
    const enrollment = await tx.enrollment.findUnique({
      where: { id: enrollmentId },
      include: {
        student: { select: { registrationNo: true, user: { select: { fullName: true } } } },
      },
    });
    if (!enrollment) throw AppError.notFound('Enrolment not found.');
    const offering = await loadOfferingForChange(tx, enrollment.offeringId);
    if (enrollment.status === status) return offering.id;

    await tx.enrollment.update({
      where: { id: enrollmentId },
      data: { status, withdrawnAt: status === 'WITHDRAWN' ? new Date() : null },
    });
    const who = `${enrollment.student.user.fullName} (${enrollment.student.registrationNo})`;
    await recordAudit(tx, {
      ...audit,
      ...scope(offering),
      action: status === 'WITHDRAWN' ? 'enrollment.withdrawn' : 'enrollment.reenrolled',
      entityType: 'Enrollment',
      entityId: enrollmentId,
      summary:
        status === 'WITHDRAWN'
          ? `Withdrew ${who} from ${offering.course.code}.`
          : `Enrolled ${who} in ${offering.course.code} again.`,
      before: { status: enrollment.status },
      after: { status },
    });
    return offering.id;
  });
}
