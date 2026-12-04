import { Router } from 'express';
import multer from 'multer';
import {
  IMPORT_MAX_FILE_BYTES,
  courseImportOptionsSchema,
  type CourseImportResult,
} from '@damp/shared';
import { auditActor } from '../../../lib/audit';
import { AppError } from '../../../lib/errors';
import { requirePermission } from '../../../lib/permissions/authorize';
import { runCourseImport } from './course-import.service';

/** Import of the department's course distribution sheet. */
export const courseImportRouter = Router();

courseImportRouter.use(requirePermission('course.manage'));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: IMPORT_MAX_FILE_BYTES, files: 1, fields: 20 },
});

courseImportRouter.post('/', upload.single('file'), async (req, res) => {
  const options = courseImportOptionsSchema.parse(req.body);
  if (!req.file) {
    throw AppError.badRequest('Choose a file to upload.', [
      { path: 'file', message: 'No file was received.' },
    ]);
  }
  const result = await runCourseImport(
    { buffer: req.file.buffer, originalName: req.file.originalname.slice(0, 200) },
    options,
    auditActor(req),
  );
  res.json(result satisfies CourseImportResult);
});
