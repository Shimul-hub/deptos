// Empties the development database and loads either the essentials or the
// sample department:
//
//   npm run db:reset -- --yes            essentials only (for importing real data)
//   npm run db:reset -- --yes --sample   essentials plus the fictional sample department
//
// Everything in the database is deleted. It refuses to run in production
// and refuses to run without --yes.
import { env, isProduction } from '../config/env';
import { prisma } from '../lib/prisma';
import { seedDatabase, seedEssentials } from '../seed/seed';

async function main() {
  const args = new Set(process.argv.slice(2));
  const target = new URL(env.DATABASE_URL);
  const name = target.pathname.slice(1);

  if (isProduction) {
    console.error('Refusing to reset a production database.');
    process.exit(1);
  }
  if (!args.has('--yes')) {
    console.error(`This deletes EVERYTHING in database "${name}" on ${target.host}.`);
    console.error('Run it again with --yes if that is what you want:');
    console.error('  npm run db:reset -- --yes            (empty, ready for real data)');
    console.error('  npm run db:reset -- --yes --sample   (fictional sample department)');
    process.exit(1);
  }

  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  const list = tables.map((t) => `"public"."${t.tablename}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
  console.log(`Emptied ${tables.length} tables in "${name}".`);

  if (args.has('--sample')) {
    await seedDatabase(prisma, { demoPassword: process.env.SEED_DEMO_PASSWORD || undefined });
    console.log('Loaded the sample department. Demo accounts are listed in the README.');
  } else {
    await seedEssentials(prisma);
    console.log('Loaded the essentials (home department and default settings).');
    console.log('Next: create your administrator account:');
    console.log('  npm run admin:create -- --email you@example.com --name "Your Name"');
  }
}

main()
  .catch((error) => {
    console.error('Reset failed:', error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
