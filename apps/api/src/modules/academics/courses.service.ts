// The course catalogue: courses that exist across semesters (PRD section 13).
import {
  normalizeCourseCode,
  type Course,
  type CourseList,
  type CourseType,
  type CreateCourseRequest,
  type UpdateCourseRequest,
} from '@damp/shared';
import type { Prisma } from '../../generated/prisma/client';
import { recordAudit, type AuditActor, type Db } from '../../lib/audit';
import { AppError } from '../../lib/errors';
import { prisma } from '../../lib/prisma';

const courseInclude = {
  department: { select: { id: true, code: true } },
  _count: { select: { offerings: true } },
} satisfies Prisma.CourseInclude;

type CourseRow = Prisma.CourseGetPayload<{ include: typeof courseInclude }>;

const num = (value: Prisma.Decimal | null) => (value === null ? null : Number(value));

export function toCourse(row: CourseRow): Course {
  return {
    id: row.id,
    code: row.code,
    title: row.title,
    credits: Number(row.credits),
    type: row.type,
    theoryHours: num(row.theoryHours),
    labHours: num(row.labHours),
    yearLevel: row.yearLevel,
    term: row.term,
    description: row.description,
    isActive: row.isActive,
    department: row.department,
    offeringCount: row._count.offerings,
  };
}

/** A sensible type from the title and the weekly hours ("0+3" is a lab). */
export function deriveCourseType(
  title: string,
  theoryHours: number | null,
  labHours: number | null,
): CourseType {
  if (/\b(project|thesis|internship)\b/i.test(title)) return 'PROJECT';
  if (/\bviva\b/i.test(title)) return 'VIVA';
  if (/\blab(oratory)?\b/i.test(title)) return 'LAB';
  if ((theoryHours ?? 0) === 0 && (labHours ?? 0) > 0) return 'LAB';
  return 'THEORY';
}

export async function listCourses(query: {
  search?: string;
  departmentId?: string;
  yearLevel?: number;
  includeInactive?: 'true' | 'false';
  page: number;
  pageSize: number;
}): Promise<CourseList> {
  const conditions: Prisma.CourseWhereInput[] = [];
  if (query.search) {
    const normalized = normalizeCourseCode(query.search);
    // Digits typed without the inner space ("06131133") match "0613 1133".
    const digits = query.search.replace(/\s+/g, '');
    const spaced = /^[0-9]{5,8}[A-Za-z]?$/.test(digits)
      ? `${digits.slice(0, 4)} ${digits.slice(4)}`
      : null;
    conditions.push({
      OR: [
        { code: { contains: query.search, mode: 'insensitive' } },
        { title: { contains: query.search, mode: 'insensitive' } },
        ...(normalized ? [{ code: normalized }] : []),
        ...(spaced ? [{ code: { contains: spaced, mode: 'insensitive' as const } }] : []),
      ],
    });
  }
  if (query.departmentId) conditions.push({ departmentId: query.departmentId });
  if (query.yearLevel) conditions.push({ yearLevel: query.yearLevel });
  if (query.includeInactive !== 'true') conditions.push({ isActive: true });
  const where = { AND: conditions };

  const [total, rows] = await Promise.all([
    prisma.course.count({ where }),
    prisma.course.findMany({
      where,
      include: courseInclude,
      orderBy: [{ code: 'asc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
  ]);
  return { items: rows.map(toCourse), total, page: query.page, pageSize: query.pageSize };
}

export async function getCourse(id: string): Promise<Course> {
  const row = await prisma.course.findUnique({ where: { id }, include: courseInclude });
  if (!row) throw AppError.notFound('Course not found.');
  return toCourse(row);
}

/** The department that owns a code: "EEE 0713 1109D" belongs to EEE. */
async function departmentForCode(db: Db, code: string, explicitId?: string) {
  if (explicitId) {
    const department = await db.department.findUnique({ where: { id: explicitId } });
    if (!department) {
      throw AppError.badRequest('That department does not exist.', [
        { path: 'departmentId', message: 'Choose a department from the list.' },
      ]);
    }
    return department;
  }
  const prefix = code.split(' ')[0]!;
  const department = await db.department.findUnique({ where: { code: prefix } });
  if (!department) {
    throw AppError.badRequest(
      `There is no department ${prefix}. Add it on the Batches & semesters page, or choose the department.`,
      [{ path: 'departmentId', message: `Department ${prefix} does not exist.` }],
    );
  }
  return department;
}

async function assertCodeFree(db: Db, code: string, exceptId?: string) {
  const clash = await db.course.findUnique({ where: { code } });
  if (clash && clash.id !== exceptId) {
    throw AppError.conflict(`${code} is already in the catalogue.`, 'COURSE_EXISTS', [
      { path: 'code', message: 'Already in the catalogue.' },
    ]);
  }
}

export async function createCourse(input: CreateCourseRequest, audit: AuditActor): Promise<string> {
  return prisma.$transaction(async (tx) => {
    await assertCodeFree(tx, input.code);
    const department = await departmentForCode(tx, input.code, input.departmentId);
    const { departmentId: _ignored, ...fields } = input;
    const course = await tx.course.create({ data: { ...fields, departmentId: department.id } });
    await recordAudit(tx, {
      ...audit,
      action: 'course.created',
      entityType: 'Course',
      entityId: course.id,
      summary: `Added ${course.code} ${course.title} to the catalogue.`,
      after: { credits: input.credits, type: input.type },
    });
    return course.id;
  });
}

export async function updateCourse(id: string, input: UpdateCourseRequest, audit: AuditActor) {
  await prisma.$transaction(async (tx) => {
    const current = await tx.course.findUnique({ where: { id } });
    if (!current) throw AppError.notFound('Course not found.');

    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    const view = {
      code: current.code,
      title: current.title,
      credits: Number(current.credits),
      type: current.type,
      theoryHours: num(current.theoryHours),
      labHours: num(current.labHours),
      yearLevel: current.yearLevel,
      term: current.term,
      description: current.description,
      isActive: current.isActive,
    };
    for (const key of Object.keys(view) as (keyof typeof view)[]) {
      const next = input[key];
      if (next !== undefined && next !== view[key]) {
        before[key] = view[key];
        after[key] = next;
      }
    }
    if (Object.keys(after).length === 0) return;
    if (after.code !== undefined) await assertCodeFree(tx, after.code as string, id);

    await tx.course.update({ where: { id }, data: after as Prisma.CourseUpdateInput });
    await recordAudit(tx, {
      ...audit,
      action: 'course.updated',
      entityType: 'Course',
      entityId: id,
      summary: `Updated ${Object.keys(after).join(', ')} of ${current.code}. Past semesters keep their own credits.`,
      before: before as Prisma.InputJsonValue,
      after: after as Prisma.InputJsonValue,
    });
  });
}
