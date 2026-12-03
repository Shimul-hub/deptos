// Creates an administrator and prints a link to choose the password:
//
//   npm run admin:create -- --email you@example.com --name "Your Name"
//
// This is how the first administrator of a new installation is made. If the
// e-mail already belongs to a teacher, that teacher is given the role instead.
import { emailSchema, fullNameSchema } from '@damp/shared';
import { recordAudit } from '../lib/audit';
import { prisma } from '../lib/prisma';
import { issueActivationLink } from '../modules/auth/auth.service';

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

async function main() {
  const email = emailSchema.safeParse(argument('email') ?? '');
  const fullName = fullNameSchema.safeParse(argument('name') ?? '');
  if (!email.success || !fullName.success) {
    console.error('Usage: npm run admin:create -- --email you@example.com --name "Your Name"');
    process.exit(1);
  }

  const existing = await prisma.user.findUnique({
    where: { email: email.data },
    select: {
      id: true,
      fullName: true,
      status: true,
      roles: { select: { role: true } },
      studentProfile: { select: { id: true } },
    },
  });

  let userId: string;
  if (existing) {
    if (existing.studentProfile) {
      console.error(`${email.data} belongs to a student; a student cannot be an administrator.`);
      process.exit(1);
    }
    userId = existing.id;
    if (existing.roles.some((r) => r.role === 'ADMIN')) {
      console.log(`${existing.fullName} is already an administrator.`);
    } else {
      await prisma.$transaction(async (tx) => {
        await tx.userRole.create({ data: { userId, role: 'ADMIN' } });
        await recordAudit(tx, {
          action: 'role.admin_granted',
          entityType: 'User',
          entityId: userId,
          summary: `Made ${existing.fullName} an administrator from the command line.`,
        });
      });
      console.log(`${existing.fullName} is now an administrator.`);
    }
    if (existing.status !== 'PENDING') return;
  } else {
    userId = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: email.data,
          fullName: fullName.data,
          roles: { create: [{ role: 'ADMIN' }] },
        },
      });
      await recordAudit(tx, {
        action: 'user.created',
        entityType: 'User',
        entityId: user.id,
        summary: `Added administrator ${fullName.data} from the command line.`,
      });
      return user.id;
    });
    console.log(`Created administrator ${fullName.data} <${email.data}>.`);
  }

  const { link, expiresAt } = await issueActivationLink(userId, null);
  console.log('\nOpen this link in the browser to choose the password:');
  console.log(`  ${link}`);
  console.log(`It works once and expires on ${expiresAt.toLocaleString()}.`);
}

main()
  .catch((error) => {
    console.error('Could not create the administrator:', error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
