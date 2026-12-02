import type { Role } from '@damp/shared';
import type { UserStatus } from '../generated/prisma/client';
import { hashPassword } from '../lib/password';
import { prisma } from '../lib/prisma';

/** Password used by every test account created through `createUser`. */
export const TEST_PASSWORD = 'correct-horse-battery-7';

let cachedHash: Promise<string> | undefined;
let counter = 0;
let sessionCounter = 0;

/** A distinct admission session for each test batch (one batch per session per department). */
export function uniqueSession(): string {
  const first = 1950 + (++sessionCounter % 70);
  return `${first}-${String((first + 1) % 100).padStart(2, '0')}`;
}

interface CreateUserOptions {
  email?: string;
  fullName?: string;
  status?: UserStatus;
  roles?: Role[];
}

/** Creates an account. ACTIVE and SUSPENDED accounts get TEST_PASSWORD; PENDING ones have none. */
export async function createUser(options: CreateUserOptions = {}) {
  const n = ++counter;
  const status = options.status ?? 'ACTIVE';
  cachedHash ??= hashPassword(TEST_PASSWORD);

  const user = await prisma.user.create({
    data: {
      email: options.email ?? `person${n}@test.example`,
      fullName: options.fullName ?? `Test Person ${n}`,
      status,
      passwordHash: status === 'PENDING' ? null : await cachedHash,
      activatedAt: status === 'PENDING' ? null : new Date(),
      roles: { create: (options.roles ?? ['STUDENT']).map((role) => ({ role })) },
    },
  });
  // Test accounts always have an e-mail; narrow the type for convenience.
  return { ...user, email: user.email! };
}

/** Creates a student account with a profile in a fresh batch. */
export async function createStudent(options: CreateUserOptions & { registrationNo?: string } = {}) {
  const user = await createUser({ ...options, roles: ['STUDENT'] });
  const department = await prisma.department.upsert({
    where: { code: 'CSE' },
    update: {},
    create: { code: 'CSE', name: 'Computer Science and Engineering' },
  });
  const batch = await prisma.batch.create({
    data: {
      departmentId: department.id,
      name: `Batch ${++counter}`,
      admissionSession: uniqueSession(),
    },
  });
  const profile = await prisma.studentProfile.create({
    data: {
      userId: user.id,
      batchId: batch.id,
      registrationNo: options.registrationNo ?? `2021331${String(++counter).padStart(3, '0')}`,
    },
  });
  return { user, profile, batch };
}
