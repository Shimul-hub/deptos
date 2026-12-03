import { Router } from 'express';
import multer from 'multer';
import {
  IMPORT_MAX_FILE_BYTES,
  importKindSchema,
  importOptionsSchema,
  type ImportResult,
} from '@damp/shared';
import { auditActor } from '../../../lib/audit';
import { AppError } from '../../../lib/errors';
import { requirePermission } from '../../../lib/permissions/authorize';
import { importTemplate, runImport } from './import.service';

/** Bulk onboarding of students and teachers from a spreadsheet (PRD section 37). */
export const importRouter = Router();

importRouter.use(requirePermission('user.manage'));

// The file is held in memory only for the length of the request; nothing is
// written to disk.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: IMPORT_MAX_FILE_BYTES, files: 1, fields: 20 },
});

importRouter.post('/', upload.single('file'), async (req, res) => {
  const options = importOptionsSchema.parse(req.body);
  if (!req.file) {
    throw AppError.badRequest('Choose a file to upload.', [
      { path: 'file', message: 'No file was received.' },
    ]);
  }
  const result = await runImport(
    { buffer: req.file.buffer, originalName: req.file.originalname.slice(0, 200) },
    options,
    auditActor(req),
  );
  res.json(result satisfies ImportResult);
});

importRouter.get('/template', (req, res) => {
  const kind = importKindSchema.parse(req.query.kind);
  res
    .type('text/csv')
    .attachment(kind === 'STUDENTS' ? 'students-template.csv' : 'teachers-template.csv')
    .send(importTemplate(kind));
});
