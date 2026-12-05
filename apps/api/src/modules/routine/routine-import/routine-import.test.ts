import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../../lib/prisma';
import { resetDatabase } from '../../../test/db';
import { createUser, uniqueSession } from '../../../test/factories';
import type { Table } from '../../admin/import/spreadsheet';
import { parseClock, parseRoutineGrid } from './parse-routine-grid';
import {
  applyRoutinePlan,
  editDistance,
  planBatchRoutine,
  planOtherDepartmentRoutine,
} from './plan-routine-import';

const AUDIT = { actorId: null, actorRole: 'SYSTEM', requestId: 'test', ipAddress: null };

/** A sheet as rows of cells; column A is index 0. */
function table(rows: string[][]): Table {
  return {
    sheetName: 'Sheet1',
    sheetNames: ['Sheet1'],
    rows: rows.map((cells, index) => ({ rowNumber: index + 1, cells })),
  };
}

// Times as Excel sends them, and as people type them.
const HEADER = [
  ['Day/Start', '', '1899-12-30T09:00:00.000Z', '9:45', '10:30', '11:15', '13:45', '2:30 PM'],
  ['Day/End', '', '1899-12-30T09:45:00.000Z', '10:30', '11:15', '12:00', '2:30', '3:15 PM'],
];

describe('reading a routine grid', () => {
  it('reads times written in any common way', () => {
    expect(parseClock('1899-12-30T13:45:00.000Z')).toBe(825);
    expect(parseClock('09.45')).toBe(585);
    expect(parseClock('1:45')).toBe(825);
    expect(parseClock('12:00 PM')).toBe(720);
    expect(parseClock('12:30 am')).toBe(30);
    expect(parseClock('later')).toBeNull();
  });

  it('reads blocks, days and classes, joining a class that runs over several periods', () => {
    const grid = parseRoutineGrid(
      table([
        ...HEADER,
        ['MSR', 'MRS', 'MJI', 'AAM'], // an index row is not a block
        ['1/1 (2025-26) A', '1/1 (2025-26) A'],
        [
          'Sunday',
          'Course',
          'CSE 0613 1133',
          '',
          'CSE 0613 1134',
          'CSE 0613 1134',
          'CSE 0613 1134',
        ],
        ['', 'Room', 'Gallery 2', '', 'Room 304', 'Room 304', 'Room 304'],
        ['', 'Teacher', 'MHM', '', 'MHM', 'MHM', 'MAC'],
        ['Tue', 'Course', 'MAT 0541 1101D', 'MAT 0541 1101D'],
        ['', 'Room', '629', '629'],
        ['', 'Teacher', 'MAT', 'MAT'],
      ]),
    );
    expect(grid.periods).toHaveLength(6);
    expect(grid.blocks.map((b) => b.title)).toEqual(['1/1 (2025-26) A']);
    expect(
      grid.blocks[0]!.classes.map((c) => [c.day, c.startMinute, c.endMinute, c.course, c.teacher]),
    ).toEqual([
      [0, 540, 585, 'CSE 0613 1133', 'MHM'],
      // 10:30–12:00 with MHM; the last period has another teacher, so it is a class of its own.
      [0, 630, 720, 'CSE 0613 1134', 'MHM'],
      [0, 825, 870, 'CSE 0613 1134', 'MAC'],
      [2, 540, 630, 'MAT 0541 1101D', 'MAT'],
    ]);
  });

  it('does not join a class across an empty period', () => {
    const grid = parseRoutineGrid(
      table([
        ...HEADER,
        ['MSR'],
        ['Monday', 'Course', 'CSE 475', '', 'CSE 475'],
        ['', 'Room', 'Gallery 2', '', 'Gallery 2'],
        ['', 'Teacher', 'MSR', '', 'MSR'],
      ]),
    );
    expect(grid.blocks[0]!.classes.map((c) => [c.startMinute, c.endMinute])).toEqual([
      [540, 585],
      [630, 675],
    ]);
  });

  it('refuses a sheet without period times', () => {
    expect(() => parseRoutineGrid(table([['Sunday', 'Course', 'CSE 475']]))).toThrow(/Day\/Start/);
  });

  it('counts a swap of two neighbouring characters as one edit', () => {
    expect(editDistance('ENG 0231 1101D', 'ENG 0231 1011D')).toBe(1);
    expect(editDistance('CSE 475', 'CSE 476')).toBe(1);
    expect(editDistance('CSE 475', 'CSE 475')).toBe(0);
    expect(editDistance('MAT 0541 1011D', 'MAT 0541 2204D')).toBeGreaterThan(1);
  });
});

// ───────────────────────────── Matching against the database ─────────────────────────────

let session: string;
let ids: Record<
  | 'home'
  | 'other'
  | 'mhm'
  | 'mac'
  | 'msi'
  | 'theory'
  | 'lab'
  | 'english'
  | 'nonMajor'
  | 'room'
  | 'gallery',
  string
>;

beforeEach(async () => {
  await resetDatabase();
  await prisma.systemSetting.createMany({
    data: [
      { key: 'department.home', value: 'CSE' },
      { key: 'routine.workingDays', value: ['SUN', 'MON', 'TUE', 'WED', 'THU'] },
      {
        key: 'routine.periods',
        value: [
          { start: '09:00', end: '09:45' },
          { start: '09:45', end: '10:30' },
          { start: '10:30', end: '11:15' },
          { start: '11:15', end: '12:00' },
          { start: '13:45', end: '14:30' },
          { start: '14:30', end: '15:15' },
        ],
      },
    ],
  });
  const cse = await prisma.department.create({ data: { code: 'CSE', name: 'CSE' } });
  const eee = await prisma.department.create({ data: { code: 'EEE', name: 'EEE' } });
  session = uniqueSession();

  async function semesterOf(departmentId: string, name: string) {
    const batch = await prisma.batch.create({
      data: { departmentId, name, admissionSession: session },
    });
    return prisma.semester.create({
      data: { batchId: batch.id, yearLevel: 1, term: 1, academicSession: session },
    });
  }
  async function teacher(initials: string) {
    const user = await createUser({ roles: ['TEACHER'] });
    return prisma.teacherProfile.create({
      data: { userId: user.id, departmentId: cse.id, designation: 'Lecturer', initials },
    });
  }
  async function offering(semesterId: string, code: string, teachers: string[]) {
    const course = await prisma.course.create({
      data: { departmentId: cse.id, code, title: code, credits: 3 },
    });
    return prisma.courseOffering.create({
      data: {
        courseId: course.id,
        semesterId,
        credits: 3,
        teachers: {
          create: teachers.map((teacherId, index) => ({ teacherId, isPrimary: index === 0 })),
        },
      },
    });
  }

  const home = await semesterOf(cse.id, 'CSE 2025');
  const other = await semesterOf(eee.id, 'EEE 2025');
  const mhm = await teacher('MHM');
  const mac = await teacher('MAC');
  const msi = await teacher('MSI');
  const theory = await offering(home.id, 'CSE 0613 1133', [mhm.id, mac.id]);
  const lab = await offering(home.id, 'CSE 0613 1134', [mhm.id, mac.id]);
  const english = await offering(home.id, 'ENG 0231 1101D', []);
  const nonMajor = await offering(other.id, 'CSE 0011 1103E', [msi.id]);
  const room = await prisma.room.create({ data: { code: '304' } });
  const gallery = await prisma.room.create({ data: { code: 'Gallery 2' } });
  ids = {
    home: home.id,
    other: other.id,
    mhm: mhm.id,
    mac: mac.id,
    msi: msi.id,
    theory: theory.id,
    lab: lab.id,
    english: english.id,
    nonMajor: nonMajor.id,
    room: room.id,
    gallery: gallery.id,
  };
}, 60_000);

afterAll(async () => {
  await prisma.$disconnect();
});

function batchSheet() {
  // Theory and English are shared by both sections; the lab runs once per
  // section, at different times and with different teachers.
  return parseRoutineGrid(
    table([
      ...HEADER,
      [`1/1 (${session}) A`],
      [
        'Sunday',
        'Course',
        'CSE 0613 1133',
        'ENG 0231 1011D',
        '',
        'CSE 9999 9999',
        'CSE 0613 1134',
        'CSE 0613 1134',
      ],
      ['', 'Room', 'Gallery 2', 'ENG', '', 'Gallery 2', 'Room 304', 'Room 304'],
      ['', 'Teacher', 'MHM', 'ENG', '', 'XYZ', 'MAC', 'MAC'],
      [`1/1 (${session}) B`],
      [
        'Sunday',
        'Course',
        'CSE 0613 1133',
        'ENG 0231 1011D',
        'CSE 0613 1134',
        'CSE 0613 1134',
        'CSE 9999 9999',
      ],
      ['', 'Room', 'Gallery 2', 'ENG', 'Room 304', 'Room 304', 'Gallery 2'],
      ['', 'Teacher', 'MHM', 'ENG', 'MHM', 'MHM', 'XYZ'],
    ]),
  );
}

describe('planning the batch routine', () => {
  it('makes shared classes whole-batch, keeps labs per section and reports what it could not read', async () => {
    const plan = await planBatchRoutine(prisma, batchSheet());
    const summary = plan.classes.map((c) => [
      c.input.offeringId,
      c.input.start,
      c.input.end,
      c.input.section,
      c.input.roomId,
      c.input.location,
      c.input.teacherIds,
    ]);
    expect(summary).toEqual(
      expect.arrayContaining([
        [ids.theory, '09:00', '09:45', '', ids.gallery, null, [ids.mhm]],
        [ids.english, '09:45', '10:30', '', null, 'ENG', []],
        [ids.lab, '13:45', '15:15', 'A', ids.room, null, [ids.mac]],
        [ids.lab, '10:30', '12:00', 'B', ids.room, null, [ids.mhm]],
      ]),
    );
    expect(summary).toHaveLength(4);
    expect(plan.notes.join('\n')).toMatch(/"ENG 0231 1011D" read as ENG 0231 1101D/);
    expect(plan.problems).toHaveLength(2);
    expect(plan.problems[0]).toMatch(/CSE 9999 9999 is not a course of CSE 2025 1\/1/);
    // Only MHM takes the theory in the routine, so MAC (from the course list) comes off it.
    // The lab keeps both: MAC takes section A, MHM section B.
    expect(plan.teacherChanges.map((c) => [c.offeringId, c.before, c.after, c.teachers])).toEqual([
      [ids.theory, ['MHM', 'MAC'], ['MHM'], [{ teacherId: ids.mhm, isPrimary: true }]],
    ]);
  });

  it('takes the routine’s teacher over an old course list, and reads a stray code by subject', async () => {
    // The course list says MHM teaches the lab; this term's routine says MAC.
    await prisma.offeringTeacher.deleteMany({ where: { offeringId: ids.lab, teacherId: ids.mac } });
    const plan = await planBatchRoutine(
      prisma,
      parseRoutineGrid(
        table([
          ...HEADER,
          [`1/1 (${session}) A`],
          ['Monday', 'Course', 'CSE 0613 1134', 'ENG 0231 2201D'],
          ['', 'Room', 'Room 304', 'Room 304'],
          ['', 'Teacher', 'MAC', 'ENG'],
        ]),
      ),
    );
    expect(plan.problems).toEqual([]);
    expect(plan.notes).toEqual([
      expect.stringMatching(/"ENG 0231 2201D" read as ENG 0231 1101D, the only ENG course/),
    ]);
    expect(plan.classes.map((c) => [c.input.offeringId, c.input.teacherIds])).toEqual([
      [ids.lab, [ids.mac]],
      [ids.english, []],
    ]);
    expect(plan.teacherChanges.map((c) => [c.label, c.before, c.after])).toEqual([
      [`CSE 2025 1/1 · CSE 0613 1134`, ['MHM'], ['MAC']],
    ]);

    const result = await applyRoutinePlan(plan, AUDIT);
    expect(result).toEqual({ created: 2, refused: [] });
    const teachers = await prisma.offeringTeacher.findMany({ where: { offeringId: ids.lab } });
    expect(teachers.map((t) => [t.teacherId, t.isPrimary])).toEqual([[ids.mac, true]]);
    expect(await prisma.auditLog.count({ where: { action: 'offering.teachers_changed' } })).toBe(1);
  });

  it('reports a semester that does not exist', async () => {
    const plan = await planBatchRoutine(
      prisma,
      parseRoutineGrid(table([...HEADER, ['4/2 (2001-02) A'], ['Sunday', 'Course', 'CSE 475']])),
    );
    expect(plan.classes).toEqual([]);
    expect(plan.problems[0]).toMatch(/no current 4\/2 semester of the 2001-02 batch/);
  });
});

describe('planning other departments from the teacher routine', () => {
  it('matches a code written without its letter, and skips our own batches', async () => {
    const plan = await planOtherDepartmentRoutine(
      prisma,
      parseRoutineGrid(
        table([
          ...HEADER,
          ['MSI'],
          ['Monday', 'Course', 'CSE 0011 1103', 'CSE 0011 1103', 'CSE 0613 1133'],
          ['', 'Room', 'EEE', 'EEE', 'Gallery 2'],
          ['', 'Teacher', 'EEE', 'EEE', 'MSI'],
        ]),
      ),
    );
    expect(plan.classes.map((c) => [c.input.offeringId, c.input.start, c.input.end])).toEqual([
      [ids.nonMajor, '09:00', '10:30'],
    ]);
    // MSI's own block: MSI takes it, and as the only teacher that is "all of them".
    expect(plan.classes[0]!.input.teacherIds).toEqual([]);
    expect(plan.teacherChanges).toEqual([]);
    expect(plan.notes[0]).toMatch(/"CSE 0011 1103" read as CSE 0011 1103E \(EEE 2025 1\/1\)/);
  });

  it('finds a course the course list still has under its old code', async () => {
    const course = await prisma.course.create({
      data: {
        departmentId: (await prisma.department.findFirstOrThrow()).id,
        code: 'CSE 104N',
        title: 'Lab',
        credits: 1.5,
      },
    });
    const old = await prisma.courseOffering.create({
      data: {
        courseId: course.id,
        semesterId: ids.other,
        credits: 1.5,
        teachers: {
          create: [
            { teacherId: ids.msi, isPrimary: true },
            { teacherId: ids.mac, isPrimary: false },
          ],
        },
      },
    });
    const plan = await planOtherDepartmentRoutine(
      prisma,
      parseRoutineGrid(
        table([
          ...HEADER,
          ['MSI'],
          ['Sunday', 'Course', '', '', '', '', 'CSE 0613 1106N', 'CSE 0613 1106N'],
          ['', 'Room', '', '', '', '', 'Room 304', 'Room 304'],
          ['', 'Teacher', '', '', '', '', 'MSI', 'MSI'],
        ]),
      ),
    );
    expect(plan.problems).toEqual([]);
    expect(plan.notes[0]).toMatch(
      /"CSE 0613 1106N" read as CSE 104N \(EEE 2025 1\/1, the course list's code for it\)/,
    );
    expect(plan.classes.map((c) => [c.input.offeringId, c.input.start, c.input.end])).toEqual([
      [old.id, '13:45', '15:15'],
    ]);
    // MAC has a routine of their own without this lab.
    expect(plan.teacherChanges.map((c) => [c.before, c.after])).toEqual([
      [['MSI', 'MAC'], ['MSI']],
    ]);
  });
});

describe('applying a plan', () => {
  it('saves classes through the routine checks and reports clashes instead of saving them', async () => {
    const plan = await planBatchRoutine(prisma, batchSheet());
    // Something already holds Gallery 2 on Sunday at 9.
    await prisma.routineEntry.create({
      data: {
        offeringId: ids.nonMajor,
        dayOfWeek: 0,
        startMinute: 540,
        endMinute: 585,
        roomId: ids.gallery,
      },
    });
    const result = await applyRoutinePlan(plan, AUDIT);
    expect(result.created).toBe(3);
    expect(result.refused).toHaveLength(1);
    expect(result.refused[0]!.message).toMatch(/Gallery 2 is already used/);
    expect(await prisma.auditLog.count({ where: { action: 'routine.entry_created' } })).toBe(3);
  });
});
