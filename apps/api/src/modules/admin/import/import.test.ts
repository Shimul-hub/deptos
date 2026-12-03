import ExcelJS from 'exceljs';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { IMPORT_MAX_FILE_BYTES, importResultSchema, type ImportResult } from '@damp/shared';
import { createApp } from '../../../app';
import { prisma } from '../../../lib/prisma';
import { resetDatabase } from '../../../test/db';
import { TEST_PASSWORD } from '../../../test/factories';
import { createScenario, type Scenario } from '../../../test/scenario';
import { cleanEmail, cleanName, cleanPhone, cleanRegistrationNo } from './normalize';

const app = createApp();
let scenario: Scenario;

beforeEach(async () => {
  await resetDatabase();
  scenario = await createScenario();
  await prisma.systemSetting.create({ data: { key: 'department.home', value: 'CSE' } });
}, 60_000);

afterAll(async () => {
  await prisma.$disconnect();
});

// ───────────────────────────── Helpers ─────────────────────────────

type Cell = string | number | null | { text: string; hyperlink: string };

async function workbook(sheets: Record<string, Cell[][]>): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) {
    const sheet = book.addWorksheet(name);
    for (const row of rows) sheet.addRow(row);
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}

async function adminAgent() {
  const agent = request.agent(app);
  await agent
    .post('/api/auth/login')
    .send({ email: scenario.people.admin.email, password: TEST_PASSWORD });
  return agent;
}

interface UploadOptions {
  file: Buffer;
  fileName?: string;
  fields: Record<string, string>;
}

async function upload(agent: ReturnType<typeof request.agent>, options: UploadOptions) {
  let call = agent.post('/api/admin/imports');
  for (const [key, value] of Object.entries(options.fields)) call = call.field(key, value);
  return call.attach('file', options.file, options.fileName ?? 'students.xlsx');
}

const parse = (response: request.Response): ImportResult => importResultSchema.parse(response.body);
const rowFor = (result: ImportResult, registrationNo: string) =>
  result.rows.find((row) => row.registrationNo === registrationNo)!;

/** Laid out like the department's first student list: numbers stored as numbers, e-mails as links. */
const listStyleA: Cell[][] = [
  ['Regi No', 'Name', 'Mobile', 'Email'],
  [2021331101, 'ALI ASHRAF TANVIR', 8801706260318, 'ali.tanvir@test.example'],
  [
    2021331102,
    'MD. DELWAR JAHAN',
    8801619838404,
    { text: 'Delwar@Test.example', hyperlink: 'mailto:Delwar@Test.example' },
  ],
  [2021331103, 'SADIA AL-AMIN', 1712345678, null],
  [2021331104, 'Tanzim Hasan', '8801762489345 [2]', 'not-an-email'],
  [2021331105, null, null, 'ghost@test.example'],
  [null, null, null, null],
  ['ABC', 'Bad Registration', null, null],
  [2021331101, 'Repeated Number', null, null],
];

/** Laid out like the second list: a title row, different headings and order, an extra column. */
const listStyleB: Cell[][] = [
  ['CSE 2022 — contact list'],
  [],
  ['FULL NAME', 'Registration Number', 'Nickname', 'Phone Number', 'Email Address'],
  ['Shimul Das', '2022331201', 'Shimul', '01812345678', 'shimul@test.example'],
  ['Maisha Rahman', '2022331202', 'Maisha', '+880 1912-345678', 'maisha@test.example'],
];

const studentFields = (extra: Record<string, string> = {}) => ({
  kind: 'STUDENTS',
  mode: 'preview',
  batchId: scenario.batchOne.id,
  ...extra,
});

// ─────────────────────────── Value cleaning ───────────────────────────

describe('cleaning of spreadsheet values', () => {
  it('fixes names typed in capitals and leaves mixed-case names alone', () => {
    expect(cleanName('MD. DELWAR JAHAN', true)).toBe('Md. Delwar Jahan');
    expect(cleanName('  SADIA   AL-AMIN ', true)).toBe('Sadia Al-Amin');
    expect(cleanName("O'BRIEN MCDONALD", true)).toBe("O'Brien Mcdonald");
    expect(cleanName('Tanzim Hasan Prappo', true)).toBe('Tanzim Hasan Prappo');
    expect(cleanName('McDonald deSilva', true)).toBe('McDonald deSilva');
    expect(cleanName('ALI ASHRAF', false)).toBe('ALI ASHRAF');
  });

  it('understands the ways mobile numbers are written', () => {
    expect(cleanPhone('8801706260318').value).toBe('01706260318');
    expect(cleanPhone('+880 1706-260318').value).toBe('01706260318');
    expect(cleanPhone('1706260318').value).toBe('01706260318');
    expect(cleanPhone('01706260318').value).toBe('01706260318');
    expect(cleanPhone('8801762489345 [2]').value).toBe('01762489345');
    expect(cleanPhone('+44 20 7946 0958').value).toBe('+442079460958');
    expect(cleanPhone('').value).toBeNull();
    expect(cleanPhone('').warning).toBeUndefined();
    expect(cleanPhone('call me').value).toBeNull();
    expect(cleanPhone('call me').warning).toMatch(/not understood/);
  });

  it('cleans e-mails and registration numbers', () => {
    expect(cleanEmail(' Delwar@Test.Example ').value).toBe('delwar@test.example');
    expect(cleanEmail('mailto:a@test.example').value).toBe('a@test.example');
    expect(cleanEmail('not-an-email').value).toBeNull();
    expect(cleanEmail('not-an-email').warning).toMatch(/not a valid e-mail/);
    expect(cleanRegistrationNo(' 2021331001 ')).toBe('2021331001');
    expect(cleanRegistrationNo('2021-331-001')).toBe('2021331001');
    expect(cleanRegistrationNo('ABC')).toBeNull();
  });
});

// ───────────────────────────── Students ─────────────────────────────

describe('student import: preview', () => {
  it('reads a list with numeric cells, linked e-mails and messy rows, and saves nothing', async () => {
    const agent = await adminAgent();
    const before = await prisma.user.count();
    const response = await upload(agent, {
      file: await workbook({ Sheet1: listStyleA }),
      fields: studentFields(),
    });
    expect(response.status).toBe(200);
    const result = parse(response);

    expect(result.mode).toBe('preview');
    expect(result.columns).toEqual({
      registrationNo: 'Regi No',
      fullName: 'Name',
      phone: 'Mobile',
      email: 'Email',
    });
    expect(result.batch).toMatchObject({ id: scenario.batchOne.id, isNew: false });
    expect(result.counts).toMatchObject({ total: 7, create: 4, skip: 3, withoutEmail: 2 });

    expect(rowFor(result, '2021331101')).toMatchObject({
      rowNumber: 2,
      action: 'CREATE',
      fullName: 'Ali Ashraf Tanvir',
      phone: '01706260318',
      email: 'ali.tanvir@test.example',
    });
    // E-mail stored as a hyperlink cell.
    expect(rowFor(result, '2021331102')).toMatchObject({
      fullName: 'Md. Delwar Jahan',
      email: 'delwar@test.example',
    });
    // No e-mail: still imported, with a note. Excel dropped the phone's leading zero.
    const noMail = rowFor(result, '2021331103');
    expect(noMail).toMatchObject({ action: 'CREATE', email: null, phone: '01712345678' });
    expect(noMail.warnings.join(' ')).toMatch(/cannot sign in/);
    // Bad e-mail is dropped with a warning; the row is still imported.
    const badMail = rowFor(result, '2021331104');
    expect(badMail).toMatchObject({ action: 'CREATE', email: null, phone: '01762489345' });
    expect(badMail.warnings.join(' ')).toMatch(/not a valid e-mail/);

    // Rows that cannot be imported say why, with the spreadsheet row number.
    const skipped = result.rows.filter((row) => row.action === 'SKIP');
    expect(skipped.map((row) => row.rowNumber)).toEqual([6, 8, 9]);
    expect(skipped[0]?.errors.join(' ')).toMatch(/name is missing/);
    expect(skipped[1]?.errors.join(' ')).toMatch(/not a registration number/);
    expect(skipped[2]?.errors.join(' ')).toMatch(/Same registration number as row 2/);

    expect(await prisma.user.count()).toBe(before);
    expect(await prisma.auditLog.count()).toBe(0);
  });

  it('finds the heading row under a title and ignores columns it does not need', async () => {
    const agent = await adminAgent();
    const result = parse(
      await upload(agent, {
        file: await workbook({ Contacts: listStyleB }),
        fields: studentFields(),
      }),
    );
    expect(result.columns).toEqual({
      fullName: 'FULL NAME',
      registrationNo: 'Registration Number',
      phone: 'Phone Number',
      email: 'Email Address',
    });
    expect(result.ignoredColumns).toEqual(['Nickname']);
    expect(result.counts).toMatchObject({ total: 2, create: 2, skip: 0 });
    expect(rowFor(result, '2022331201')).toMatchObject({ rowNumber: 4, fullName: 'Shimul Das' });
    expect(rowFor(result, '2022331202').phone).toBe('01912345678');
  });

  it('reads the chosen sheet of a workbook with several', async () => {
    const agent = await adminAgent();
    const file = await workbook({ Old: listStyleA, New: listStyleB });

    const first = parse(await upload(agent, { file, fields: studentFields() }));
    expect(first.sheetName).toBe('Old');
    expect(first.sheetNames).toEqual(['Old', 'New']);

    const second = parse(await upload(agent, { file, fields: studentFields({ sheet: 'New' }) }));
    expect(second.sheetName).toBe('New');
    expect(second.counts.total).toBe(2);

    const missing = await upload(agent, { file, fields: studentFields({ sheet: 'Nope' }) });
    expect(missing.status).toBe(400);
  });

  it('reads CSV files, including ones exported with semicolons and a byte-order mark', async () => {
    const agent = await adminAgent();
    const csv =
      String.fromCharCode(0xfeff) +
      'Registration No;Name;Email;Mobile\r\n' +
      '2021331301;"Rahman, Abir";abir@test.example;01712345678\r\n' +
      '2021331302;"Said ""Topu"" Khan";;\r\n';
    const result = parse(
      await upload(agent, {
        file: Buffer.from(csv, 'utf8'),
        fileName: 'list.csv',
        fields: studentFields(),
      }),
    );
    expect(result.counts).toMatchObject({ total: 2, create: 2 });
    expect(rowFor(result, '2021331301').fullName).toBe('Rahman, Abir');
    expect(rowFor(result, '2021331302').fullName).toBe('Said "Topu" Khan');
  });
});

describe('student import: commit', () => {
  it('saves the valid rows, skips the rest, and records one audit entry', async () => {
    const agent = await adminAgent();
    const file = await workbook({ Sheet1: listStyleA });
    const response = await upload(agent, { file, fields: studentFields({ mode: 'commit' }) });
    expect(response.status).toBe(200);
    expect(parse(response).counts).toMatchObject({ create: 4, skip: 3 });

    const created = await prisma.studentProfile.findMany({
      where: { registrationNo: { startsWith: '20213311' } },
      include: { user: { include: { roles: true } } },
      orderBy: { registrationNo: 'asc' },
    });
    expect(created.map((s) => s.registrationNo)).toEqual([
      '2021331101',
      '2021331102',
      '2021331103',
      '2021331104',
    ]);
    expect(created.every((s) => s.batchId === scenario.batchOne.id)).toBe(true);
    expect(created.every((s) => s.user.status === 'PENDING')).toBe(true);
    expect(created[0]?.user.roles.map((r) => r.role)).toEqual(['STUDENT']);
    expect(created[2]?.user.email).toBeNull();
    // No section column: the last three digits decide, odd → A, even → B.
    expect(created.map((s) => s.section)).toEqual(['A', 'B', 'A', 'B']);

    const audit = await prisma.auditLog.findMany({ where: { action: 'user.import.students' } });
    expect(audit).toHaveLength(1);
    expect(audit[0]?.after).toMatchObject({ added: 4, updated: 0, skipped: 3, withoutEmail: 2 });
    expect(audit[0]?.batchId).toBe(scenario.batchOne.id);
  });

  it('changes nothing when the same file is imported twice', async () => {
    const agent = await adminAgent();
    const file = await workbook({ Sheet1: listStyleA });
    await upload(agent, { file, fields: studentFields({ mode: 'commit' }) });
    const count = await prisma.user.count();

    const again = parse(await upload(agent, { file, fields: studentFields({ mode: 'commit' }) }));
    expect(again.counts).toMatchObject({ create: 0, update: 0, unchanged: 4, skip: 3 });
    expect(await prisma.user.count()).toBe(count);
    expect(await prisma.auditLog.count({ where: { action: 'user.import.students' } })).toBe(1);
  });

  it('updates existing students only when asked, and never erases data with empty cells', async () => {
    const agent = await adminAgent();
    await upload(agent, {
      file: await workbook({ Sheet1: listStyleA }),
      fields: studentFields({ mode: 'commit' }),
    });

    const corrected = await workbook({
      Sheet1: [
        ['Regi No', 'Name', 'Mobile', 'Email'],
        [2021331101, 'Ali Ashraf Tanveer', null, null],
        [2021331103, 'Sadia Al-Amin', null, 'sadia@test.example'],
      ],
    });

    const withoutFlag = parse(await upload(agent, { file: corrected, fields: studentFields() }));
    expect(withoutFlag.counts).toMatchObject({ update: 0, unchanged: 2 });
    expect(rowFor(withoutFlag, '2021331101').warnings.join(' ')).toMatch(/Update existing/);

    const withFlag = parse(
      await upload(agent, {
        file: corrected,
        fields: studentFields({ mode: 'commit', updateExisting: 'true' }),
      }),
    );
    expect(withFlag.counts).toMatchObject({ update: 2, create: 0 });
    expect(rowFor(withFlag, '2021331101').changes).toEqual([
      'Name: Ali Ashraf Tanvir → Ali Ashraf Tanveer',
    ]);

    const first = await prisma.studentProfile.findUniqueOrThrow({
      where: { registrationNo: '2021331101' },
      include: { user: true },
    });
    expect(first.user.fullName).toBe('Ali Ashraf Tanveer');
    // Empty cells in the file did not wipe the phone or e-mail.
    expect(first.user.phone).toBe('01706260318');
    expect(first.user.email).toBe('ali.tanvir@test.example');

    const third = await prisma.studentProfile.findUniqueOrThrow({
      where: { registrationNo: '2021331103' },
      include: { user: true },
    });
    expect(third.user.email).toBe('sadia@test.example');
  });

  it('never changes the sign-in e-mail of someone who already uses their account', async () => {
    const agent = await adminAgent();
    // A section on record, so the e-mail is the only thing the sheet differs in.
    const active = await prisma.studentProfile.update({
      where: { id: scenario.people.student.studentProfileId! },
      data: { section: 'C' },
      include: { user: true },
    });
    const file = await workbook({
      Sheet1: [
        ['Regi No', 'Name', 'Email'],
        [active.registrationNo, active.user.fullName, 'different@test.example'],
      ],
    });
    const result = parse(
      await upload(agent, {
        file,
        fields: studentFields({ mode: 'commit', updateExisting: 'true' }),
      }),
    );
    expect(result.rows[0]?.action).toBe('UNCHANGED');
    expect(result.rows[0]?.warnings.join(' ')).toMatch(/left unchanged/);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: active.userId } });
    expect(after.email).toBe(active.user.email);
  });

  it('refuses to move a student who belongs to another batch', async () => {
    const agent = await adminAgent();
    const other = await prisma.studentProfile.findUniqueOrThrow({
      where: { id: scenario.people.otherStudent.studentProfileId! },
    });
    const file = await workbook({
      Sheet1: [
        ['Regi No', 'Name'],
        [other.registrationNo, 'Someone'],
      ],
    });
    const result = parse(
      await upload(agent, {
        file,
        fields: studentFields({ mode: 'commit', updateExisting: 'true' }),
      }),
    );
    expect(result.rows[0]?.action).toBe('SKIP');
    expect(result.rows[0]?.errors.join(' ')).toMatch(/Already registered in/);
    const after = await prisma.studentProfile.findUniqueOrThrow({ where: { id: other.id } });
    expect(after.batchId).toBe(scenario.batchTwo.id);
  });

  it('imports a student without the e-mail when it already belongs to someone else', async () => {
    const agent = await adminAgent();
    const file = await workbook({
      Sheet1: [
        ['Regi No', 'Name', 'Email'],
        [2021331401, 'Borrowed Mail', scenario.people.teacherA.email],
        [2021331402, 'First Twin', 'twin@test.example'],
        [2021331403, 'Second Twin', 'TWIN@test.example'],
      ],
    });
    const result = parse(await upload(agent, { file, fields: studentFields({ mode: 'commit' }) }));
    expect(result.counts.create).toBe(3);
    expect(rowFor(result, '2021331401').email).toBeNull();
    expect(rowFor(result, '2021331401').warnings.join(' ')).toMatch(/already used by/);
    expect(rowFor(result, '2021331402').email).toBe('twin@test.example');
    expect(rowFor(result, '2021331403').email).toBeNull();
    expect(rowFor(result, '2021331403').warnings.join(' ')).toMatch(/Same e-mail as row 3/);
  });

  it('can create the batch as part of the import', async () => {
    const agent = await adminAgent();
    const file = await workbook({ Contacts: listStyleB });
    const fields = {
      kind: 'STUDENTS',
      newBatchName: 'CSE 2022',
      newBatchSession: '2022-23',
    };

    const preview = parse(await upload(agent, { file, fields: { ...fields, mode: 'preview' } }));
    expect(preview.batch).toEqual({ id: null, name: 'CSE 2022', isNew: true });
    expect(await prisma.batch.count({ where: { name: 'CSE 2022' } })).toBe(0);

    const committed = parse(await upload(agent, { file, fields: { ...fields, mode: 'commit' } }));
    const batch = await prisma.batch.findFirstOrThrow({
      where: { name: 'CSE 2022' },
      include: { _count: { select: { students: true } } },
    });
    expect(committed.batch?.id).toBe(batch.id);
    expect(batch.admissionSession).toBe('2022-23');
    expect(batch._count.students).toBe(2);

    // The name is now taken.
    const again = await upload(agent, { file, fields: { ...fields, mode: 'commit' } });
    expect(again.status).toBe(409);
  });
});

// ───────────────────────────── Teachers ─────────────────────────────

describe('teacher import', () => {
  const teacherList: Cell[][] = [
    ['Name', 'Initials', 'Designation', 'Email', 'Mobile', 'Department'],
    ['DR. MOHAMMAD SHAHIDUR RAHMAN', 'msr', 'Professor', 'msr@test.example', '01711000001', 'CSE'],
    ['Md Hasan Mahmud', 'MHM', null, null, null, null],
    ['No Identity', null, 'Lecturer', null, null, null],
    ['Wrong Department', 'WD', 'Lecturer', null, null, 'XYZ'],
  ];
  const fields = (extra: Record<string, string> = {}) => ({
    kind: 'TEACHERS',
    mode: 'commit',
    ...extra,
  });

  it('adds teachers, matching the department and filling sensible defaults', async () => {
    const agent = await adminAgent();
    const response = await upload(agent, {
      file: await workbook({ Teachers: teacherList }),
      fileName: 'teachers.xlsx',
      fields: fields(),
    });
    expect(response.status).toBe(200);
    const result = parse(response);
    expect(result.batch).toBeNull();
    expect(result.counts).toMatchObject({ total: 4, create: 2, skip: 2 });

    const msr = await prisma.teacherProfile.findUniqueOrThrow({
      where: { initials: 'MSR' },
      include: { user: { include: { roles: true } }, department: true },
    });
    expect(msr.user.fullName).toBe('Dr. Mohammad Shahidur Rahman');
    expect(msr.designation).toBe('Professor');
    expect(msr.department.code).toBe('CSE');
    expect(msr.user.roles.map((r) => r.role)).toEqual(['TEACHER']);

    const mhm = result.rows.find((row) => row.initials === 'MHM')!;
    expect(mhm.designation).toBe('Teacher');
    expect(mhm.warnings.join(' ')).toMatch(/No designation/);

    const skipped = result.rows.filter((row) => row.action === 'SKIP');
    expect(skipped[0]?.errors.join(' ')).toMatch(/at least an e-mail address or initials/);
    expect(skipped[1]?.errors.join(' ')).toMatch(/Department "XYZ" does not exist/);
  });

  it('recognises a teacher by initials on a later import and fills in the e-mail', async () => {
    const agent = await adminAgent();
    await upload(agent, {
      file: await workbook({ Teachers: teacherList }),
      fileName: 'teachers.xlsx',
      fields: fields(),
    });

    const later = await workbook({
      Teachers: [
        ['Name', 'Initials', 'Email'],
        ['Md Hasan Mahmud', 'MHM', 'mhm@test.example'],
      ],
    });
    const result = parse(
      await upload(agent, {
        file: later,
        fileName: 'teachers.xlsx',
        fields: fields({ updateExisting: 'true' }),
      }),
    );
    expect(result.counts).toMatchObject({ create: 0, update: 1 });
    const mhm = await prisma.teacherProfile.findUniqueOrThrow({
      where: { initials: 'MHM' },
      include: { user: true },
    });
    expect(mhm.user.email).toBe('mhm@test.example');
    expect(await prisma.teacherProfile.count({ where: { initials: 'MHM' } })).toBe(1);
  });
});

// ─────────────────────────── Bad uploads ───────────────────────────

describe('files that cannot be imported', () => {
  it('explains what is wrong', async () => {
    const agent = await adminAgent();
    const good = await workbook({ Sheet1: listStyleA });
    const cases: { name: string; options: UploadOptions; status: number; message: RegExp }[] = [
      {
        name: 'a PDF',
        options: {
          file: Buffer.from('%PDF-1.7 ...'),
          fileName: 'list.pdf',
          fields: studentFields(),
        },
        status: 400,
        message: /PDF/,
      },
      {
        name: 'an old .xls',
        options: { file: Buffer.from('old'), fileName: 'list.xls', fields: studentFields() },
        status: 400,
        message: /\.xls files are not supported/,
      },
      {
        name: 'a renamed file that is not really Excel',
        options: { file: Buffer.from('just text'), fileName: 'list.xlsx', fields: studentFields() },
        status: 400,
        message: /Excel \(\.xlsx\) or CSV/,
      },
      {
        name: 'a sheet without the needed headings',
        options: {
          file: await workbook({
            Sheet1: [
              ['Colour', 'Size'],
              ['red', 'large'],
            ],
          }),
          fields: studentFields(),
        },
        status: 400,
        message: /Could not find a column for "Registration number" and "Name"/,
      },
      {
        name: 'headings with no rows',
        options: {
          file: await workbook({ Sheet1: [['Regi No', 'Name']] }),
          fields: studentFields(),
        },
        status: 400,
        message: /no rows/,
      },
      {
        name: 'no batch chosen',
        options: { file: good, fields: { kind: 'STUDENTS', mode: 'preview' } },
        status: 400,
        message: /not valid/,
      },
      {
        name: 'a batch that does not exist',
        options: {
          file: good,
          fields: {
            kind: 'STUDENTS',
            mode: 'preview',
            batchId: '00000000-0000-7000-8000-000000000000',
          },
        },
        status: 400,
        message: /batch does not exist/,
      },
    ];

    for (const testCase of cases) {
      const response = await upload(agent, testCase.options);
      expect(response.status, testCase.name).toBe(testCase.status);
      expect(response.body.error.message, testCase.name).toMatch(testCase.message);
    }
    expect(await prisma.auditLog.count()).toBe(0);
  });

  it('rejects a request with no file and a file over the size limit', async () => {
    const agent = await adminAgent();
    const none = await agent
      .post('/api/admin/imports')
      .field('kind', 'STUDENTS')
      .field('mode', 'preview')
      .field('batchId', scenario.batchOne.id);
    expect(none.status).toBe(400);

    const huge = await upload(agent, {
      file: Buffer.alloc(IMPORT_MAX_FILE_BYTES + 1024, 'a'),
      fileName: 'huge.csv',
      fields: studentFields(),
    });
    expect(huge.status).toBe(413);
    expect(huge.body.error.message).toMatch(/too large/);
  });

  it('offers starter templates', async () => {
    const agent = await adminAgent();
    const students = await agent.get('/api/admin/imports/template?kind=STUDENTS');
    expect(students.status).toBe(200);
    expect(students.headers['content-type']).toMatch(/text\/csv/);
    expect(students.text).toMatch(/^Registration No,Name,Email,Mobile,Class Roll,Section/);

    // The template itself imports cleanly.
    const result = parse(
      await upload(agent, {
        file: Buffer.from(students.text, 'utf8'),
        fileName: 'students-template.csv',
        fields: studentFields(),
      }),
    );
    expect(result.counts).toMatchObject({ total: 1, create: 1, skip: 0 });
    expect((await agent.get('/api/admin/imports/template?kind=NOPE')).status).toBe(400);
  });
});
