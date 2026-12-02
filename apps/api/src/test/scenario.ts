import type { Role } from '@damp/shared';
import { createActor, type Actor } from '../lib/permissions/actor';
import { prisma } from '../lib/prisma';
import { createUser, uniqueSession } from './factories';

let counter = 0;
const next = () => ++counter;

export interface ScenarioPerson {
  userId: string;
  email: string;
  studentProfileId: string | null;
  teacherProfileId: string | null;
  roles: Role[];
  actor: Actor;
}

function person(
  user: { id: string; email: string },
  roles: Role[],
  profile: { studentProfileId?: string; teacherProfileId?: string } = {},
): ScenarioPerson {
  const studentProfileId = profile.studentProfileId ?? null;
  const teacherProfileId = profile.teacherProfileId ?? null;
  return {
    userId: user.id,
    email: user.email,
    roles,
    studentProfileId,
    teacherProfileId,
    actor: createActor({
      userId: user.id,
      sessionId: 'test-session',
      roles,
      studentProfileId,
      teacherProfileId,
    }),
  };
}

/**
 * A small department used by permission and profile tests:
 *
 *   Batch 1 ── active semester ── offering X (taught by teacherA)
 *     student       enrolled in X
 *     cr            enrolled in X, Class Representative of batch 1
 *     withdrawn     in batch 1, withdrew from X
 *   Batch 2 ── active semester ── offering Y (taught by teacherB)
 *     otherStudent  enrolled in Y
 *   admin           administrator only
 */
export async function createScenario() {
  const department = await prisma.department.upsert({
    where: { code: 'CSE' },
    update: {},
    create: { code: 'CSE', name: 'Computer Science and Engineering' },
  });

  async function makeBatchWithOffering(label: string) {
    const batch = await prisma.batch.create({
      data: {
        departmentId: department.id,
        name: `${label} ${next()}`,
        admissionSession: uniqueSession(),
      },
    });
    const semester = await prisma.semester.create({
      data: {
        batchId: batch.id,
        yearLevel: 3,
        term: 2,
        academicSession: '2023-24',
        startDate: new Date('2026-07-05'),
        endDate: new Date('2026-12-24'),
        status: 'ACTIVE',
      },
    });
    const course = await prisma.course.create({
      data: {
        departmentId: department.id,
        code: `CSE ${300 + next()}`,
        title: `Course of ${label}`,
        credits: 3,
      },
    });
    const offering = await prisma.courseOffering.create({
      data: { courseId: course.id, semesterId: semester.id, credits: 3 },
    });
    return { batch, semester, course, offering };
  }

  async function makeTeacher(offeringId: string, roles: Role[] = ['TEACHER']) {
    const user = await createUser({ roles });
    const profile = await prisma.teacherProfile.create({
      data: { userId: user.id, departmentId: department.id, designation: 'Lecturer' },
    });
    await prisma.offeringTeacher.create({ data: { offeringId, teacherId: profile.id } });
    return person(user, roles, { teacherProfileId: profile.id });
  }

  async function makeStudent(
    batchId: string,
    offeringId: string,
    options: { withdrawn?: boolean; cr?: boolean } = {},
  ) {
    const user = await createUser({ roles: ['STUDENT'] });
    const profile = await prisma.studentProfile.create({
      data: {
        userId: user.id,
        batchId,
        registrationNo: `2021331${String(next()).padStart(3, '0')}`,
      },
    });
    await prisma.enrollment.create({
      data: {
        offeringId,
        studentId: profile.id,
        ...(options.withdrawn ? { status: 'WITHDRAWN', withdrawnAt: new Date() } : {}),
      },
    });
    if (options.cr) {
      await prisma.classRepresentative.create({ data: { studentId: profile.id, batchId } });
    }
    return person(user, ['STUDENT'], { studentProfileId: profile.id });
  }

  const one = await makeBatchWithOffering('Batch One');
  const two = await makeBatchWithOffering('Batch Two');

  const admin = person(await createUser({ roles: ['ADMIN'] }), ['ADMIN']);
  const teacherA = await makeTeacher(one.offering.id);
  const teacherB = await makeTeacher(two.offering.id);
  const student = await makeStudent(one.batch.id, one.offering.id);
  const cr = await makeStudent(one.batch.id, one.offering.id, { cr: true });
  const withdrawn = await makeStudent(one.batch.id, one.offering.id, { withdrawn: true });
  const otherStudent = await makeStudent(two.batch.id, two.offering.id);

  return {
    department,
    batchOne: one.batch,
    batchTwo: two.batch,
    offeringX: one.offering,
    offeringY: two.offering,
    courseX: one.course,
    people: { admin, teacherA, teacherB, student, cr, withdrawn, otherStudent },
  };
}

export type Scenario = Awaited<ReturnType<typeof createScenario>>;
