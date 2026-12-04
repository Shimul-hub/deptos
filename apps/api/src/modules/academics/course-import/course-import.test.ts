import ExcelJS from 'exceljs';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { courseImportResultSchema, type CourseImportResult } from '@damp/shared';
import { createApp } from '../../../app';
import { prisma } from '../../../lib/prisma';
import { resetDatabase } from '../../../test/db';
import { TEST_PASSWORD } from '../../../test/factories';
import { createScenario, type Scenario } from '../../../test/scenario';
import { parseSemesterLabel } from './parse-distribution';

const app = createApp();
let scenario: Scenario;

beforeEach(async () => {
  await resetDatabase();
  scenario = await createScenario();
  await prisma.systemSetting.create({ data: { key: 'department.home', value: 'CSE' } });
  await prisma.teacherProfile.update({
    where: { id: scenario.people.teacherA.teacherProfileId! },
    data: { initials: 'MHM' },
  });
}, 60_000);

afterAll(async () => {
  await prisma.$disconnect();
});

type Cell = string | number | boolean | null;

/** Laid out like the department's Courses.xlsx. */
const distribution: Cell[][] = [
  ['Department of CSE, SUST', 'Department of CSE, SUST', null, null, null, null, null, null],
  ['Major Course Distribution List, January-June 2026'],
  ['Sem./ Session', 'Course', 'Title', 'Hrs', 'Cr', null, null, null],
  ['1/1(2025-26)', 'CSE 06131133', 'Structured Programming Language', '3+0', 3, 'MHM', 'MAC', true],
  [null, 'CSE 06131134', 'Structured Programming Language Lab', '0+6', 3, 'MHM', 'MAC', true],
  [null, 'EEE 07131109D', 'Electrical Circuits', '3+0', 3, null, null, true],
  [null, null, null, null, null, null, null, false],
  ['3/2(2099-00)', 'CSE 0610 3250', 'Project Work III', '0+6', 3, 'MM', null, false],
  [null, 'CSE 0619 3293', 'Machine Learning', '3+0', 'three', 'MSR', null, true],
  [null, 'CSE 0619 3293', 'Machine Learning', '3+0', 3, 'MSR', null, true],
  [null, 'not a code', 'Broken', '3+0', 3, null, null, true],
  [],
  ['Non-Major Course Distribution', 'Non-Major Course Distribution'],
  ['Semester/ Session', 'Course', 'Title', 'Hrs', 'Cr'],
  ['1/1 (2025-26)'],
  ['EEE', 'CSE 00111103E', 'Introduction to Computer Language', '2+0', 2, 'MHM', null],
  [null, 'CSE 00111104E', 'Introduction to Computer Language Lab', '0+4', 2, 'MHM', null],
  ['PHY', 'CSE06131106N', 'Python Programming Lab', '0+6', 3, 'MER', null],
  [],
  ['Masters Course Distribution List, July-December 2024 (M/1, M/2)'],
  ['Sem./ Session', 'Course', 'Title', 'Hrs', 'Cr', 'IT', 'ET'],
  ['M1 (2024-25)', null, 'Distributed Systems', '4+0', 4, 'MRS', null],
];

async function workbook(rows: Cell[][]): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Sheet1');
  for (const row of rows) sheet.addRow(row);
  return Buffer.from(await book.xlsx.writeBuffer());
}

async function adminAgent() {
  const agent = request.agent(app);
  await agent
    .post('/api/auth/login')
    .send({ email: scenario.people.admin.email, password: TEST_PASSWORD });
  return agent;
}

async function upload(fields: Record<string, string>, rows = distribution) {
  const agent = await adminAgent();
  let call = agent.post('/api/admin/course-imports');
  for (const [key, value] of Object.entries(fields)) call = call.field(key, value);
  return call.attach('file', await workbook(rows), 'Courses.xlsx');
}

const parse = (response: request.Response): CourseImportResult =>
  courseImportResultSchema.parse(response.body);

describe('semester labels', () => {
  it('reads the ways they are written', () => {
    expect(parseSemesterLabel('1/1(2025-26)')).toEqual({
      yearLevel: 1,
      term: 1,
      session: '2025-26',
      section: '',
    });
    expect(parseSemesterLabel('3/2 (2022-2023) A')).toEqual({
      yearLevel: 3,
      term: 2,
      session: '2022-23',
      section: 'A',
    });
    expect(parseSemesterLabel('M1 (2024-25)')).toBeNull();
    expect(parseSemesterLabel('5/1 (2024-25)')).toBeNull();
    expect(parseSemesterLabel('2/1 (2024-26)')).toBeNull();
  });
});

describe('course distribution import', () => {
  it('previews everything it would create, and saves nothing', async () => {
    const before = await prisma.course.count();
    const response = await upload({ mode: 'preview' });
    expect(response.status).toBe(200);
    const result = parse(response);

    expect(result.counts).toMatchObject({
      rows: 10,
      offeringsCreate: 8,
      skip: 2,
      coursesCreate: 8,
    });
    expect(result.newDepartments).toEqual(['EEE', 'PHY']);
    expect(result.newBatches.map((b) => b.name).sort()).toEqual([
      'CSE 2025',
      'CSE 2099',
      'EEE 2025',
      'PHY 2025',
    ]);
    expect(result.newTeachers).toEqual(['MAC', 'MER', 'MM', 'MSR']);
    expect(result.notes[0]).toMatch(/Masters part of the sheet \(from row 20\) was left out/);

    const byRow = new Map(result.rows.map((r) => [r.rowNumber, r]));
    expect(byRow.get(4)).toMatchObject({
      action: 'CREATE',
      semester: '1/1 (2025-26)',
      audience: 'CSE',
      code: 'CSE 0613 1133',
      teachers: ['MHM', 'MAC'],
    });
    // A course from another department taught to CSE students.
    expect(byRow.get(6)).toMatchObject({ audience: 'CSE', code: 'EEE 0713 1109D', teachers: [] });
    // Non-major courses: the department code in the first column carries down.
    expect(byRow.get(17)).toMatchObject({ audience: 'EEE', code: 'CSE 0011 1104E' });
    expect(byRow.get(18)).toMatchObject({ audience: 'PHY', code: 'CSE 0613 1106N' });

    expect(byRow.get(9)?.errors.join(' ')).toMatch(/Credits "three" are not a number/);
    expect(byRow.get(10)?.action).toBe('CREATE');
    expect(byRow.get(11)?.errors.join(' ')).toMatch(/"not a code" is not a course code/);

    expect(await prisma.course.count()).toBe(before);
    expect(await prisma.auditLog.count()).toBe(0);
  });

  it('creates courses, batches, semesters, offerings and placeholder teachers', async () => {
    const response = await upload({
      mode: 'commit',
      startDate: '2026-01-04',
      endDate: '2026-06-18',
      activate: 'true',
    });
    expect(response.status).toBe(200);

    const spl = await prisma.course.findUniqueOrThrow({
      where: { code: 'CSE 0613 1134' },
      include: { department: true },
    });
    expect(spl).toMatchObject({
      title: 'Structured Programming Language Lab',
      type: 'LAB',
      yearLevel: 1,
      term: 1,
    });
    expect(Number(spl.labHours)).toBe(6);
    expect(spl.department.code).toBe('CSE');
    const project = await prisma.course.findUniqueOrThrow({ where: { code: 'CSE 0610 3250' } });
    expect(project.type).toBe('PROJECT');
    const eee = await prisma.course.findUniqueOrThrow({
      where: { code: 'EEE 0713 1109D' },
      include: { department: true },
    });
    expect(eee.department.code).toBe('EEE');

    const batch = await prisma.batch.findFirstOrThrow({
      where: { name: 'CSE 2025' },
      include: {
        semesters: {
          include: {
            offerings: { include: { course: true, teachers: { include: { teacher: true } } } },
          },
        },
      },
    });
    expect(batch.admissionSession).toBe('2025-26');
    const semester = batch.semesters[0]!;
    expect(semester).toMatchObject({
      yearLevel: 1,
      term: 1,
      status: 'ACTIVE',
      academicSession: '2025-26',
    });
    expect(semester.startDate?.toISOString().slice(0, 10)).toBe('2026-01-04');

    const theory = semester.offerings.find((o) => o.course.code === 'CSE 0613 1133')!;
    const teachers = theory.teachers
      .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary))
      .map((t) => [t.teacher.initials, t.isPrimary]);
    expect(teachers).toEqual([
      ['MHM', true],
      ['MAC', false],
    ]);
    // MHM already existed, so it was reused rather than duplicated.
    expect(await prisma.teacherProfile.count({ where: { initials: 'MHM' } })).toBe(1);

    const placeholder = await prisma.teacherProfile.findUniqueOrThrow({
      where: { initials: 'MAC' },
      include: { user: { include: { roles: true } } },
    });
    expect(placeholder.user).toMatchObject({ fullName: 'MAC', email: null, status: 'PENDING' });
    expect(placeholder.user.roles.map((r) => r.role)).toEqual(['TEACHER']);

    const nonMajor = await prisma.batch.findFirstOrThrow({
      where: { name: 'EEE 2025' },
      include: { department: true, semesters: { include: { offerings: true } } },
    });
    expect(nonMajor.department.code).toBe('EEE');
    expect(nonMajor.semesters[0]?.offerings).toHaveLength(2);

    const audit = await prisma.auditLog.findMany({ where: { action: 'course.import' } });
    expect(audit).toHaveLength(1);
  });

  it('changes nothing when the same sheet is imported again', async () => {
    await upload({ mode: 'commit' });
    const counts = [
      await prisma.course.count(),
      await prisma.courseOffering.count(),
      await prisma.user.count(),
    ];

    const again = parse(await upload({ mode: 'commit' }));
    expect(again.counts).toMatchObject({
      offeringsCreate: 0,
      offeringsUpdate: 0,
      offeringsUnchanged: 8,
      coursesCreate: 0,
    });
    expect(again.newBatches).toEqual([]);
    expect([
      await prisma.course.count(),
      await prisma.courseOffering.count(),
      await prisma.user.count(),
    ]).toEqual(counts);
    expect(await prisma.auditLog.count({ where: { action: 'course.import' } })).toBe(1);
  });

  it('updates course details and adds new teachers only when asked', async () => {
    await upload({ mode: 'commit' });
    const changed = distribution.map((row) => [...row]);
    changed[3] = [
      '1/1(2025-26)',
      'CSE 06131133',
      'Structured Programming',
      '3+0',
      4,
      'MHM',
      'MAC',
      true,
    ];
    changed[4] = [
      null,
      'CSE 06131134',
      'Structured Programming Language Lab',
      '0+6',
      3,
      'MHM',
      'SHS',
      true,
    ];

    const without = parse(await upload({ mode: 'preview' }, changed));
    const row4 = without.rows.find((r) => r.rowNumber === 4)!;
    expect(row4.action).toBe('UNCHANGED');
    expect(row4.warnings.join(' ')).toMatch(/Update existing courses/);
    expect(without.rows.find((r) => r.rowNumber === 5)).toMatchObject({
      action: 'UPDATE',
      changes: ['Add teacher SHS'],
    });

    const applied = parse(await upload({ mode: 'commit', updateExisting: 'true' }, changed));
    expect(applied.counts.coursesUpdate).toBe(1);
    const course = await prisma.course.findUniqueOrThrow({ where: { code: 'CSE 0613 1133' } });
    expect(course.title).toBe('Structured Programming');
    expect(Number(course.credits)).toBe(4);
  });

  it('leaves out unknown teachers when told not to create them', async () => {
    const result = parse(await upload({ mode: 'commit', createMissingTeachers: 'false' }));
    expect(result.newTeachers).toEqual([]);
    expect(result.unknownTeachers).toEqual(['MAC', 'MER', 'MM', 'MSR']);
    expect(await prisma.teacherProfile.count({ where: { initials: 'MAC' } })).toBe(0);
    const spl = await prisma.courseOffering.findFirstOrThrow({
      where: { course: { code: 'CSE 0613 1133' } },
      include: { teachers: true },
    });
    expect(spl.teachers).toHaveLength(1);
  });

  it('does not start a second running semester for a batch that already has one', async () => {
    const rows: Cell[][] = [
      ['Sem./ Session', 'Course', 'Title', 'Hrs', 'Cr'],
      [`4/1 (${scenario.batchOne.admissionSession})`, 'CSE 461', 'Computer Security', '3+0', 3],
    ];
    const result = parse(
      await upload(
        { mode: 'commit', startDate: '2027-01-03', endDate: '2027-06-17', activate: 'true' },
        rows,
      ),
    );
    expect(result.newSemesters[0]?.status).toBe('UPCOMING');
    expect(result.rows[0]?.warnings.join(' ')).toMatch(/already has a running semester/);
  });

  it('explains what is wrong with an unsuitable sheet or options', async () => {
    const notADistribution = await upload({ mode: 'preview' }, [
      ['Regi No', 'Name'],
      ['2021331001', 'Someone'],
    ]);
    expect(notADistribution.status).toBe(400);
    expect(notADistribution.body.error.message).toMatch(
      /heading row with "Course", "Title" and "Cr"/,
    );

    const activateWithoutDates = await upload({ mode: 'preview', activate: 'true' });
    expect(activateWithoutDates.status).toBe(400);
  });
});
