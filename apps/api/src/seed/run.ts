// Command-line entry point: `npm run db:seed`.
import { env, isProduction } from '../config/env';
import { prisma } from '../lib/prisma';
import { seedDatabase } from './seed';

async function main() {
  if (isProduction && process.env.ALLOW_PRODUCTION_SEED !== 'yes') {
    console.error('Refusing to load sample data into a production database.');
    process.exit(1);
  }

  const target = new URL(env.DATABASE_URL);
  console.log(`Seeding database "${target.pathname.slice(1)}" on ${target.host}...`);

  const startedAt = Date.now();
  const demoPassword = process.env.SEED_DEMO_PASSWORD || undefined;
  const summary = await seedDatabase(prisma, { demoPassword });

  console.log(`Done in ${((Date.now() - startedAt) / 1000).toFixed(1)}s. The database now holds:`);
  console.table(summary);
  console.log(
    demoPassword
      ? 'Demo accounts use the SEED_DEMO_PASSWORD from .env (listed in the README).'
      : 'SEED_DEMO_PASSWORD is not set, so no demo account was activated.',
  );
}

main()
  .catch((error) => {
    console.error('Seeding failed:', error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
