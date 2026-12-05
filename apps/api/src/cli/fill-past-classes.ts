// Fills in the classes of days already past for every current semester, from
// its start date to yesterday, as the weekly routine has them:
//
//   npm run routine:fill-past
//
// For a routine loaded part-way through a running semester, so the routine,
// and later attendance, have every class day. Days that already have a record
// are left as they are, so running it twice changes nothing.
import { semesterCode } from '@damp/shared';
import { recordAudit, type AuditActor } from '../lib/audit';
import { prisma } from '../lib/prisma';
import { fillPastSessions } from '../modules/routine/routine.service';

const AUDIT: AuditActor = {
  actorId: null,
  actorRole: 'SYSTEM',
  requestId: 'cli:routine-fill-past',
  ipAddress: null,
};

async function main() {
  const semesters = await prisma.semester.findMany({
    where: { status: { in: ['UPCOMING', 'ACTIVE'] }, startDate: { not: null } },
    include: { batch: { select: { name: true } } },
    orderBy: [{ batch: { name: 'asc' } }],
  });
  let total = 0;
  for (const semester of semesters) {
    const name = `${semester.batch.name} ${semesterCode(semester.yearLevel, semester.term).replace('-', '/')}`;
    const created = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('damp.routine'))`;
      const count = await fillPastSessions(tx, semester.id);
      if (count > 0) {
        await recordAudit(tx, {
          ...AUDIT,
          action: 'routine.past_filled',
          entityType: 'Semester',
          entityId: semester.id,
          semesterId: semester.id,
          batchId: semester.batchId,
          summary: `Filled in ${count} past classes of ${name} from the weekly routine.`,
          after: { classes: count },
        });
      }
      return count;
    });
    if (created > 0) console.log(`  ${name}: ${created} classes`);
    total += created;
  }
  console.log(`Filled in ${total} past classes.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
