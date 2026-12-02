import { newPasswordSchema } from '@damp/shared';
import type { PrismaClient } from '../generated/prisma/client';
import { hashPassword } from '../lib/password';
import {
  ROOM_BUILDING,
  batches,
  courses,
  demoAccounts,
  departments,
  retakes,
  rooms,
  settings,
  staffAdmins,
  studentEmail,
  studentName,
  teacherEmail,
  teachers,
} from './data';

export interface SeedSummary {
  departments: number;
  users: number;
  teachers: number;
  students: number;
  classRepresentatives: number;
  batches: number;
  semesters: number;
  courses: number;
  offerings: number;
  enrollments: number;
  rooms: number;
  settings: number;
  activeAccounts: number;
}

export interface SeedOptions {
  /** When given, the demo accounts are activated with this password. */
  demoPassword?: string;
}

function required<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`Seed data is inconsistent: ${what} not found.`);
  return value;
}

/**
 * Fills the database with the sample department.
 *
 * Safe to run repeatedly: every record is matched on its natural key
 * (e-mail, course code, registration number, ...) and only created when
 * missing. Existing rows are left exactly as they are, so re-seeding never
 * duplicates data and never overwrites changes made through the application.
 */
export async function seedDatabase(
  db: PrismaClient,
  options: SeedOptions = {},
): Promise<SeedSummary> {
  // ── Reference data ──────────────────────────────────────────────
  const departmentIds = new Map<string, string>();
  for (const dept of departments) {
    const row = await db.department.upsert({
      where: { code: dept.code },
      update: {},
      create: { code: dept.code, name: dept.name },
    });
    departmentIds.set(dept.code, row.id);
  }
  const cseId = required(departmentIds.get('CSE'), 'CSE department');

  for (const setting of settings) {
    await db.systemSetting.upsert({
      where: { key: setting.key },
      update: {},
      create: { key: setting.key, value: setting.value as never, description: setting.description },
    });
  }

  for (const room of rooms) {
    await db.room.upsert({
      where: { code: room.code },
      update: {},
      create: { ...room, building: ROOM_BUILDING },
    });
  }

  const courseRows = new Map<string, { id: string; credits: number }>();
  for (const course of courses) {
    const deptCode = course.code.split(' ')[0]!;
    const row = await db.course.upsert({
      where: { code: course.code },
      update: {},
      create: { ...course, departmentId: required(departmentIds.get(deptCode), deptCode) },
    });
    courseRows.set(course.code, { id: row.id, credits: Number(row.credits) });
  }

  // ── People ──────────────────────────────────────────────────────
  for (const admin of staffAdmins) {
    await db.user.upsert({
      where: { email: admin.email },
      update: {},
      create: {
        email: admin.email,
        fullName: admin.fullName,
        roles: { create: [{ role: 'ADMIN' }] },
      },
    });
  }

  const teacherIds = new Map<string, string>();
  for (const teacher of teachers) {
    const user = await db.user.upsert({
      where: { email: teacherEmail(teacher.fullName) },
      update: {},
      create: {
        email: teacherEmail(teacher.fullName),
        fullName: teacher.fullName,
        roles: {
          create: [
            { role: 'TEACHER' as const },
            ...(teacher.isAdmin ? [{ role: 'ADMIN' as const }] : []),
          ],
        },
      },
    });
    const profile = await db.teacherProfile.upsert({
      where: { userId: user.id },
      update: {},
      create: {
        userId: user.id,
        departmentId: required(departmentIds.get(teacher.department), teacher.department),
        designation: teacher.designation,
        initials: teacher.initials,
      },
    });
    teacherIds.set(teacher.initials, profile.id);
  }

  // ── Batches, students, semesters, offerings, enrolments ─────────
  const studentIdsByRegNo = new Map<string, string>();
  const offeringIds = new Map<string, string>(); // "batch|year-term|course" → offering id
  let studentCounter = 0;

  for (const batch of batches) {
    const batchRow = await db.batch.upsert({
      where: { departmentId_name: { departmentId: cseId, name: batch.name } },
      update: {},
      create: { departmentId: cseId, name: batch.name, admissionSession: batch.admissionSession },
    });

    const batchStudentIds: string[] = [];
    for (let roll = 1; roll <= batch.studentCount; roll++) {
      const registrationNo = `${batch.registrationPrefix}${String(roll).padStart(3, '0')}`;
      const fullName = studentName(studentCounter++);

      let profile = await db.studentProfile.findUnique({ where: { registrationNo } });
      if (!profile) {
        const user = await db.user.upsert({
          where: { email: studentEmail(registrationNo) },
          update: {},
          create: {
            email: studentEmail(registrationNo),
            fullName,
            roles: { create: [{ role: 'STUDENT' }] },
          },
        });
        profile = await db.studentProfile.create({
          data: { userId: user.id, registrationNo, classRoll: roll, batchId: batchRow.id },
        });
      }
      studentIdsByRegNo.set(registrationNo, profile.id);
      batchStudentIds.push(profile.id);

      if (batch.crRolls.includes(roll)) {
        const current = await db.classRepresentative.findFirst({
          where: { studentId: profile.id, batchId: batchRow.id, revokedAt: null },
        });
        if (!current) {
          await db.classRepresentative.create({
            data: { studentId: profile.id, batchId: batchRow.id },
          });
        }
      }
    }

    for (const semester of batch.semesters) {
      const semesterRow = await db.semester.upsert({
        where: {
          batchId_yearLevel_term: {
            batchId: batchRow.id,
            yearLevel: semester.yearLevel,
            term: semester.term,
          },
        },
        update: {},
        create: {
          batchId: batchRow.id,
          yearLevel: semester.yearLevel,
          term: semester.term,
          academicSession: semester.academicSession,
          startDate: new Date(semester.startDate),
          endDate: new Date(semester.endDate),
          status: semester.status,
          completedAt:
            semester.status === 'COMPLETED' ? new Date(`${semester.endDate}T12:00:00Z`) : null,
        },
      });

      for (const offering of semester.offerings) {
        const course = required(courseRows.get(offering.course), offering.course);
        const offeringRow = await db.courseOffering.upsert({
          where: {
            courseId_semesterId_section: {
              courseId: course.id,
              semesterId: semesterRow.id,
              section: '',
            },
          },
          update: {},
          create: { courseId: course.id, semesterId: semesterRow.id, credits: course.credits },
        });
        offeringIds.set(
          `${batch.name}|${semester.yearLevel}-${semester.term}|${offering.course}`,
          offeringRow.id,
        );

        for (const [index, initials] of offering.teachers.entries()) {
          const teacherId = required(teacherIds.get(initials), `teacher ${initials}`);
          await db.offeringTeacher.upsert({
            where: { offeringId_teacherId: { offeringId: offeringRow.id, teacherId } },
            update: {},
            create: { offeringId: offeringRow.id, teacherId, isPrimary: index === 0 },
          });
        }

        await db.enrollment.createMany({
          data: batchStudentIds.map((studentId) => ({ offeringId: offeringRow.id, studentId })),
          skipDuplicates: true,
        });
      }
    }
  }

  for (const retake of retakes) {
    const offeringId = required(
      offeringIds.get(`${retake.batch}|${retake.yearLevel}-${retake.term}|${retake.course}`),
      `retake offering ${retake.course}`,
    );
    const studentId = required(studentIdsByRegNo.get(retake.registrationNo), retake.registrationNo);
    await db.enrollment.createMany({
      data: [{ offeringId, studentId, type: 'RETAKE' }],
      skipDuplicates: true,
    });
  }

  if (options.demoPassword) await activateDemoAccounts(db, options.demoPassword);

  return summarize(db);
}

/**
 * The minimum a real installation needs before an administrator can start
 * importing data: the home department and the default settings. No sample
 * people, courses or rooms.
 */
export async function seedEssentials(db: PrismaClient): Promise<void> {
  const home = departments.find((dept) => dept.code === 'CSE')!;
  await db.department.upsert({
    where: { code: home.code },
    update: {},
    create: { code: home.code, name: home.name },
  });
  for (const setting of settings) {
    await db.systemSetting.upsert({
      where: { key: setting.key },
      update: {},
      create: { key: setting.key, value: setting.value as never, description: setting.description },
    });
  }
}

/**
 * Gives the demo accounts a password. Only accounts that have never been
 * activated are touched, so a password changed later is never overwritten.
 */
async function activateDemoAccounts(db: PrismaClient, demoPassword: string): Promise<void> {
  const checked = newPasswordSchema.safeParse(demoPassword);
  if (!checked.success) {
    throw new Error(
      `SEED_DEMO_PASSWORD is not acceptable: ${checked.error.issues[0]?.message ?? 'invalid'}`,
    );
  }

  const pending = await db.user.findMany({
    where: { email: { in: demoAccounts.map((a) => a.email) }, status: 'PENDING' },
    select: { id: true },
  });
  if (pending.length === 0) return;

  const passwordHash = await hashPassword(demoPassword);
  const now = new Date();
  await db.user.updateMany({
    where: { id: { in: pending.map((u) => u.id) }, status: 'PENDING' },
    data: { passwordHash, status: 'ACTIVE', activatedAt: now, passwordChangedAt: now },
  });
}

export async function summarize(db: PrismaClient): Promise<SeedSummary> {
  const [
    departmentCount,
    users,
    teacherCount,
    students,
    classRepresentatives,
    batchCount,
    semesters,
    courseCount,
    offerings,
    enrollments,
    roomCount,
    settingCount,
    activeAccounts,
  ] = await Promise.all([
    db.department.count(),
    db.user.count(),
    db.teacherProfile.count(),
    db.studentProfile.count(),
    db.classRepresentative.count({ where: { revokedAt: null } }),
    db.batch.count(),
    db.semester.count(),
    db.course.count(),
    db.courseOffering.count(),
    db.enrollment.count(),
    db.room.count(),
    db.systemSetting.count(),
    db.user.count({ where: { status: 'ACTIVE' } }),
  ]);
  return {
    departments: departmentCount,
    users,
    teachers: teacherCount,
    students,
    classRepresentatives,
    batches: batchCount,
    semesters,
    courses: courseCount,
    offerings,
    enrollments,
    rooms: roomCount,
    settings: settingCount,
    activeAccounts,
  };
}
