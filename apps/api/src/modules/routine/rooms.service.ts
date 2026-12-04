import type { CreateRoomRequest, Room, UpdateRoomRequest } from '@damp/shared';
import type { Prisma } from '../../generated/prisma/client';
import { recordAudit, type AuditActor } from '../../lib/audit';
import { AppError } from '../../lib/errors';
import { prisma } from '../../lib/prisma';

/** Routine entries that count as "in use": those of semesters not yet finished. */
export const currentEntryWhere = {
  offering: { semester: { status: { in: ['UPCOMING', 'ACTIVE'] } } },
} satisfies Prisma.RoutineEntryWhereInput;

const roomInclude = {
  _count: { select: { routineEntries: { where: currentEntryWhere } } },
} satisfies Prisma.RoomInclude;

type RoomRow = Prisma.RoomGetPayload<{ include: typeof roomInclude }>;

function toRoom(row: RoomRow): Room {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    building: row.building,
    floor: row.floor,
    capacity: row.capacity,
    type: row.type,
    isActive: row.isActive,
    notes: row.notes,
    routineEntryCount: row._count.routineEntries,
  };
}

/** Natural order: 303 before 1010, numbers before names like Gallery 2. */
export const naturalCompare = new Intl.Collator(undefined, { numeric: true }).compare;

export async function listRooms(includeInactive: boolean): Promise<Room[]> {
  const rows = await prisma.room.findMany({
    where: includeInactive ? {} : { isActive: true },
    include: roomInclude,
  });
  return rows.map(toRoom).sort((a, b) => naturalCompare(a.code, b.code));
}

export async function getRoom(id: string): Promise<Room> {
  const row = await prisma.room.findUnique({ where: { id }, include: roomInclude });
  if (!row) throw AppError.notFound('Room not found.');
  return toRoom(row);
}

async function assertCodeFree(code: string, exceptId?: string) {
  const clash = await prisma.room.findFirst({
    where: { code: { equals: code, mode: 'insensitive' }, id: { not: exceptId } },
  });
  if (clash) {
    throw AppError.conflict(`Room ${clash.code} already exists.`, 'ROOM_EXISTS', [
      { path: 'code', message: 'Already exists.' },
    ]);
  }
}

export async function createRoom(input: CreateRoomRequest, audit: AuditActor): Promise<string> {
  await assertCodeFree(input.code);
  return prisma.$transaction(async (tx) => {
    const room = await tx.room.create({ data: input });
    await recordAudit(tx, {
      ...audit,
      action: 'room.created',
      entityType: 'Room',
      entityId: room.id,
      summary: `Added room ${room.code}${room.name ? ` (${room.name})` : ''}.`,
      after: { type: room.type, capacity: room.capacity },
    });
    return room.id;
  });
}

export async function updateRoom(id: string, input: UpdateRoomRequest, audit: AuditActor) {
  const current = await prisma.room.findUnique({ where: { id }, include: roomInclude });
  if (!current) throw AppError.notFound('Room not found.');
  if (input.code !== undefined && input.code !== current.code) await assertCodeFree(input.code, id);
  if (input.isActive === false && current.isActive && current._count.routineEntries > 0) {
    throw AppError.conflict(
      `Room ${current.code} holds ${current._count.routineEntries} class(es) in the current routine. Move them to another room first.`,
      'ROOM_IN_USE',
    );
  }

  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  for (const key of Object.keys(input) as (keyof UpdateRoomRequest)[]) {
    if (input[key] !== undefined && input[key] !== current[key]) {
      before[key] = current[key];
      after[key] = input[key];
    }
  }
  if (Object.keys(after).length === 0) return;

  await prisma.$transaction(async (tx) => {
    await tx.room.update({ where: { id }, data: after });
    await recordAudit(tx, {
      ...audit,
      action: 'room.updated',
      entityType: 'Room',
      entityId: id,
      summary: `Updated ${Object.keys(after).join(', ')} of room ${current.code}.`,
      before: before as Prisma.InputJsonValue,
      after: after as Prisma.InputJsonValue,
    });
  });
}
