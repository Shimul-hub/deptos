import { Router } from 'express';
import { z } from 'zod';
import {
  addEnrollmentsRequestSchema,
  courseListQuerySchema,
  createBatchRequestSchema,
  createCourseRequestSchema,
  createDepartmentRequestSchema,
  createOfferingRequestSchema,
  createSemesterRequestSchema,
  setOfferingTeachersRequestSchema,
  updateBatchRequestSchema,
  updateCourseRequestSchema,
  updateDepartmentRequestSchema,
  updateEnrollmentRequestSchema,
  updateSemesterRequestSchema,
  type AcademicLookups,
  type BatchDetail,
  type Course,
  type CourseList,
  type EnrollmentResult,
  type OfferingDetail,
  type SemesterDetail,
} from '@damp/shared';
import { auditActor } from '../../lib/audit';
import { requirePermission, uuidParam } from '../../lib/permissions/authorize';
import { prisma } from '../../lib/prisma';
import * as courses from './courses.service';
import * as offerings from './offerings.service';
import * as structure from './structure.service';

/** Administrator management of the academic structure (PRD sections 5 and 40). */
export const academicsRouter = Router();

const param = (name: string) => (req: Parameters<typeof uuidParam>[0]) => uuidParam(req, name);
const batchId = param('batchId');
const semesterId = param('semesterId');
const offeringId = param('offeringId');

// ── Lookups for forms ──────────────────────────────────────────────

academicsRouter.get('/academics/lookups', requirePermission('batch.manage'), async (_req, res) => {
  const [departments, teachers, homeDepartmentCode] = await Promise.all([
    prisma.department.findMany({
      orderBy: { code: 'asc' },
      select: { id: true, code: true, name: true },
    }),
    prisma.teacherProfile.findMany({
      where: { isActive: true, user: { status: { not: 'SUSPENDED' } } },
      orderBy: [{ initials: 'asc' }, { user: { fullName: 'asc' } }],
      select: {
        id: true,
        initials: true,
        designation: true,
        department: { select: { code: true } },
        user: { select: { id: true, fullName: true } },
      },
    }),
    structure.homeDepartmentCode(),
  ]);
  const body: AcademicLookups = {
    homeDepartmentCode,
    departments,
    teachers: teachers.map((t) => ({
      id: t.id,
      userId: t.user.id,
      fullName: t.user.fullName,
      initials: t.initials,
      designation: t.designation,
      departmentCode: t.department.code,
    })),
  };
  res.json(body);
});

// ── Departments ────────────────────────────────────────────────────

academicsRouter.get('/departments', requirePermission('batch.manage'), async (_req, res) => {
  res.json({ items: await structure.listDepartments() });
});

academicsRouter.post('/departments', requirePermission('batch.manage'), async (req, res) => {
  await structure.createDepartment(createDepartmentRequestSchema.parse(req.body), auditActor(req));
  res.status(201).json({ items: await structure.listDepartments() });
});

academicsRouter.patch(
  '/departments/:departmentId',
  requirePermission('batch.manage'),
  async (req, res) => {
    const { name } = updateDepartmentRequestSchema.parse(req.body);
    await structure.renameDepartment(uuidParam(req, 'departmentId'), name, auditActor(req));
    res.json({ items: await structure.listDepartments() });
  },
);

// ── Batches ────────────────────────────────────────────────────────

const batchListQuery = z.object({ departmentId: z.uuid().optional() });

academicsRouter.get('/batches', requirePermission('batch.manage'), async (req, res) => {
  const { departmentId } = batchListQuery.parse(req.query);
  res.json({ items: await structure.listBatches(departmentId) });
});

academicsRouter.post('/batches', requirePermission('batch.manage'), async (req, res) => {
  const id = await structure.createBatch(createBatchRequestSchema.parse(req.body), auditActor(req));
  res.status(201).json((await structure.getBatch(id)) satisfies BatchDetail);
});

academicsRouter.get('/batches/:batchId', requirePermission('batch.manage'), async (req, res) => {
  res.json((await structure.getBatch(batchId(req))) satisfies BatchDetail);
});

academicsRouter.patch('/batches/:batchId', requirePermission('batch.manage'), async (req, res) => {
  const id = batchId(req);
  await structure.updateBatch(id, updateBatchRequestSchema.parse(req.body), auditActor(req));
  res.json((await structure.getBatch(id)) satisfies BatchDetail);
});

// ── Semesters ──────────────────────────────────────────────────────

academicsRouter.post(
  '/batches/:batchId/semesters',
  requirePermission('semester.manage'),
  async (req, res) => {
    const input = createSemesterRequestSchema.parse(req.body);
    const id = await structure.createSemester(batchId(req), input, auditActor(req));
    res.status(201).json((await offerings.getSemester(id)) satisfies SemesterDetail);
  },
);

academicsRouter.get(
  '/semesters/:semesterId',
  requirePermission('semester.manage'),
  async (req, res) => {
    res.json((await offerings.getSemester(semesterId(req))) satisfies SemesterDetail);
  },
);

academicsRouter.patch(
  '/semesters/:semesterId',
  requirePermission('semester.manage'),
  async (req, res) => {
    const id = semesterId(req);
    await structure.updateSemester(
      id,
      updateSemesterRequestSchema.parse(req.body),
      auditActor(req),
    );
    res.json((await offerings.getSemester(id)) satisfies SemesterDetail);
  },
);

academicsRouter.post(
  '/semesters/:semesterId/offerings',
  requirePermission('course.manage'),
  async (req, res) => {
    const input = createOfferingRequestSchema.parse(req.body);
    const id = await offerings.createOffering(semesterId(req), input, auditActor(req));
    res.status(201).json((await offerings.getOffering(id)) satisfies OfferingDetail);
  },
);

academicsRouter.post(
  '/semesters/:semesterId/enrol-batch',
  requirePermission('enrollment.manage'),
  async (req, res) => {
    const id = semesterId(req);
    const added = await offerings.enrolBatchInSemester(id, auditActor(req));
    res.json({ added, semester: (await offerings.getSemester(id)) satisfies SemesterDetail });
  },
);

// ── Course catalogue ───────────────────────────────────────────────

academicsRouter.get('/courses', requirePermission('course.manage'), async (req, res) => {
  res.json(
    (await courses.listCourses(courseListQuerySchema.parse(req.query))) satisfies CourseList,
  );
});

academicsRouter.post('/courses', requirePermission('course.manage'), async (req, res) => {
  const id = await courses.createCourse(createCourseRequestSchema.parse(req.body), auditActor(req));
  res.status(201).json((await courses.getCourse(id)) satisfies Course);
});

academicsRouter.patch(
  '/courses/:courseId',
  requirePermission('course.manage'),
  async (req, res) => {
    const id = uuidParam(req, 'courseId');
    await courses.updateCourse(id, updateCourseRequestSchema.parse(req.body), auditActor(req));
    res.json((await courses.getCourse(id)) satisfies Course);
  },
);

// ── Offerings, teachers and enrolment ──────────────────────────────

academicsRouter.get(
  '/offerings/:offeringId',
  requirePermission('enrollment.manage'),
  async (req, res) => {
    res.json((await offerings.getOffering(offeringId(req))) satisfies OfferingDetail);
  },
);

academicsRouter.delete(
  '/offerings/:offeringId',
  requirePermission('course.manage'),
  async (req, res) => {
    await offerings.deleteOffering(offeringId(req), auditActor(req));
    res.status(204).end();
  },
);

academicsRouter.put(
  '/offerings/:offeringId/teachers',
  requirePermission('course.manage'),
  async (req, res) => {
    const id = offeringId(req);
    const input = setOfferingTeachersRequestSchema.parse(req.body);
    await offerings.setOfferingTeachers(id, input, auditActor(req));
    res.json((await offerings.getOffering(id)) satisfies OfferingDetail);
  },
);

academicsRouter.post(
  '/offerings/:offeringId/enrollments',
  requirePermission('enrollment.manage'),
  async (req, res) => {
    const id = offeringId(req);
    const { registrationNos } = addEnrollmentsRequestSchema.parse(req.body);
    const result = await offerings.addEnrollments(id, registrationNos, auditActor(req));
    res.json({
      result: result satisfies EnrollmentResult,
      offering: (await offerings.getOffering(id)) satisfies OfferingDetail,
    });
  },
);

academicsRouter.post(
  '/offerings/:offeringId/enrol-batch',
  requirePermission('enrollment.manage'),
  async (req, res) => {
    const id = offeringId(req);
    const added = await offerings.enrolBatchInOffering(id, auditActor(req));
    res.json({ added, offering: (await offerings.getOffering(id)) satisfies OfferingDetail });
  },
);

academicsRouter.patch(
  '/enrollments/:enrollmentId',
  requirePermission('enrollment.manage'),
  async (req, res) => {
    const { status } = updateEnrollmentRequestSchema.parse(req.body);
    const id = await offerings.setEnrollmentStatus(
      uuidParam(req, 'enrollmentId'),
      status,
      auditActor(req),
    );
    res.json((await offerings.getOffering(id)) satisfies OfferingDetail);
  },
);
