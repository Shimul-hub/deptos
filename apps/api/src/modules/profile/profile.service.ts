import type { Profile, Role } from '@damp/shared';
import { recordAudit, type AuditEntry } from '../../lib/audit';
import { AppError } from '../../lib/errors';
import type { Actor } from '../../lib/permissions/actor';
import { prisma } from '../../lib/prisma';

const semesterCode = (s: { yearLevel: number; term: number }) => `${s.yearLevel}-${s.term}`;

/**
 * Builds the profile of `targetUserId` as `viewer` is allowed to see it
 * (PRD sections 38 and 39: "Sensitive information should only be visible
 * to authorized users").
 *
 *   - Everyone signed in can see a teacher's professional details.
 *   - A student's details are visible to the student, to administrators and
 *     to teachers of a course the student is enrolled in.
 *   - Phone numbers are visible to the person themself and administrators.
 */
export async function getProfile(viewer: Actor, targetUserId: string): Promise<Profile> {
  const user = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: {
      id: true,
      fullName: true,
      email: true,
      phone: true,
      roles: { select: { role: true }, orderBy: { role: 'asc' } },
      studentProfile: {
        select: {
          id: true,
          registrationNo: true,
          classRoll: true,
          status: true,
          batchId: true,
          batch: {
            select: {
              id: true,
              name: true,
              admissionSession: true,
              semesters: {
                where: { status: 'ACTIVE' },
                select: { id: true, yearLevel: true, term: true, academicSession: true },
              },
            },
          },
          crTerms: { where: { revokedAt: null }, select: { batchId: true } },
          enrollments: {
            where: { status: 'ENROLLED', offering: { semester: { status: 'ACTIVE' } } },
            orderBy: { offering: { course: { code: 'asc' } } },
            select: {
              type: true,
              offering: {
                select: {
                  id: true,
                  credits: true,
                  course: { select: { code: true, title: true, type: true } },
                  teachers: {
                    orderBy: { isPrimary: 'desc' },
                    select: { teacher: { select: { user: { select: { fullName: true } } } } },
                  },
                },
              },
            },
          },
        },
      },
      teacherProfile: {
        select: {
          id: true,
          designation: true,
          initials: true,
          department: { select: { code: true, name: true } },
          offerings: {
            where: { offering: { semester: { status: { in: ['ACTIVE', 'UPCOMING'] } } } },
            orderBy: { offering: { course: { code: 'asc' } } },
            select: {
              offering: {
                select: {
                  id: true,
                  credits: true,
                  course: { select: { code: true, title: true, type: true } },
                  semester: {
                    select: { yearLevel: true, term: true, batch: { select: { name: true } } },
                  },
                  _count: { select: { enrollments: { where: { status: 'ENROLLED' } } } },
                },
              },
            },
          },
        },
      },
    },
  });
  if (!user) throw AppError.notFound('Profile not found.');

  const isSelf = viewer.userId === user.id;
  const fullAccess = isSelf || viewer.isAdmin;
  const student = user.studentProfile;
  const teacher = user.teacherProfile;

  let canSeeStudent = fullAccess;
  if (!canSeeStudent && student && viewer.isTeacher) {
    // A teacher sees students of the courses they teach, past or present.
    const shared = await prisma.enrollment.findFirst({
      where: {
        studentId: student.id,
        offering: { teachers: { some: { teacherId: viewer.teacherProfileId! } } },
      },
      select: { id: true },
    });
    canSeeStudent = shared !== null;
  }
  const canSeeTeacher = teacher !== null;

  if (!fullAccess && !(student && canSeeStudent) && !canSeeTeacher) {
    throw AppError.forbidden('You do not have permission to view this profile.');
  }

  const currentSemester = student?.batch.semesters[0] ?? null;

  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    phone: fullAccess ? user.phone : null,
    roles: user.roles.map((r) => r.role as Role),
    isSelf,
    student:
      student && canSeeStudent
        ? {
            registrationNo: student.registrationNo,
            classRoll: student.classRoll,
            status: student.status,
            batch: {
              id: student.batch.id,
              name: student.batch.name,
              admissionSession: student.batch.admissionSession,
            },
            isClassRepresentative: student.crTerms.some((t) => t.batchId === student.batchId),
            currentSemester: currentSemester && {
              id: currentSemester.id,
              code: semesterCode(currentSemester),
              academicSession: currentSemester.academicSession,
            },
            courses: student.enrollments.map(({ type, offering }) => ({
              offeringId: offering.id,
              code: offering.course.code,
              title: offering.course.title,
              credits: Number(offering.credits),
              type: offering.course.type,
              teachers: offering.teachers.map((t) => t.teacher.user.fullName),
              isRetake: type === 'RETAKE',
            })),
          }
        : null,
    teacher: teacher
      ? {
          designation: teacher.designation,
          initials: teacher.initials,
          department: teacher.department,
          courses: teacher.offerings.map(({ offering }) => ({
            offeringId: offering.id,
            code: offering.course.code,
            title: offering.course.title,
            credits: Number(offering.credits),
            type: offering.course.type,
            batchName: offering.semester.batch.name,
            semesterCode: semesterCode(offering.semester),
            studentCount: offering._count.enrollments,
          })),
        }
      : null,
  };
}

/** People may change only their own contact phone; official details belong to the department. */
export async function updateOwnPhone(
  actor: Actor,
  phone: string | null,
  audit: Pick<AuditEntry, 'actorId' | 'actorRole' | 'requestId' | 'ipAddress'>,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const before = await tx.user.findUniqueOrThrow({
      where: { id: actor.userId },
      select: { phone: true, fullName: true },
    });
    if (before.phone === phone) return;

    await tx.user.update({ where: { id: actor.userId }, data: { phone } });
    await recordAudit(tx, {
      ...audit,
      action: 'profile.phone_updated',
      entityType: 'User',
      entityId: actor.userId,
      summary: `${before.fullName} ${phone ? 'updated' : 'removed'} their phone number.`,
      before: { phone: before.phone },
      after: { phone },
    });
  });
}
