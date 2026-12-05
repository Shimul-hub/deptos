import { Router } from 'express';
import {
  departmentRoutineQuerySchema,
  roomAvailabilityQuerySchema,
  scheduleRangeQuerySchema,
  type ClassSession,
  type DepartmentRoutine,
  type ScheduleChangesOverview,
  type ScheduleCheck,
  type SessionDetail,
  type MyRoutine,
  type Reservation,
  type ReservationList,
  type ReservationOptions,
  reservationListQuerySchema,
  type RoomAvailability,
  type RoomTimetable,
} from '@damp/shared';
import { auditActor } from '../../lib/audit';
import { requireActor, requirePermission, uuidParam } from '../../lib/permissions/authorize';
import * as reservations from './reservations.service';
import * as changes from './schedule-changes.service';
import * as schedule from './schedule.service';

/** The routine as students, teachers and CRs read it (PRD sections 9 and 10). */
export const scheduleRouter = Router();

scheduleRouter.get('/me', async (req, res) => {
  const actor = requireActor(req);
  const range = scheduleRangeQuerySchema.parse(req.query);
  res.json((await schedule.getMyRoutine(actor, range)) satisfies MyRoutine);
});

scheduleRouter.get(
  '/department',
  requirePermission('routine.view.department'),
  async (req, res) => {
    const query = departmentRoutineQuerySchema.parse(req.query);
    res.json(
      (await schedule.getDepartmentRoutine(requireActor(req), query)) satisfies DepartmentRoutine,
    );
  },
);

/** Room availability for everyone signed in. */
export const roomsRouter = Router();

roomsRouter.get('/availability', requirePermission('room.availability.view'), async (req, res) => {
  const query = roomAvailabilityQuerySchema.parse(req.query);
  res.json(
    (await schedule.getRoomAvailability(requireActor(req), query)) satisfies RoomAvailability,
  );
});

roomsRouter.get(
  '/:roomId/timetable',
  requirePermission('room.availability.view'),
  async (req, res) => {
    const range = scheduleRangeQuerySchema.parse(req.query);
    const timetable = await schedule.getRoomTimetable(
      requireActor(req),
      uuidParam(req, 'roomId'),
      range,
    );
    res.json(timetable satisfies RoomTimetable);
  },
);

// ── Reservations (PRD sections 10 and 11). Who may reserve what is decided in
// the service, since it depends on the purpose and the batch.

roomsRouter.get('/reservations', requirePermission('room.availability.view'), async (req, res) => {
  const query = reservationListQuerySchema.parse(req.query);
  res.json(
    (await reservations.listReservations(requireActor(req), query)) satisfies ReservationList,
  );
});

roomsRouter.get('/reservations/options', async (req, res) => {
  res.json(
    (await reservations.getReservationOptions(requireActor(req))) satisfies ReservationOptions,
  );
});

roomsRouter.post('/reservations', async (req, res) => {
  const actor = requireActor(req);
  const created = await reservations.createReservation(actor, req.body, auditActor(req));
  res.status(201).json(created satisfies Reservation);
});

roomsRouter.post('/reservations/:reservationId/release', async (req, res) => {
  const actor = requireActor(req);
  const released = await reservations.releaseReservation(
    actor,
    uuidParam(req, 'reservationId'),
    req.body ?? {},
    auditActor(req),
  );
  res.json(released satisfies Reservation);
});

// ── Changes to single classes (PRD section 8). Anyone signed in can read a
// class and its history; who may change it is checked in the service.

scheduleRouter.get('/changes', async (req, res) => {
  res.json((await changes.getChangesOverview(requireActor(req))) satisfies ScheduleChangesOverview);
});

scheduleRouter.get('/sessions/:sessionId', async (req, res) => {
  const detail = await changes.getSessionDetail(requireActor(req), uuidParam(req, 'sessionId'));
  res.json(detail satisfies SessionDetail);
});

scheduleRouter.post('/sessions/:sessionId/check', async (req, res) => {
  const check = await changes.checkSessionMove(
    requireActor(req),
    uuidParam(req, 'sessionId'),
    req.body,
  );
  res.json(check satisfies ScheduleCheck);
});

scheduleRouter.post('/sessions/:sessionId/move', async (req, res) => {
  const session = await changes.moveSession(
    requireActor(req),
    uuidParam(req, 'sessionId'),
    req.body,
    auditActor(req),
  );
  res.json(session satisfies ClassSession);
});

scheduleRouter.post('/sessions/:sessionId/cancel', async (req, res) => {
  const session = await changes.cancelSession(
    requireActor(req),
    uuidParam(req, 'sessionId'),
    req.body,
    auditActor(req),
  );
  res.json(session satisfies ClassSession);
});

scheduleRouter.post('/sessions/:sessionId/restore', async (req, res) => {
  const session = await changes.restoreSession(
    requireActor(req),
    uuidParam(req, 'sessionId'),
    req.body ?? {},
    auditActor(req),
  );
  res.json(session satisfies ClassSession);
});
