// Turns a course distribution sheet into catalogue courses, batches,
// semesters and course offerings with their teachers. Preview first; the
// same plan is saved in one transaction on commit.
import {
  semesterCode,
  type CourseImportOptions,
  type CourseImportResult,
  type CourseImportRow,
  type SemesterStatus,
} from '@damp/shared';
import { recordAudit, type AuditActor } from '../../../lib/audit';
import { prisma } from '../../../lib/prisma';
import { readTable } from '../../admin/import/spreadsheet';
import { deriveCourseType } from '../courses.service';
import { homeDepartmentCode, toDate } from '../structure.service';
import { parseDistribution, semesterLabel, type DistributionRow } from './parse-distribution';

interface UploadedFile {
  buffer: Buffer;
  originalName: string;
}

interface CoursePlan {
  code: string;
  title: string;
  credits: number;
  theoryHours: number | null;
  labHours: number | null;
  yearLevel: number;
  term: number;
  departmentCode: string;
  existingId: string | null;
  update: Record<string, unknown> | null;
}

interface BatchPlan {
  key: string;
  departmentCode: string;
  session: string;
  name: string;
  existingId: string | null;
}

interface SemesterPlan {
  key: string;
  batchKey: string;
  yearLevel: number;
  term: number;
  session: string;
  existingId: string | null;
  status: SemesterStatus;
}

interface OfferingPlan {
  row: CourseImportRow;
  semesterKey: string;
  code: string;
  section: string;
  credits: number;
  existingId: string | null;
  /** Initials of teachers to attach (in order; the first becomes primary if none is). */
  teachers: string[];
}

const batchName = (departmentCode: string, session: string) =>
  `${departmentCode} ${session.slice(0, 4)}`;

const sameNumber = (a: unknown, b: number | null) =>
  (a === null || a === undefined ? null : Number(a)) === b;

export async function runCourseImport(
  file: UploadedFile,
  options: CourseImportOptions,
  audit: AuditActor,
): Promise<CourseImportResult> {
  const table = await readTable(file.buffer, file.originalName, options.sheet);
  const homeCode = await homeDepartmentCode();
  const { rows: parsed, notes } = parseDistribution(table, homeCode);

  const valid = parsed.filter((row) => row.errors.length === 0) as (DistributionRow & {
    code: string;
    credits: number;
    semester: NonNullable<DistributionRow['semester']>;
    audience: string;
  })[];

  // ── Load what already exists ────────────────────────────────────
  const codes = [...new Set(valid.map((r) => r.code))];
  const initials = [...new Set(valid.flatMap((r) => r.teachers))];
  const [departments, existingCourses, teachers, batches] = await Promise.all([
    prisma.department.findMany({ select: { id: true, code: true } }),
    prisma.course.findMany({ where: { code: { in: codes } } }),
    prisma.teacherProfile.findMany({
      where: { initials: { in: initials } },
      select: { id: true, initials: true },
    }),
    prisma.batch.findMany({
      select: {
        id: true,
        admissionSession: true,
        department: { select: { code: true } },
        semesters: { select: { id: true, yearLevel: true, term: true, status: true } },
      },
    }),
  ]);
  const departmentIds = new Map(departments.map((d) => [d.code, d.id]));
  const courseByCode = new Map(existingCourses.map((c) => [c.code, c]));
  const teacherByInitials = new Map(teachers.map((t) => [t.initials!, t.id]));
  const batchByKey = new Map(batches.map((b) => [`${b.department.code}|${b.admissionSession}`, b]));

  const newDepartments = new Set<string>();
  const newTeachers = new Set<string>();
  const unknownTeachers = new Set<string>();
  const coursePlans = new Map<string, CoursePlan>();
  const batchPlans = new Map<string, BatchPlan>();
  const semesterPlans = new Map<string, SemesterPlan>();
  const offeringPlans: OfferingPlan[] = [];
  /** Batches that already have, or will get, a running semester. */
  const batchesWithActive = new Set(
    batches.filter((b) => b.semesters.some((s) => s.status === 'ACTIVE')).map((b) => b.id),
  );
  const activatedBatchKeys = new Set<string>();

  const rows: CourseImportRow[] = parsed.map((r) => ({
    rowNumber: r.rowNumber,
    action: 'SKIP',
    semester: r.semester ? semesterLabel(r.semester) : null,
    audience: r.audience,
    code: r.code,
    title: r.title,
    credits: r.credits,
    hours: r.hoursText,
    teachers: r.teachers,
    errors: [...r.errors],
    warnings: [...r.warnings],
    changes: [],
  }));
  const rowFor = new Map(parsed.map((r, index) => [r, rows[index]!]));

  for (const source of valid) {
    const row = rowFor.get(source)!;
    const ownerCode = source.code.split(' ')[0]!;
    for (const deptCode of [ownerCode, source.audience]) {
      if (!departmentIds.has(deptCode)) newDepartments.add(deptCode);
    }

    // Course in the catalogue.
    let course = coursePlans.get(source.code);
    if (!course) {
      const existing = courseByCode.get(source.code);
      course = {
        code: source.code,
        title: source.title,
        credits: source.credits,
        theoryHours: source.theoryHours,
        labHours: source.labHours,
        yearLevel: source.semester.yearLevel,
        term: source.semester.term,
        departmentCode: ownerCode,
        existingId: existing?.id ?? null,
        update: null,
      };
      if (existing) {
        const differences: string[] = [];
        const update: Record<string, unknown> = {};
        if (existing.title !== source.title) {
          differences.push(`Title: ${existing.title} → ${source.title}`);
          update.title = source.title;
        }
        if (!sameNumber(existing.credits, source.credits)) {
          differences.push(`Credits: ${Number(existing.credits)} → ${source.credits}`);
          update.credits = source.credits;
        }
        if (
          source.hoursText &&
          (!sameNumber(existing.theoryHours, source.theoryHours) ||
            !sameNumber(existing.labHours, source.labHours))
        ) {
          differences.push(
            `Hours: ${existing.theoryHours ?? '?'}+${existing.labHours ?? '?'} → ${source.theoryHours}+${source.labHours}`,
          );
          update.theoryHours = source.theoryHours;
          update.labHours = source.labHours;
        }
        if (differences.length > 0) {
          if (options.updateExisting) {
            course.update = update;
            row.changes.push(...differences);
          } else {
            row.warnings.push(
              `The catalogue already has ${source.code} with different details (${differences.join('; ')}). Tick "Update existing courses" to apply the sheet's values.`,
            );
          }
        }
      }
      coursePlans.set(source.code, course);
    } else if (course.title !== source.title || course.credits !== source.credits) {
      row.warnings.push(
        `${source.code} appears earlier in the sheet with other details; the first one is used.`,
      );
    }

    // Batch of the students taking it.
    const batchKey = `${source.audience}|${source.semester.session}`;
    if (!batchPlans.has(batchKey)) {
      const existing = batchByKey.get(batchKey);
      batchPlans.set(batchKey, {
        key: batchKey,
        departmentCode: source.audience,
        session: source.semester.session,
        name: batchName(source.audience, source.semester.session),
        existingId: existing?.id ?? null,
      });
    }
    const batchPlan = batchPlans.get(batchKey)!;

    // Semester of that batch.
    const semesterKey = `${batchKey}|${source.semester.yearLevel}-${source.semester.term}`;
    if (!semesterPlans.has(semesterKey)) {
      const existing = batchByKey
        .get(batchKey)
        ?.semesters.find(
          (s) => s.yearLevel === source.semester.yearLevel && s.term === source.semester.term,
        );
      let status: SemesterStatus = existing?.status ?? 'UPCOMING';
      if (!existing && options.activate && options.startDate) {
        const blocked =
          (batchPlan.existingId && batchesWithActive.has(batchPlan.existingId)) ||
          activatedBatchKeys.has(batchKey);
        if (blocked) {
          row.warnings.push(
            `${batchPlan.name} already has a running semester, so ${semesterCode(source.semester.yearLevel, source.semester.term)} is added as upcoming.`,
          );
        } else {
          status = 'ACTIVE';
          activatedBatchKeys.add(batchKey);
        }
      }
      semesterPlans.set(semesterKey, {
        key: semesterKey,
        batchKey,
        yearLevel: source.semester.yearLevel,
        term: source.semester.term,
        session: source.semester.session,
        existingId: existing?.id ?? null,
        status,
      });
    }

    // Teachers.
    const attach: string[] = [];
    for (const code of source.teachers) {
      if (teacherByInitials.has(code)) attach.push(code);
      else if (options.createMissingTeachers) {
        newTeachers.add(code);
        attach.push(code);
      } else {
        unknownTeachers.add(code);
        row.warnings.push(`No teacher with initials ${code}; the course is added without them.`);
      }
    }

    offeringPlans.push({
      row,
      semesterKey,
      code: source.code,
      section: source.semester.section,
      credits: source.credits,
      existingId: null,
      teachers: attach,
    });
  }

  // Which offerings already exist, and which of their teachers are missing.
  const existingSemesterIds = [...semesterPlans.values()].flatMap((s) =>
    s.existingId ? [s.existingId] : [],
  );
  const existingOfferings = await prisma.courseOffering.findMany({
    where: { semesterId: { in: existingSemesterIds } },
    select: {
      id: true,
      section: true,
      semesterId: true,
      course: { select: { code: true } },
      teachers: { select: { teacher: { select: { initials: true } } } },
    },
  });
  for (const plan of offeringPlans) {
    const semester = semesterPlans.get(plan.semesterKey)!;
    const existing = existingOfferings.find(
      (o) =>
        o.semesterId === semester.existingId &&
        o.course.code === plan.code &&
        o.section === plan.section,
    );
    const courseChanged =
      coursePlans.get(plan.code)!.update !== null && plan.row.changes.length > 0;
    if (!existing) {
      plan.row.action = 'CREATE';
      continue;
    }
    plan.existingId = existing.id;
    const current = new Set(existing.teachers.map((t) => t.teacher.initials));
    plan.teachers = plan.teachers.filter((code) => !current.has(code));
    for (const code of plan.teachers) plan.row.changes.push(`Add teacher ${code}`);
    plan.row.action = plan.teachers.length > 0 || courseChanged ? 'UPDATE' : 'UNCHANGED';
  }

  const count = (action: CourseImportRow['action']) =>
    rows.filter((r) => r.action === action).length;
  const result: CourseImportResult = {
    mode: options.mode,
    fileName: file.originalName,
    sheetName: table.sheetName,
    sheetNames: table.sheetNames,
    counts: {
      rows: rows.length,
      offeringsCreate: count('CREATE'),
      offeringsUpdate: count('UPDATE'),
      offeringsUnchanged: count('UNCHANGED'),
      skip: count('SKIP'),
      coursesCreate: [...coursePlans.values()].filter((c) => !c.existingId).length,
      coursesUpdate: [...coursePlans.values()].filter((c) => c.existingId && c.update).length,
      withWarnings: rows.filter((r) => r.warnings.length > 0).length,
    },
    newDepartments: [...newDepartments].sort(),
    newBatches: [...batchPlans.values()]
      .filter((b) => !b.existingId)
      .map((b) => ({ name: b.name, session: b.session, departmentCode: b.departmentCode })),
    newSemesters: [...semesterPlans.values()]
      .filter((s) => !s.existingId)
      .map((s) => ({
        label: `${batchPlans.get(s.batchKey)!.name} · ${s.yearLevel}/${s.term}`,
        status: s.status,
      })),
    notes,
    newTeachers: [...newTeachers].sort(),
    unknownTeachers: [...unknownTeachers].sort(),
    rows,
  };

  const nothingToDo =
    result.counts.offeringsCreate +
      result.counts.offeringsUpdate +
      result.counts.coursesCreate +
      result.counts.coursesUpdate ===
    0;
  if (options.mode === 'preview' || nothingToDo) return result;

  // ── Save ─────────────────────────────────────────────────────────
  await prisma.$transaction(
    async (tx) => {
      for (const code of newDepartments) {
        const created = await tx.department.create({ data: { code, name: code } });
        departmentIds.set(code, created.id);
      }
      const homeId = departmentIds.get(homeCode)!;

      for (const code of newTeachers) {
        const user = await tx.user.create({
          data: {
            fullName: code,
            roles: { create: [{ role: 'TEACHER', grantedById: audit.actorId }] },
            teacherProfile: {
              create: { initials: code, designation: 'Teacher', departmentId: homeId },
            },
          },
          include: { teacherProfile: true },
        });
        teacherByInitials.set(code, user.teacherProfile!.id);
      }

      const courseIds = new Map<string, string>();
      for (const plan of coursePlans.values()) {
        if (plan.existingId) {
          courseIds.set(plan.code, plan.existingId);
          if (plan.update)
            await tx.course.update({ where: { id: plan.existingId }, data: plan.update });
          continue;
        }
        const created = await tx.course.create({
          data: {
            code: plan.code,
            title: plan.title,
            credits: plan.credits,
            theoryHours: plan.theoryHours,
            labHours: plan.labHours,
            yearLevel: plan.yearLevel,
            term: plan.term,
            type: deriveCourseType(plan.title, plan.theoryHours, plan.labHours),
            departmentId: departmentIds.get(plan.departmentCode)!,
          },
        });
        courseIds.set(plan.code, created.id);
      }

      const batchIds = new Map<string, string>();
      for (const plan of batchPlans.values()) {
        if (plan.existingId) {
          batchIds.set(plan.key, plan.existingId);
          continue;
        }
        const created = await tx.batch.create({
          data: {
            departmentId: departmentIds.get(plan.departmentCode)!,
            name: plan.name,
            admissionSession: plan.session,
          },
        });
        batchIds.set(plan.key, created.id);
      }

      const semesterIds = new Map<string, string>();
      for (const plan of semesterPlans.values()) {
        if (plan.existingId) {
          semesterIds.set(plan.key, plan.existingId);
          continue;
        }
        const created = await tx.semester.create({
          data: {
            batchId: batchIds.get(plan.batchKey)!,
            yearLevel: plan.yearLevel,
            term: plan.term,
            academicSession: plan.session,
            startDate: options.startDate ? toDate(options.startDate) : null,
            endDate: options.endDate ? toDate(options.endDate) : null,
            status: plan.status,
          },
        });
        semesterIds.set(plan.key, created.id);
      }

      for (const plan of offeringPlans) {
        if (plan.row.action === 'UNCHANGED') continue;
        let offeringId = plan.existingId;
        let hasPrimary = false;
        if (!offeringId) {
          const created = await tx.courseOffering.create({
            data: {
              courseId: courseIds.get(plan.code)!,
              semesterId: semesterIds.get(plan.semesterKey)!,
              section: plan.section,
              credits: plan.credits,
            },
          });
          offeringId = created.id;
        } else {
          hasPrimary =
            (await tx.offeringTeacher.count({ where: { offeringId, isPrimary: true } })) > 0;
        }
        for (const code of plan.teachers) {
          await tx.offeringTeacher.create({
            data: { offeringId, teacherId: teacherByInitials.get(code)!, isPrimary: !hasPrimary },
          });
          hasPrimary = true;
        }
      }

      await recordAudit(tx, {
        ...audit,
        action: 'course.import',
        entityType: 'Department',
        entityId: homeId,
        summary: `Imported the course distribution "${file.originalName}": ${result.counts.offeringsCreate} course offering(s) added, ${result.counts.offeringsUpdate} updated, ${result.counts.coursesCreate} new catalogue course(s), ${result.counts.skip} row(s) skipped.`,
        after: {
          file: file.originalName,
          sheet: table.sheetName,
          counts: result.counts,
          newDepartments: result.newDepartments,
          newBatches: result.newBatches.map((b) => b.name),
          newSemesters: result.newSemesters.map((s) => s.label),
          newTeachers: result.newTeachers,
        },
      });
    },
    { maxWait: 10_000, timeout: 120_000 },
  );

  return result;
}
