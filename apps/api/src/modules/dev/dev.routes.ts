// Helpers for local development only. This router is never mounted in
// production (see app.ts): the outbox below shows activation and reset links.
import { Router } from 'express';
import type { DatabaseSummary, DevOutbox } from '@damp/shared';
import { outbox } from '../../lib/mailer';
import { prisma } from '../../lib/prisma';

export const devRouter = Router();

devRouter.get('/database-summary', async (_req, res) => {
  const [
    users,
    admins,
    teachers,
    students,
    classRepresentatives,
    batches,
    courses,
    offerings,
    enrollments,
    rooms,
    auditEntries,
    semesters,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.userRole.count({ where: { role: 'ADMIN' } }),
    prisma.teacherProfile.count(),
    prisma.studentProfile.count(),
    prisma.classRepresentative.count({ where: { revokedAt: null } }),
    prisma.batch.count(),
    prisma.course.count(),
    prisma.courseOffering.count(),
    prisma.enrollment.count(),
    prisma.room.count(),
    prisma.auditLog.count(),
    prisma.semester.findMany({
      orderBy: [{ startDate: 'desc' }, { yearLevel: 'desc' }],
      include: {
        batch: { select: { name: true, _count: { select: { students: true } } } },
        _count: { select: { offerings: true } },
      },
    }),
  ]);

  const body: DatabaseSummary = {
    counts: [
      { label: 'Users', count: users },
      { label: 'Administrators', count: admins },
      { label: 'Teachers', count: teachers },
      { label: 'Students', count: students },
      { label: 'Class representatives', count: classRepresentatives },
      { label: 'Batches', count: batches },
      { label: 'Courses', count: courses },
      { label: 'Course offerings', count: offerings },
      { label: 'Enrolments', count: enrollments },
      { label: 'Rooms', count: rooms },
      { label: 'Audit entries', count: auditEntries },
    ],
    semesters: semesters.map((semester) => ({
      batch: semester.batch.name,
      code: `${semester.yearLevel}-${semester.term}`,
      academicSession: semester.academicSession,
      status: semester.status,
      offerings: semester._count.offerings,
      students: semester.batch._count.students,
    })),
  };
  res.json(body);
});

/** E-mails the system would have sent. In development nothing leaves the machine. */
devRouter.get('/outbox', (_req, res) => {
  const body: DevOutbox = {
    messages: outbox.list().map((message) => ({
      id: message.id,
      to: message.to,
      subject: message.subject,
      text: message.text,
      link: message.link ?? null,
      sentAt: message.sentAt.toISOString(),
    })),
  };
  res.json(body);
});
