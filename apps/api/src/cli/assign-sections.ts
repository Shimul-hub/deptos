// Gives every student without a section the one the department's rule says:
// the last three digits of the registration number, odd → A, even → B.
//
//   npm run students:sections
//
// Sections already on record are never changed.
import { sectionFromRegistration } from '@damp/shared';
import { recordAudit, type AuditActor } from '../lib/audit';
import { prisma } from '../lib/prisma';

const AUDIT: AuditActor = {
  actorId: null,
  actorRole: 'SYSTEM',
  requestId: 'cli:students-sections',
  ipAddress: null,
};

async function main() {
  const students = await prisma.studentProfile.findMany({
    where: { section: null },
    select: { id: true, userId: true, registrationNo: true, batchId: true },
  });
  const counts = { A: 0, B: 0 };
  await prisma.$transaction(
    async (tx) => {
      for (const section of ['A', 'B'] as const) {
        const ids = students
          .filter((s) => sectionFromRegistration(s.registrationNo) === section)
          .map((s) => s.id);
        if (ids.length === 0) continue;
        await tx.studentProfile.updateMany({ where: { id: { in: ids } }, data: { section } });
        counts[section] = ids.length;
      }
      if (students.length > 0) {
        await recordAudit(tx, {
          ...AUDIT,
          action: 'student.sections_assigned',
          entityType: 'StudentProfile',
          entityId: null,
          summary: `Set the section of ${students.length} students from their registration numbers (${counts.A} in A, ${counts.B} in B).`,
          after: counts,
        });
      }
    },
    { timeout: 60_000 },
  );
  console.log(
    `Set the section of ${students.length} students: ${counts.A} in A, ${counts.B} in B.`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
