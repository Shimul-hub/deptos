import type { Role } from '@damp/shared';
import type { AuthContext } from '../../types/express';
import { prisma } from '../prisma';

/**
 * The person making a request, together with questions about how they relate
 * to a course offering or a batch. Answers come from the database and are
 * remembered for the length of one request.
 */
export interface Actor {
  readonly userId: string;
  readonly roles: readonly Role[];
  readonly studentProfileId: string | null;
  readonly teacherProfileId: string | null;
  readonly isAdmin: boolean;
  readonly isTeacher: boolean;
  readonly isStudent: boolean;
  /** Label stored in the audit log for what this person acted as. */
  readonly auditRole: string;

  teachesOffering(offeringId: string): Promise<boolean>;
  isEnrolledIn(offeringId: string): Promise<boolean>;
  isCrOfBatch(batchId: string): Promise<boolean>;
  isStudentOfBatch(batchId: string): Promise<boolean>;
  /** The batch an offering belongs to (through its semester), or null if it does not exist. */
  batchOfOffering(offeringId: string): Promise<string | null>;
  isCrForOffering(offeringId: string): Promise<boolean>;
}

export function createActor(auth: AuthContext): Actor {
  const cache = new Map<string, Promise<unknown>>();
  const remember = <T>(key: string, load: () => Promise<T>): Promise<T> => {
    let pending = cache.get(key) as Promise<T> | undefined;
    if (!pending) {
      pending = load();
      cache.set(key, pending);
    }
    return pending;
  };

  const isAdmin = auth.roles.includes('ADMIN');
  const isTeacher = auth.roles.includes('TEACHER') && auth.teacherProfileId !== null;
  const isStudent = auth.roles.includes('STUDENT') && auth.studentProfileId !== null;

  const actor: Actor = {
    userId: auth.userId,
    roles: auth.roles,
    studentProfileId: auth.studentProfileId,
    teacherProfileId: auth.teacherProfileId,
    isAdmin,
    isTeacher,
    isStudent,
    auditRole: isAdmin ? 'ADMIN' : isTeacher ? 'TEACHER' : isStudent ? 'STUDENT' : 'USER',

    teachesOffering: (offeringId) =>
      remember(`teaches:${offeringId}`, async () => {
        if (!isTeacher) return false;
        const row = await prisma.offeringTeacher.findUnique({
          where: {
            offeringId_teacherId: { offeringId, teacherId: auth.teacherProfileId! },
          },
          select: { offeringId: true },
        });
        return row !== null;
      }),

    isEnrolledIn: (offeringId) =>
      remember(`enrolled:${offeringId}`, async () => {
        if (!isStudent) return false;
        const row = await prisma.enrollment.findUnique({
          where: { offeringId_studentId: { offeringId, studentId: auth.studentProfileId! } },
          select: { status: true },
        });
        return row?.status === 'ENROLLED';
      }),

    isCrOfBatch: (batchId) =>
      remember(`cr:${batchId}`, async () => {
        if (!isStudent) return false;
        const row = await prisma.classRepresentative.findFirst({
          where: { studentId: auth.studentProfileId!, batchId, revokedAt: null },
          select: { id: true },
        });
        return row !== null;
      }),

    isStudentOfBatch: (batchId) =>
      remember(`member:${batchId}`, async () => {
        if (!isStudent) return false;
        const row = await prisma.studentProfile.findUnique({
          where: { id: auth.studentProfileId! },
          select: { batchId: true, status: true },
        });
        return row?.batchId === batchId && row.status === 'ACTIVE';
      }),

    batchOfOffering: (offeringId) =>
      remember(`batchOf:${offeringId}`, async () => {
        const row = await prisma.courseOffering.findUnique({
          where: { id: offeringId },
          select: { semester: { select: { batchId: true } } },
        });
        return row?.semester.batchId ?? null;
      }),

    isCrForOffering: async (offeringId) => {
      if (!isStudent) return false;
      const batchId = await actor.batchOfOffering(offeringId);
      return batchId !== null && actor.isCrOfBatch(batchId);
    },
  };

  return actor;
}
