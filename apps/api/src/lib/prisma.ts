import { PrismaPg } from '@prisma/adapter-pg';
import { env } from '../config/env';
import { PrismaClient } from '../generated/prisma/client';

const adapter = new PrismaPg({ connectionString: env.DATABASE_URL });

/** The single database client for the whole API process. */
export const prisma = new PrismaClient({ adapter });
