import {
  IMPORT_MAX_ROWS,
  type ImportOptions,
  type ImportResult,
  type ImportRow,
  sectionFromRegistration,
} from '@damp/shared';
import { recordAudit, type AuditEntry } from '../../../lib/audit';
import { AppError } from '../../../lib/errors';
import { prisma } from '../../../lib/prisma';
import { detectColumns, type ImportField } from './columns';
import {
  cleanClassRoll,
  cleanEmail,
  cleanInitials,
  cleanName,
  cleanPhone,
  cleanRegistrationNo,
  cleanSection,
} from './normalize';
import { readTable, type TableRow } from './spreadsheet';

type AuditBase = Pick<AuditEntry, 'actorId' | 'actorRole' | 'requestId' | 'ipAddress'>;

interface UploadedFile {
  buffer: Buffer;
  originalName: string;
}

/** A row of the result plus what is needed to save it. */
interface PlannedRow extends ImportRow {
  existingUserId: string | null;
  departmentId: string | null;
  /** Values to write for an UPDATE (only the fields that change). */
  update: {
    fullName?: string;
    email?: string;
    phone?: string;
    classRoll?: number;
    section?: string;
  };
}

function emptyRow(rowNumber: number): PlannedRow {
  return {
    rowNumber,
    action: 'SKIP',
    fullName: '',
    email: null,
    phone: null,
    registrationNo: null,
    classRoll: null,
    section: null,
    designation: null,
    initials: null,
    errors: [],
    warnings: [],
    changes: [],
    existingUserId: null,
    departmentId: null,
    update: {},
  };
}

const cellReader = (indexes: Map<ImportField, number>) => (row: TableRow, field: ImportField) => {
  const index = indexes.get(field);
  return index === undefined ? '' : (row.cells[index] ?? '');
};

function summarize(rows: ImportRow[]): ImportResult['counts'] {
  const count = (action: ImportRow['action']) => rows.filter((r) => r.action === action).length;
  const imported = rows.filter((r) => r.action === 'CREATE' || r.action === 'UPDATE');
  return {
    total: rows.length,
    create: count('CREATE'),
    update: count('UPDATE'),
    unchanged: count('UNCHANGED'),
    skip: count('SKIP'),
    withWarnings: rows.filter((r) => r.warnings.length > 0).length,
    withoutEmail: imported.filter((r) => r.action === 'CREATE' && r.email === null).length,
  };
}

const publicRow = ({ existingUserId: _a, departmentId: _b, update: _c, ...row }: PlannedRow) => row;

/**
 * Compares the values in the file with an existing person and records what
 * would change. Empty cells never erase existing data, and the e-mail of an
 * account that is already in use is never changed by an import.
 */
function planUpdate(
  row: PlannedRow,
  existing: { fullName: string; email: string | null; phone: string | null; status: string },
  updateExisting: boolean,
) {
  if (row.fullName !== existing.fullName) {
    row.update.fullName = row.fullName;
    row.changes.push(`Name: ${existing.fullName} → ${row.fullName}`);
  }
  if (row.phone && row.phone !== existing.phone) {
    row.update.phone = row.phone;
    row.changes.push(`Phone: ${existing.phone ?? 'none'} → ${row.phone}`);
  }
  if (row.email && row.email !== existing.email) {
    if (existing.status === 'PENDING') {
      row.update.email = row.email;
      row.changes.push(`E-mail: ${existing.email ?? 'none'} → ${row.email}`);
    } else {
      row.warnings.push(
        'This person already uses their account, so the sign-in e-mail was left unchanged.',
      );
    }
  }

  if (row.changes.length === 0) {
    row.action = 'UNCHANGED';
  } else if (updateExisting) {
    row.action = 'UPDATE';
  } else {
    row.action = 'UNCHANGED';
    row.warnings.push(
      'Already exists with different details. Tick "Update existing people" to apply the file\'s values.',
    );
    row.changes = [];
    row.update = {};
  }
}

// ───────────────────────────── Students ─────────────────────────────

async function planStudents(
  dataRows: TableRow[],
  indexes: Map<ImportField, number>,
  options: ImportOptions,
  batchId: string | null,
): Promise<PlannedRow[]> {
  const read = cellReader(indexes);
  const rows: PlannedRow[] = [];
  const seenRegistration = new Map<string, number>();
  /** Rows whose section came from the registration number, not the sheet. */
  const derivedSection = new Set<PlannedRow>();
  const seenEmail = new Map<string, number>();

  for (const source of dataRows) {
    const row = emptyRow(source.rowNumber);
    rows.push(row);

    row.fullName = cleanName(read(source, 'fullName'), options.properCaseNames);
    const rawRegistration = read(source, 'registrationNo');
    row.registrationNo = cleanRegistrationNo(rawRegistration);

    if (!row.registrationNo) {
      row.errors.push(
        rawRegistration
          ? `"${rawRegistration}" is not a registration number (6 to 12 digits).`
          : 'The registration number is missing.',
      );
    } else if (seenRegistration.has(row.registrationNo)) {
      row.errors.push(
        `Same registration number as row ${seenRegistration.get(row.registrationNo)}.`,
      );
    } else {
      seenRegistration.set(row.registrationNo, row.rowNumber);
    }
    if (row.fullName.length < 2) row.errors.push('The name is missing.');

    const email = cleanEmail(read(source, 'email'));
    const phone = cleanPhone(read(source, 'phone'));
    const roll = cleanClassRoll(read(source, 'classRoll'));
    const section = cleanSection(read(source, 'section'));
    row.section = section.value;
    if (section.warning) row.warnings.push(section.warning);
    // Without a section column, the department's rule decides (odd → A, even → B).
    if (row.section === null && row.registrationNo && !section.warning) {
      row.section = sectionFromRegistration(row.registrationNo);
      derivedSection.add(row);
    }
    row.email = email.value;
    row.phone = phone.value;
    row.classRoll = roll.value;
    for (const cleaned of [email, phone, roll]) {
      if (cleaned.warning) row.warnings.push(cleaned.warning);
    }

    if (row.email) {
      const firstRow = seenEmail.get(row.email);
      if (firstRow !== undefined) {
        row.warnings.push(`Same e-mail as row ${firstRow}; this row was imported without it.`);
        row.email = null;
      } else {
        seenEmail.set(row.email, row.rowNumber);
      }
    }
  }

  const valid = rows.filter((r) => r.errors.length === 0);
  const [existingStudents, emailOwners, takenRolls] = await Promise.all([
    prisma.studentProfile.findMany({
      where: { registrationNo: { in: valid.map((r) => r.registrationNo!) } },
      select: {
        registrationNo: true,
        classRoll: true,
        section: true,
        batchId: true,
        batch: { select: { name: true } },
        user: { select: { id: true, fullName: true, email: true, phone: true, status: true } },
      },
    }),
    prisma.user.findMany({
      where: { email: { in: valid.flatMap((r) => (r.email ? [r.email] : [])) } },
      select: { id: true, email: true, fullName: true },
    }),
    batchId
      ? prisma.studentProfile.findMany({
          where: { batchId, classRoll: { not: null } },
          select: { classRoll: true, registrationNo: true },
        })
      : Promise.resolve([]),
  ]);
  const byRegistration = new Map(existingStudents.map((s) => [s.registrationNo, s]));
  const byEmail = new Map(emailOwners.map((u) => [u.email!.toLowerCase(), u]));
  const rollOwner = new Map(takenRolls.map((s) => [s.classRoll!, s.registrationNo]));
  const rollsInFile = new Map<number, number>();

  for (const row of valid) {
    const existing = byRegistration.get(row.registrationNo!);

    // An e-mail that belongs to somebody else cannot be reused.
    if (row.email) {
      const owner = byEmail.get(row.email);
      if (owner && owner.id !== existing?.user.id) {
        row.warnings.push(
          `The e-mail is already used by ${owner.fullName}; this row was imported without it.`,
        );
        row.email = null;
      }
    }

    // Class rolls must be unique inside the batch.
    if (row.classRoll !== null) {
      const owner = rollOwner.get(row.classRoll);
      const firstRow = rollsInFile.get(row.classRoll);
      if ((owner && owner !== row.registrationNo) || firstRow !== undefined) {
        row.warnings.push(`Class roll ${row.classRoll} is already taken; it was left out.`);
        row.classRoll = null;
      } else {
        rollsInFile.set(row.classRoll, row.rowNumber);
      }
    }

    if (!existing) {
      row.action = 'CREATE';
      if (!row.email) {
        row.warnings.push(
          'No e-mail: added to the class list, but cannot sign in until one is set.',
        );
      }
      continue;
    }

    row.existingUserId = existing.user.id;
    if (batchId === null || existing.batchId !== batchId) {
      row.errors.push(
        `Already registered in ${existing.batch.name}. Move the student from their page instead.`,
      );
      continue;
    }
    planUpdate(row, existing.user, options.updateExisting);
    if (row.classRoll !== null && row.classRoll !== existing.classRoll && options.updateExisting) {
      row.update.classRoll = row.classRoll;
      row.changes.push(`Class roll: ${existing.classRoll ?? 'none'} → ${row.classRoll}`);
      row.action = 'UPDATE';
    }
    // A section worked out from the registration number never replaces one on record.
    const sectionAllowed = !derivedSection.has(row) || existing.section === null;
    if (
      row.section !== null &&
      row.section !== existing.section &&
      sectionAllowed &&
      options.updateExisting
    ) {
      row.update.section = row.section;
      row.changes.push(`Section: ${existing.section ?? 'none'} → ${row.section}`);
      row.action = 'UPDATE';
    }
  }

  return rows;
}

// ───────────────────────────── Teachers ─────────────────────────────

async function planTeachers(
  dataRows: TableRow[],
  indexes: Map<ImportField, number>,
  options: ImportOptions,
): Promise<PlannedRow[]> {
  const read = cellReader(indexes);
  const [departments, home] = await Promise.all([
    prisma.department.findMany({ select: { id: true, code: true, name: true } }),
    prisma.systemSetting.findUnique({ where: { key: 'department.home' } }),
  ]);
  const homeCode = typeof home?.value === 'string' ? home.value : 'CSE';
  const fallbackDepartmentId =
    options.departmentId ?? departments.find((d) => d.code === homeCode)?.id ?? null;
  const findDepartment = (text: string) => {
    const wanted = text.trim().toLowerCase();
    return departments.find(
      (d) => d.code.toLowerCase() === wanted || d.name.toLowerCase() === wanted,
    );
  };

  const rows: PlannedRow[] = [];
  const seenEmail = new Map<string, number>();
  const seenInitials = new Map<string, number>();

  for (const source of dataRows) {
    const row = emptyRow(source.rowNumber);
    rows.push(row);

    row.fullName = cleanName(read(source, 'fullName'), options.properCaseNames);
    if (row.fullName.length < 2) row.errors.push('The name is missing.');

    const email = cleanEmail(read(source, 'email'));
    const phone = cleanPhone(read(source, 'phone'));
    const initials = cleanInitials(read(source, 'initials'));
    row.email = email.value;
    row.phone = phone.value;
    row.initials = initials.value;
    for (const cleaned of [email, phone, initials]) {
      if (cleaned.warning) row.warnings.push(cleaned.warning);
    }

    const designation = read(source, 'designation').trim();
    row.designation = designation.length >= 2 ? designation.slice(0, 80) : null;

    const departmentText = read(source, 'department');
    if (departmentText) {
      const department = findDepartment(departmentText);
      if (department) row.departmentId = department.id;
      else row.errors.push(`Department "${departmentText}" does not exist in the system.`);
    } else {
      row.departmentId = fallbackDepartmentId;
      if (!row.departmentId) row.errors.push('No department was given.');
    }

    if (row.email) {
      const firstRow = seenEmail.get(row.email);
      if (firstRow !== undefined) row.errors.push(`Same e-mail as row ${firstRow}.`);
      else seenEmail.set(row.email, row.rowNumber);
    }
    if (row.initials) {
      const firstRow = seenInitials.get(row.initials);
      if (firstRow !== undefined) row.errors.push(`Same initials as row ${firstRow}.`);
      else seenInitials.set(row.initials, row.rowNumber);
    }
    // Without an e-mail or initials there is nothing to recognise the teacher by next time.
    if (!row.email && !row.initials) {
      row.errors.push('Give at least an e-mail address or initials for each teacher.');
    }
  }

  const valid = rows.filter((r) => r.errors.length === 0);
  const [byEmailRows, byInitialsRows] = await Promise.all([
    prisma.user.findMany({
      where: { email: { in: valid.flatMap((r) => (r.email ? [r.email] : [])) } },
      select: {
        id: true,
        fullName: true,
        email: true,
        phone: true,
        status: true,
        teacherProfile: { select: { initials: true } },
      },
    }),
    prisma.teacherProfile.findMany({
      where: { initials: { in: valid.flatMap((r) => (r.initials ? [r.initials] : [])) } },
      select: {
        initials: true,
        user: { select: { id: true, fullName: true, email: true, phone: true, status: true } },
      },
    }),
  ]);
  const byEmail = new Map(byEmailRows.map((u) => [u.email!.toLowerCase(), u]));
  const byInitials = new Map(byInitialsRows.map((t) => [t.initials!, t.user]));

  for (const row of valid) {
    const emailOwner = row.email ? byEmail.get(row.email) : undefined;
    const initialsOwner = row.initials ? byInitials.get(row.initials) : undefined;

    if (emailOwner && initialsOwner && emailOwner.id !== initialsOwner.id) {
      row.errors.push(
        `The e-mail belongs to ${emailOwner.fullName} but the initials belong to ${initialsOwner.fullName}.`,
      );
      continue;
    }
    if (emailOwner && !emailOwner.teacherProfile) {
      row.errors.push(
        `The e-mail is already used by ${emailOwner.fullName}, who is not a teacher.`,
      );
      continue;
    }

    const existing = initialsOwner ?? emailOwner;
    if (!existing) {
      row.action = 'CREATE';
      if (!row.designation) {
        row.designation = 'Teacher';
        row.warnings.push('No designation given; saved as "Teacher". Correct it on their page.');
      }
      if (!row.email) {
        row.warnings.push('No e-mail: added to the system, but cannot sign in until one is set.');
      }
      continue;
    }

    row.existingUserId = existing.id;
    planUpdate(row, existing, options.updateExisting);
  }

  return rows;
}

// ───────────────────────────── Entry point ─────────────────────────────

async function resolveBatch(options: ImportOptions): Promise<NonNullable<ImportResult['batch']>> {
  if (options.batchId) {
    const batch = await prisma.batch.findUnique({
      where: { id: options.batchId },
      select: { id: true, name: true },
    });
    if (!batch) {
      throw AppError.badRequest('That batch does not exist.', [
        { path: 'batchId', message: 'Choose a batch from the list.' },
      ]);
    }
    return { id: batch.id, name: batch.name, isNew: false };
  }

  const name = options.newBatchName!;
  const clash = await prisma.batch.findFirst({
    where: { name: { equals: name, mode: 'insensitive' } },
    select: { id: true },
  });
  if (clash) {
    throw AppError.conflict(
      `A batch called "${name}" already exists. Choose it from the list.`,
      'BATCH_EXISTS',
      [{ path: 'newBatchName', message: 'This batch already exists.' }],
    );
  }
  return { id: null, name, isNew: true };
}

/**
 * Reads the uploaded list and works out what each row would do. In "commit"
 * mode the same plan is then saved in one transaction: either every valid
 * row is saved or none is. Rows with errors are reported and left out.
 *
 * The file is re-read and re-checked on commit; nothing from the earlier
 * preview is trusted.
 */
export async function runImport(
  file: UploadedFile,
  options: ImportOptions,
  audit: AuditBase,
): Promise<ImportResult> {
  const table = await readTable(file.buffer, file.originalName, options.sheet);
  const isStudents = options.kind === 'STUDENTS';
  const columns = detectColumns(table, isStudents ? ['registrationNo', 'fullName'] : ['fullName']);

  if (columns.dataRows.length === 0) {
    throw AppError.badRequest('The sheet has headings but no rows below them.');
  }
  if (columns.dataRows.length > IMPORT_MAX_ROWS) {
    throw AppError.badRequest(`The sheet has more than ${IMPORT_MAX_ROWS} rows.`);
  }

  const batch = isStudents ? await resolveBatch(options) : null;
  const planned = isStudents
    ? await planStudents(columns.dataRows, columns.indexes, options, batch!.id)
    : await planTeachers(columns.dataRows, columns.indexes, options);
  for (const row of planned) {
    if (row.errors.length > 0) row.action = 'SKIP';
  }

  const result: ImportResult = {
    mode: options.mode,
    kind: options.kind,
    fileName: file.originalName,
    sheetName: table.sheetName,
    sheetNames: table.sheetNames,
    columns: columns.headings,
    ignoredColumns: columns.ignored,
    batch,
    counts: summarize(planned),
    rows: planned.map(publicRow),
  };
  if (options.mode === 'preview') return result;

  const toCreate = planned.filter((r) => r.action === 'CREATE');
  const toUpdate = planned.filter((r) => r.action === 'UPDATE');
  if (toCreate.length + toUpdate.length === 0 && !batch?.isNew) return result;

  await prisma.$transaction(
    async (tx) => {
      let batchId = batch?.id ?? null;
      if (batch?.isNew) {
        const home = await tx.systemSetting.findUnique({ where: { key: 'department.home' } });
        const department = await tx.department.findUnique({
          where: { code: typeof home?.value === 'string' ? home.value : 'CSE' },
        });
        if (!department) throw AppError.conflict('The home department is not set up yet.');
        const created = await tx.batch.create({
          data: {
            departmentId: department.id,
            name: batch.name,
            admissionSession: options.newBatchSession!,
          },
        });
        batchId = created.id;
        result.batch = { id: created.id, name: created.name, isNew: true };
        await recordAudit(tx, {
          ...audit,
          action: 'batch.created',
          entityType: 'Batch',
          entityId: created.id,
          batchId: created.id,
          summary: `Created batch ${created.name} (${created.admissionSession}) during a student import.`,
        });
      }

      for (const row of toCreate) {
        if (isStudents) {
          await tx.user.create({
            data: {
              fullName: row.fullName,
              email: row.email,
              phone: row.phone,
              roles: { create: [{ role: 'STUDENT', grantedById: audit.actorId }] },
              studentProfile: {
                create: {
                  registrationNo: row.registrationNo!,
                  classRoll: row.classRoll,
                  section: row.section,
                  batchId: batchId!,
                },
              },
            },
          });
        } else {
          await tx.user.create({
            data: {
              fullName: row.fullName,
              email: row.email,
              phone: row.phone,
              roles: { create: [{ role: 'TEACHER', grantedById: audit.actorId }] },
              teacherProfile: {
                create: {
                  designation: row.designation!,
                  initials: row.initials,
                  departmentId: row.departmentId!,
                },
              },
            },
          });
        }
      }

      for (const row of toUpdate) {
        const { classRoll, section, ...userFields } = row.update;
        if (Object.keys(userFields).length > 0) {
          await tx.user.update({ where: { id: row.existingUserId! }, data: userFields });
        }
        if (classRoll !== undefined || section !== undefined) {
          await tx.studentProfile.update({
            where: { userId: row.existingUserId! },
            data: { classRoll, section },
          });
        }
      }

      await recordAudit(tx, {
        ...audit,
        action: isStudents ? 'user.import.students' : 'user.import.teachers',
        entityType: isStudents ? 'Batch' : 'Department',
        entityId: batchId,
        batchId,
        summary: `Imported ${isStudents ? 'students' : 'teachers'} from "${file.originalName}": ${toCreate.length} added, ${toUpdate.length} updated, ${result.counts.skip} skipped.`,
        after: {
          file: file.originalName,
          sheet: table.sheetName,
          added: toCreate.length,
          updated: toUpdate.length,
          skipped: result.counts.skip,
          withoutEmail: result.counts.withoutEmail,
        },
      });
    },
    { maxWait: 10_000, timeout: 120_000 },
  );

  return result;
}

/** A starter file administrators can fill in. */
export function importTemplate(kind: ImportOptions['kind']): string {
  return kind === 'STUDENTS'
    ? 'Registration No,Name,Email,Mobile,Class Roll,Section\r\n2021331001,Example Student,student@example.com,01712345678,1,\r\n'
    : 'Name,Initials,Designation,Email,Mobile,Department\r\nExample Teacher,ET,Assistant Professor,teacher@example.com,01712345678,CSE\r\n';
}
