import { Router } from 'express';
import { z } from 'zod';
import {
  createRoomRequestSchema,
  routineSettingsSchema,
  saveRoutineEntryRequestSchema,
  updateRoomRequestSchema,
  type Room,
  type RoutineEntry,
  type RoutineSemester,
  type RoutineSemesterList,
  type RoutineSettings,
} from '@damp/shared';
import { auditActor } from '../../lib/audit';
import { requirePermission, uuidParam } from '../../lib/permissions/authorize';
import * as rooms from './rooms.service';
import * as routine from './routine.service';

/** Administrator management of rooms and the weekly routine (PRD sections 6 and 9). */
export const routineAdminRouter = Router();

// ── Rooms ──────────────────────────────────────────────────────────

const roomListQuery = z.object({ includeInactive: z.enum(['true', 'false']).optional() });

routineAdminRouter.get('/rooms', requirePermission('room.manage'), async (req, res) => {
  const { includeInactive } = roomListQuery.parse(req.query);
  res.json({ items: (await rooms.listRooms(includeInactive === 'true')) satisfies Room[] });
});

routineAdminRouter.post('/rooms', requirePermission('room.manage'), async (req, res) => {
  const id = await rooms.createRoom(createRoomRequestSchema.parse(req.body), auditActor(req));
  res.status(201).json((await rooms.getRoom(id)) satisfies Room);
});

routineAdminRouter.patch('/rooms/:roomId', requirePermission('room.manage'), async (req, res) => {
  const id = uuidParam(req, 'roomId');
  await rooms.updateRoom(id, updateRoomRequestSchema.parse(req.body), auditActor(req));
  res.json((await rooms.getRoom(id)) satisfies Room);
});

// ── Routine ────────────────────────────────────────────────────────

routineAdminRouter.get(
  '/routine/settings',
  requirePermission('routine.manage'),
  async (_req, res) => {
    res.json((await routine.getRoutineSettings()) satisfies RoutineSettings);
  },
);

routineAdminRouter.put(
  '/routine/settings',
  requirePermission('settings.manage'),
  async (req, res) => {
    await routine.saveRoutineSettings(routineSettingsSchema.parse(req.body), auditActor(req));
    res.json((await routine.getRoutineSettings()) satisfies RoutineSettings);
  },
);

routineAdminRouter.get(
  '/routine/semesters',
  requirePermission('routine.manage'),
  async (_req, res) => {
    res.json((await routine.listRoutineSemesters()) satisfies RoutineSemesterList);
  },
);

routineAdminRouter.get(
  '/routine/semesters/:semesterId',
  requirePermission('routine.manage'),
  async (req, res) => {
    const id = uuidParam(req, 'semesterId');
    res.json((await routine.getRoutineSemester(id)) satisfies RoutineSemester);
  },
);

routineAdminRouter.post(
  '/routine/entries',
  requirePermission('routine.manage'),
  async (req, res) => {
    const input = saveRoutineEntryRequestSchema.parse(req.body);
    res
      .status(201)
      .json((await routine.createEntry(input, auditActor(req))) satisfies RoutineEntry);
  },
);

routineAdminRouter.put(
  '/routine/entries/:entryId',
  requirePermission('routine.manage'),
  async (req, res) => {
    const input = saveRoutineEntryRequestSchema.parse(req.body);
    const entry = await routine.updateEntry(uuidParam(req, 'entryId'), input, auditActor(req));
    res.json(entry satisfies RoutineEntry);
  },
);

routineAdminRouter.delete(
  '/routine/entries/:entryId',
  requirePermission('routine.manage'),
  async (req, res) => {
    await routine.deleteEntry(uuidParam(req, 'entryId'), auditActor(req));
    res.status(204).end();
  },
);
