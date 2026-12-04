// Departments, batches and semesters (PRD section 5).
import {
  semesterCode,
  type BatchDetail,
  type BatchSummary,
  type CreateBatchRequest,
  type CreateSemesterRequest,
  type Department,
  type SemesterSummary,
  type UpdateBatchRequest,
  type UpdateSemesterRequest,
} from '@damp/shared';
import type { Prisma } from '../../generated/prisma/client';
import { recordAudit, type AuditActor, type Db } from '../../lib/audit';
import { AppError } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import { syncSemesterSessions } from '../routine/routine.service';

export const toDate = (value: string) => new Date(`${value}T00:00:00Z`);
export const fromDate = (value: Date | null) => (value ? value.toISOString().slice(0, 10) : null);

export async function homeDepartmentCode(db: Db = prisma): Promise<string> {
  const setting = await db.systemSetting.findUnique({ where: { key: 'department.home' } });
  return typeof setting?.value === 'string' ? setting.value : 'CSE';
}

// ───────────────────────────── Departments ─────────────────────────────

export async function listDepartments(): Promise<Department[]> {
  const rows = await prisma.department.findMany({
    orderBy: { code: 'asc' },
    include: { _count: { select: { batches: true, courses: true, teachers: true } } },
  });
  return rows.map((row) => ({
    id: row.id,
    code: row.code,
    name: row.name,
    batchCount: row._count.batches,
    courseCount: row._count.courses,
    teacherCount: row._count.teachers,
  }));
}

export async function createDepartment(
  input: { code: string; name: string },
  audit: AuditActor,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const clash = await tx.department.findUnique({ where: { code: input.code } });
    if (clash) {
      throw AppError.conflict(`Department ${input.code} already exists.`, 'DEPARTMENT_EXISTS', [
        { path: 'code', message: 'Already exists.' },
      ]);
    }
    const created = await tx.department.create({ data: input });
    await recordAudit(tx, {
      ...audit,
      action: 'department.created',
      entityType: 'Department',
      entityId: created.id,
      summary: `Added department ${input.code} (${input.name}).`,
    });
  });
}

export async function renameDepartment(id: string, name: string, audit: AuditActor) {
  await prisma.$transaction(async (tx) => {
    const current = await tx.department.findUnique({ where: { id } });
    if (!current) throw AppError.notFound('Department not found.');
    if (current.name === name) return;
    await tx.department.update({ where: { id }, data: { name } });
    await recordAudit(tx, {
      ...audit,
      action: 'department.updated',
      entityType: 'Department',
      entityId: id,
      summary: `Renamed department ${current.code}.`,
      before: { name: current.name },
      after: { name },
    });
  });
}

// ───────────────────────────── Batches ─────────────────────────────

const batchInclude = {
  department: { select: { id: true, code: true } },
  _count: { select: { students: true, semesters: true } },
  semesters: {
    select: { id: true, yearLevel: true, term: true, status: true },
    orderBy: [{ yearLevel: 'desc' }, { term: 'desc' }],
  },
} satisfies Prisma.BatchInclude;

type BatchRow = Prisma.BatchGetPayload<{ include: typeof batchInclude }>;

function toBatchSummary(row: BatchRow): BatchSummary {
  const current =
    row.semesters.find((s) => s.status === 'ACTIVE') ??
    row.semesters.find((s) => s.status === 'UPCOMING') ??
    row.semesters[0];
  return {
    id: row.id,
    name: row.name,
    admissionSession: row.admissionSession,
    status: row.status,
    department: row.department,
    studentCount: row._count.students,
    semesterCount: row._count.semesters,
    currentSemester: current
      ? {
          id: current.id,
          code: semesterCode(current.yearLevel, current.term),
          status: current.status,
        }
      : null,
  };
}

export async function listBatches(departmentId?: string): Promise<BatchSummary[]> {
  const rows = await prisma.batch.findMany({
    where: departmentId ? { departmentId } : {},
    include: batchInclude,
    orderBy: [{ department: { code: 'asc' } }, { admissionSession: 'desc' }],
  });
  return rows.map(toBatchSummary);
}

async function semesterSummaries(batchId: string): Promise<SemesterSummary[]> {
  const semesters = await prisma.semester.findMany({
    where: { batchId },
    orderBy: [{ yearLevel: 'asc' }, { term: 'asc' }],
    include: {
      _count: { select: { offerings: true } },
      offerings: {
        select: { _count: { select: { enrollments: { where: { status: 'ENROLLED' } } } } },
      },
    },
  });
  return semesters.map((s) => ({
    id: s.id,
    code: semesterCode(s.yearLevel, s.term),
    yearLevel: s.yearLevel,
    term: s.term,
    academicSession: s.academicSession,
    status: s.status,
    startDate: fromDate(s.startDate),
    endDate: fromDate(s.endDate),
    offeringCount: s._count.offerings,
    enrollmentCount: s.offerings.reduce((sum, o) => sum + o._count.enrollments, 0),
  }));
}

export async function getBatch(id: string): Promise<BatchDetail> {
  const row = await prisma.batch.findUnique({ where: { id }, include: batchInclude });
  if (!row) throw AppError.notFound('Batch not found.');
  const [semesters, sections] = await Promise.all([
    semesterSummaries(id),
    prisma.studentProfile.groupBy({
      by: ['section'],
      where: { batchId: id },
      _count: true,
      orderBy: { section: 'asc' },
    }),
  ]);
  return {
    ...toBatchSummary(row),
    semesters,
    sections: sections.map((s) => ({ section: s.section, count: s._count })),
  };
}

async function assertBatchFree(
  db: Db,
  departmentId: string,
  name: string | undefined,
  session: string | undefined,
  exceptId?: string,
) {
  if (name) {
    const clash = await db.batch.findFirst({
      where: { departmentId, name: { equals: name, mode: 'insensitive' }, id: { not: exceptId } },
    });
    if (clash) {
      throw AppError.conflict('A batch with this name already exists.', 'BATCH_EXISTS', [
        { path: 'name', message: 'Already used in this department.' },
      ]);
    }
  }
  if (session) {
    const clash = await db.batch.findFirst({
      where: { departmentId, admissionSession: session, id: { not: exceptId } },
    });
    if (clash) {
      throw AppError.conflict(
        `${clash.name} already has admission session ${session}.`,
        'BATCH_EXISTS',
        [{ path: 'admissionSession', message: `Already used by ${clash.name}.` }],
      );
    }
  }
}

export async function createBatch(input: CreateBatchRequest, audit: AuditActor): Promise<string> {
  return prisma.$transaction(async (tx) => {
    const department = await tx.department.findUnique({ where: { id: input.departmentId } });
    if (!department) {
      throw AppError.badRequest('That department does not exist.', [
        { path: 'departmentId', message: 'Choose a department from the list.' },
      ]);
    }
    await assertBatchFree(tx, input.departmentId, input.name, input.admissionSession);
    const batch = await tx.batch.create({ data: input });
    await recordAudit(tx, {
      ...audit,
      action: 'batch.created',
      entityType: 'Batch',
      entityId: batch.id,
      batchId: batch.id,
      summary: `Added batch ${batch.name} (${batch.admissionSession}).`,
    });
    return batch.id;
  });
}

export async function updateBatch(id: string, input: UpdateBatchRequest, audit: AuditActor) {
  await prisma.$transaction(async (tx) => {
    const current = await tx.batch.findUnique({ where: { id } });
    if (!current) throw AppError.notFound('Batch not found.');
    const data: Prisma.BatchUpdateInput = {};
    const before: Record<string, string> = {};
    const after: Record<string, string> = {};
    for (const key of ['name', 'admissionSession', 'status'] as const) {
      const next = input[key];
      if (next !== undefined && next !== current[key]) {
        (data as Record<string, string>)[key] = next;
        before[key] = current[key];
        after[key] = next;
      }
    }
    if (Object.keys(after).length === 0) return;
    await assertBatchFree(tx, current.departmentId, after.name, after.admissionSession, current.id);
    await tx.batch.update({ where: { id }, data });
    await recordAudit(tx, {
      ...audit,
      action: 'batch.updated',
      entityType: 'Batch',
      entityId: id,
      batchId: id,
      summary: `Updated ${Object.keys(after).join(', ')} of batch ${current.name}.`,
      before,
      after,
    });
  });
}

// ───────────────────────────── Semesters ─────────────────────────────

async function assertNoOtherActive(db: Db, batchId: string, exceptId?: string) {
  const active = await db.semester.findFirst({
    where: { batchId, status: 'ACTIVE', id: { not: exceptId } },
  });
  if (active) {
    throw AppError.conflict(
      `Semester ${semesterCode(active.yearLevel, active.term)} of this batch is still running. Mark it completed first.`,
      'SEMESTER_ACTIVE_EXISTS',
      [{ path: 'status', message: 'Another semester of this batch is running.' }],
    );
  }
}

export async function createSemester(
  batchId: string,
  input: CreateSemesterRequest,
  audit: AuditActor,
): Promise<string> {
  return prisma.$transaction(async (tx) => {
    const batch = await tx.batch.findUnique({ where: { id: batchId } });
    if (!batch) throw AppError.notFound('Batch not found.');
    const code = semesterCode(input.yearLevel, input.term);
    const clash = await tx.semester.findUnique({
      where: {
        batchId_yearLevel_term: { batchId, yearLevel: input.yearLevel, term: input.term },
      },
    });
    if (clash) {
      throw AppError.conflict(`${batch.name} already has semester ${code}.`, 'SEMESTER_EXISTS', [
        { path: 'term', message: 'This semester already exists.' },
      ]);
    }
    if (input.status === 'ACTIVE') await assertNoOtherActive(tx, batchId);

    const semester = await tx.semester.create({
      data: {
        batchId,
        yearLevel: input.yearLevel,
        term: input.term,
        academicSession: input.academicSession,
        startDate: input.startDate ? toDate(input.startDate) : null,
        endDate: input.endDate ? toDate(input.endDate) : null,
        status: input.status,
      },
    });
    await recordAudit(tx, {
      ...audit,
      action: 'semester.created',
      entityType: 'Semester',
      entityId: semester.id,
      semesterId: semester.id,
      batchId,
      summary: `Added semester ${code} for ${batch.name}.`,
      after: { status: input.status, startDate: input.startDate, endDate: input.endDate },
    });
    return semester.id;
  });
}

export async function updateSemester(id: string, input: UpdateSemesterRequest, audit: AuditActor) {
  await prisma.$transaction(async (tx) => {
    const current = await tx.semester.findUnique({ where: { id }, include: { batch: true } });
    if (!current) throw AppError.notFound('Semester not found.');
    if (current.status === 'ARCHIVED') {
      throw AppError.conflict(
        'This semester is archived and can no longer be changed.',
        'ARCHIVED',
      );
    }

    const next = {
      academicSession: input.academicSession ?? current.academicSession,
      startDate: input.startDate === undefined ? fromDate(current.startDate) : input.startDate,
      endDate: input.endDate === undefined ? fromDate(current.endDate) : input.endDate,
      status: input.status ?? current.status,
    };
    if ((next.startDate === null) !== (next.endDate === null)) {
      throw AppError.badRequest('Give both dates, or neither.', [
        { path: 'endDate', message: 'Give both dates, or neither.' },
      ]);
    }
    if (next.startDate && next.endDate && next.endDate <= next.startDate) {
      throw AppError.badRequest('The end date must be after the start date.', [
        { path: 'endDate', message: 'Must be after the start date.' },
      ]);
    }
    if (next.status === 'ACTIVE' && !next.startDate) {
      throw AppError.badRequest('A running semester needs its start and end dates.', [
        { path: 'startDate', message: 'Required for a running semester.' },
      ]);
    }
    if (next.status === 'ACTIVE' && current.status !== 'ACTIVE') {
      await assertNoOtherActive(tx, current.batchId, id);
    }

    const before = {
      academicSession: current.academicSession,
      startDate: fromDate(current.startDate),
      endDate: fromDate(current.endDate),
      status: current.status,
    };
    const changed = (Object.keys(next) as (keyof typeof next)[]).filter(
      (key) => next[key] !== before[key],
    );
    if (changed.length === 0) return;

    await tx.semester.update({
      where: { id },
      data: {
        academicSession: next.academicSession,
        startDate: next.startDate ? toDate(next.startDate) : null,
        endDate: next.endDate ? toDate(next.endDate) : null,
        status: next.status,
        completedAt:
          next.status === 'COMPLETED' && current.status !== 'COMPLETED'
            ? new Date()
            : next.status === 'COMPLETED'
              ? current.completedAt
              : null,
      },
    });
    // Dated class sessions follow the semester's dates and status.
    if (changed.some((key) => key === 'startDate' || key === 'endDate' || key === 'status')) {
      await syncSemesterSessions(tx, id);
    }
    await recordAudit(tx, {
      ...audit,
      action: 'semester.updated',
      entityType: 'Semester',
      entityId: id,
      semesterId: id,
      batchId: current.batchId,
      summary: `Updated ${changed.join(', ')} of semester ${semesterCode(current.yearLevel, current.term)} (${current.batch.name}).`,
      before: Object.fromEntries(changed.map((key) => [key, before[key]])),
      after: Object.fromEntries(changed.map((key) => [key, next[key]])),
    });
  });
}
