import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../lib/prisma';
import { resetDatabase } from '../test/db';
import { verifyPassword } from '../lib/password';
import { batches, courses, demoAccounts, rooms, teachers } from './data';
import { seedDatabase, type SeedSummary } from './seed';

let first: SeedSummary;

beforeAll(async () => {
  await resetDatabase();
  first = await seedDatabase(prisma);
}, 60_000);

afterAll(async () => {
  await prisma.$disconnect();
});

describe('seed data', () => {
  it('creates the whole sample department', () => {
    const expectedStudents = batches.reduce((sum, b) => sum + b.studentCount, 0);
    expect(first.students).toBe(expectedStudents);
    expect(first.teachers).toBe(teachers.length);
    expect(first.users).toBe(expectedStudents + teachers.length + 1);
    expect(first.courses).toBe(courses.length);
    expect(first.rooms).toBe(rooms.length);
    expect(first.batches).toBe(batches.length);
    expect(first.classRepresentatives).toBe(batches.reduce((sum, b) => sum + b.crRolls.length, 0));
  });

  it('does not duplicate anything when run again', async () => {
    const second = await seedDatabase(prisma);
    expect(second).toEqual(first);
  }, 60_000);

  it('does not overwrite changes made after the first run', async () => {
    const room = await prisma.room.update({ where: { code: '603' }, data: { capacity: 99 } });
    const user = await prisma.user.findFirstOrThrow({
      where: { roles: { some: { role: 'ADMIN' } } },
    });
    await prisma.user.update({ where: { id: user.id }, data: { fullName: 'Renamed Person' } });

    await seedDatabase(prisma);

    expect((await prisma.room.findUniqueOrThrow({ where: { id: room.id } })).capacity).toBe(99);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).fullName).toBe(
      'Renamed Person',
    );
  }, 60_000);

  it('gives every offering exactly one primary teacher', async () => {
    const offerings = await prisma.courseOffering.findMany({ include: { teachers: true } });
    expect(offerings.length).toBeGreaterThan(0);
    for (const offering of offerings) {
      expect(offering.teachers.filter((t) => t.isPrimary)).toHaveLength(1);
    }
  });

  it('enrols every student of a batch in each offering of its active semester', async () => {
    const semester = await prisma.semester.findFirstOrThrow({
      where: { status: 'ACTIVE', batch: { name: 'CSE 2021' } },
      include: { offerings: { include: { _count: { select: { enrollments: true } } } } },
    });
    expect(semester.offerings).toHaveLength(6);
    for (const offering of semester.offerings) {
      expect(offering._count.enrollments).toBe(30);
    }
  });

  it('includes retake students from an earlier batch', async () => {
    const retakes = await prisma.enrollment.findMany({
      where: { type: 'RETAKE' },
      include: { student: { include: { batch: true } }, offering: { include: { course: true } } },
    });
    expect(retakes).toHaveLength(2);
    for (const retake of retakes) {
      expect(retake.student.batch.name).toBe('CSE 2021');
      expect(retake.offering.course.code).toBe('CSE 220');
    }
  });

  it('has exactly one active semester per batch', async () => {
    const active = await prisma.semester.groupBy({
      by: ['batchId'],
      where: { status: 'ACTIVE' },
      _count: true,
    });
    expect(active).toHaveLength(batches.length);
    expect(active.every((row) => row._count === 1)).toBe(true);
  });

  it('gives teachers both roles only when they are administrators', async () => {
    const admins = await prisma.user.findMany({
      where: { roles: { some: { role: 'ADMIN' } } },
      include: { roles: true },
    });
    expect(admins).toHaveLength(2);
    const head = admins.find((a) => a.fullName === 'Dr. Farhana Rahman');
    expect(head?.roles.map((r) => r.role).sort()).toEqual(['ADMIN', 'TEACHER']);
  });

  it('activates the demo accounts once and never overwrites a changed password', async () => {
    expect(first.activeAccounts).toBe(0);

    const summary = await seedDatabase(prisma, { demoPassword: 'first-demo-password-1' });
    expect(summary.activeAccounts).toBe(demoAccounts.length);

    await seedDatabase(prisma, { demoPassword: 'second-demo-password-2' });
    const demo = await prisma.user.findUniqueOrThrow({ where: { email: demoAccounts[0]!.email } });
    expect(await verifyPassword(demo.passwordHash!, 'first-demo-password-1')).toBe(true);
    expect(await verifyPassword(demo.passwordHash!, 'second-demo-password-2')).toBe(false);
  }, 60_000);

  it('refuses a weak demo password', async () => {
    await expect(seedDatabase(prisma, { demoPassword: 'password' })).rejects.toThrow(
      /SEED_DEMO_PASSWORD/,
    );
  }, 60_000);
});
