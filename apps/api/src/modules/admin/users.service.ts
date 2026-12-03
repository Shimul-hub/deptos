import type {
  AdminUserDetail,
  AdminUserList,
  AdminUserListQuery,
  AdminUserSummary,
  CreateUserRequest,
  Role,
  UpdateUserRequest,
} from '@damp/shared';
import type { Prisma } from '../../generated/prisma/client';
import { recordAudit, type AuditEntry, type Db } from '../../lib/audit';
import { AppError } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import { revokeUserSessions } from '../auth/session.service';

type AuditBase = Pick<AuditEntry, 'actorId' | 'actorRole' | 'requestId' | 'ipAddress'>;

// ───────────────────────────── Reading ─────────────────────────────

const summarySelect = {
  id: true,
  fullName: true,
  email: true,
  phone: true,
  status: true,
  lastLoginAt: true,
  roles: { select: { role: true }, orderBy: { role: 'asc' } },
  studentProfile: {
    select: {
      id: true,
      registrationNo: true,
      classRoll: true,
      section: true,
      batchId: true,
      status: true,
      batch: { select: { name: true } },
      crTerms: { where: { revokedAt: null }, select: { batchId: true } },
    },
  },
  teacherProfile: {
    select: {
      id: true,
      designation: true,
      initials: true,
      isActive: true,
      departmentId: true,
      department: { select: { code: true } },
    },
  },
} satisfies Prisma.UserSelect;

type SummaryRow = Prisma.UserGetPayload<{ select: typeof summarySelect }>;

function toSummary(row: SummaryRow): AdminUserSummary {
  const student = row.studentProfile;
  const teacher = row.teacherProfile;
  return {
    id: row.id,
    fullName: row.fullName,
    email: row.email,
    phone: row.phone,
    status: row.status,
    roles: row.roles.map((r) => r.role as Role),
    lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
    student: student && {
      registrationNo: student.registrationNo,
      classRoll: student.classRoll,
      section: student.section,
      batchId: student.batchId,
      batchName: student.batch.name,
      status: student.status,
      isClassRepresentative: student.crTerms.some((t) => t.batchId === student.batchId),
    },
    teacher: teacher && {
      designation: teacher.designation,
      initials: teacher.initials,
      departmentId: teacher.departmentId,
      departmentCode: teacher.department.code,
      isActive: teacher.isActive,
    },
  };
}

export async function listUsers(query: AdminUserListQuery): Promise<AdminUserList> {
  const conditions: Prisma.UserWhereInput[] = [];

  if (query.search) {
    const contains = { contains: query.search, mode: 'insensitive' as const };
    conditions.push({
      OR: [
        { fullName: contains },
        { email: contains },
        { phone: { contains: query.search } },
        { studentProfile: { registrationNo: { startsWith: query.search } } },
        { teacherProfile: { initials: { equals: query.search.toUpperCase() } } },
      ],
    });
  }
  if (query.status) conditions.push({ status: query.status });
  if (query.batchId) conditions.push({ studentProfile: { batchId: query.batchId } });
  if (query.hasEmail === 'yes') conditions.push({ email: { not: null } });
  if (query.hasEmail === 'no') conditions.push({ email: null });
  if (query.role === 'CR') {
    conditions.push({ studentProfile: { crTerms: { some: { revokedAt: null } } } });
  } else if (query.role) {
    conditions.push({ roles: { some: { role: query.role } } });
  }

  const where: Prisma.UserWhereInput = { AND: conditions };
  // Class lists read best in registration-number order; everything else by name.
  const byRegistration =
    query.batchId !== undefined || query.role === 'STUDENT' || query.role === 'CR';

  const [total, rows] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      select: summarySelect,
      orderBy: byRegistration
        ? [{ studentProfile: { registrationNo: 'asc' } }, { fullName: 'asc' }]
        : [{ fullName: 'asc' }, { id: 'asc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
  ]);

  return { items: rows.map(toSummary), total, page: query.page, pageSize: query.pageSize };
}

export async function getUser(userId: string, viewerId: string): Promise<AdminUserDetail> {
  const row = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      ...summarySelect,
      createdAt: true,
      activatedAt: true,
      lockedUntil: true,
      accountTokens: {
        where: { type: 'ACTIVATION', usedAt: null, expiresAt: { gt: new Date() } },
        select: { expiresAt: true },
        orderBy: { expiresAt: 'desc' },
        take: 1,
      },
    },
  });
  if (!row) throw AppError.notFound('User not found.');

  return {
    ...toSummary(row),
    createdAt: row.createdAt.toISOString(),
    activatedAt: row.activatedAt?.toISOString() ?? null,
    isLocked: row.lockedUntil !== null && row.lockedUntil > new Date(),
    activationLinkExpiresAt: row.accountTokens[0]?.expiresAt.toISOString() ?? null,
    isSelf: row.id === viewerId,
  };
}

// ─────────────────────── Uniqueness checks ───────────────────────
// The database enforces these too; checking first gives a clear message
// that names the field.

async function assertEmailFree(db: Db, email: string | null, exceptUserId?: string) {
  if (!email) return;
  const other = await db.user.findUnique({ where: { email }, select: { id: true } });
  if (other && other.id !== exceptUserId) {
    throw AppError.conflict('Another person already uses this e-mail address.', 'EMAIL_TAKEN', [
      { path: 'email', message: 'Already used by another person.' },
    ]);
  }
}

async function assertRegistrationFree(db: Db, registrationNo: string, exceptUserId?: string) {
  const other = await db.studentProfile.findUnique({
    where: { registrationNo },
    select: { userId: true },
  });
  if (other && other.userId !== exceptUserId) {
    throw AppError.conflict(
      'A student with this registration number already exists.',
      'REGISTRATION_TAKEN',
      [{ path: 'registrationNo', message: 'Already used by another student.' }],
    );
  }
}

async function assertClassRollFree(
  db: Db,
  batchId: string,
  classRoll: number | null,
  exceptUserId?: string,
) {
  if (classRoll === null) return;
  const other = await db.studentProfile.findUnique({
    where: { batchId_classRoll: { batchId, classRoll } },
    select: { userId: true },
  });
  if (other && other.userId !== exceptUserId) {
    throw AppError.conflict('Another student in this batch has that class roll.', 'ROLL_TAKEN', [
      { path: 'classRoll', message: 'Already used in this batch.' },
    ]);
  }
}

async function assertInitialsFree(db: Db, initials: string | null, exceptUserId?: string) {
  if (!initials) return;
  const other = await db.teacherProfile.findUnique({
    where: { initials },
    select: { userId: true },
  });
  if (other && other.userId !== exceptUserId) {
    throw AppError.conflict('Another teacher already has these initials.', 'INITIALS_TAKEN', [
      { path: 'initials', message: 'Already used by another teacher.' },
    ]);
  }
}

async function assertBatchExists(db: Db, batchId: string) {
  const batch = await db.batch.findUnique({ where: { id: batchId }, select: { id: true } });
  if (!batch) {
    throw AppError.badRequest('That batch does not exist.', [
      { path: 'batchId', message: 'Choose a batch from the list.' },
    ]);
  }
}

async function assertDepartmentExists(db: Db, departmentId: string) {
  const dept = await db.department.findUnique({
    where: { id: departmentId },
    select: { id: true },
  });
  if (!dept) {
    throw AppError.badRequest('That department does not exist.', [
      { path: 'departmentId', message: 'Choose a department from the list.' },
    ]);
  }
}

// ───────────────────────────── Creating ─────────────────────────────

export async function createUser(input: CreateUserRequest, audit: AuditBase): Promise<string> {
  return prisma.$transaction(async (tx) => {
    await assertEmailFree(tx, input.email);

    if (input.kind === 'STUDENT') {
      await assertBatchExists(tx, input.batchId);
      await assertRegistrationFree(tx, input.registrationNo);
      await assertClassRollFree(tx, input.batchId, input.classRoll);
      const user = await tx.user.create({
        data: {
          fullName: input.fullName,
          email: input.email,
          phone: input.phone,
          roles: { create: [{ role: 'STUDENT', grantedById: audit.actorId }] },
          studentProfile: {
            create: {
              registrationNo: input.registrationNo,
              classRoll: input.classRoll,
              section: input.section,
              batchId: input.batchId,
            },
          },
        },
      });
      await recordAudit(tx, {
        ...audit,
        action: 'user.created',
        entityType: 'User',
        entityId: user.id,
        batchId: input.batchId,
        summary: `Added student ${input.fullName} (${input.registrationNo}).`,
        after: { kind: 'STUDENT', registrationNo: input.registrationNo, email: input.email },
      });
      return user.id;
    }

    if (input.kind === 'TEACHER') {
      await assertDepartmentExists(tx, input.departmentId);
      await assertInitialsFree(tx, input.initials);
      const roles: Role[] = input.isAdmin ? ['TEACHER', 'ADMIN'] : ['TEACHER'];
      const user = await tx.user.create({
        data: {
          fullName: input.fullName,
          email: input.email,
          phone: input.phone,
          roles: { create: roles.map((role) => ({ role, grantedById: audit.actorId })) },
          teacherProfile: {
            create: {
              designation: input.designation,
              initials: input.initials,
              departmentId: input.departmentId,
            },
          },
        },
      });
      await recordAudit(tx, {
        ...audit,
        action: 'user.created',
        entityType: 'User',
        entityId: user.id,
        summary: `Added teacher ${input.fullName}${input.isAdmin ? ' as an administrator' : ''}.`,
        after: { kind: 'TEACHER', initials: input.initials, email: input.email, roles },
      });
      return user.id;
    }

    const user = await tx.user.create({
      data: {
        fullName: input.fullName,
        email: input.email,
        phone: input.phone,
        roles: { create: [{ role: 'ADMIN', grantedById: audit.actorId }] },
      },
    });
    await recordAudit(tx, {
      ...audit,
      action: 'user.created',
      entityType: 'User',
      entityId: user.id,
      summary: `Added administrator ${input.fullName}.`,
      after: { kind: 'STAFF', email: input.email, roles: ['ADMIN'] },
    });
    return user.id;
  });
}

// ───────────────────────────── Updating ─────────────────────────────

export async function updateUser(
  userId: string,
  input: UpdateUserRequest,
  audit: AuditBase,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const current = await tx.user.findUnique({
      where: { id: userId },
      select: {
        fullName: true,
        email: true,
        phone: true,
        status: true,
        studentProfile: {
          select: {
            registrationNo: true,
            classRoll: true,
            section: true,
            batchId: true,
            status: true,
          },
        },
        teacherProfile: { select: { designation: true, initials: true, departmentId: true } },
      },
    });
    if (!current) throw AppError.notFound('User not found.');

    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    const note = (field: string, from: unknown, to: unknown) => {
      before[field] = from;
      after[field] = to;
    };
    const changed = <T>(next: T | undefined, previous: T): next is T =>
      next !== undefined && next !== previous;

    // ── Person ──
    const userData: Prisma.UserUpdateInput = {};
    if (changed(input.fullName, current.fullName)) {
      userData.fullName = input.fullName;
      note('fullName', current.fullName, input.fullName);
    }
    if (changed(input.email, current.email)) {
      if (input.email === null && current.status === 'ACTIVE') {
        throw AppError.badRequest('An active account must keep an e-mail address.', [
          { path: 'email', message: 'Required for an active account.' },
        ]);
      }
      await assertEmailFree(tx, input.email, userId);
      userData.email = input.email;
      note('email', current.email, input.email);
    }
    if (changed(input.phone, current.phone)) {
      userData.phone = input.phone;
      note('phone', current.phone, input.phone);
    }

    // ── Student ──
    const student = current.studentProfile;
    const studentData: Prisma.StudentProfileUncheckedUpdateInput = {};
    const studentFieldsSent =
      input.registrationNo !== undefined ||
      input.classRoll !== undefined ||
      input.section !== undefined ||
      input.batchId !== undefined ||
      input.studentStatus !== undefined;
    if (studentFieldsSent && !student) {
      throw AppError.badRequest('This person is not a student.');
    }
    if (student) {
      const batchId = input.batchId ?? student.batchId;
      if (changed(input.batchId, student.batchId)) {
        await assertBatchExists(tx, input.batchId);
        studentData.batchId = input.batchId;
        note('batchId', student.batchId, input.batchId);
        // Class Representative duty belongs to a batch; it does not move with the student.
        await tx.classRepresentative.updateMany({
          where: { student: { userId }, revokedAt: null },
          data: { revokedAt: new Date(), revokedById: audit.actorId },
        });
      }
      if (changed(input.registrationNo, student.registrationNo)) {
        await assertRegistrationFree(tx, input.registrationNo, userId);
        studentData.registrationNo = input.registrationNo;
        note('registrationNo', student.registrationNo, input.registrationNo);
      }
      const nextRoll = input.classRoll === undefined ? student.classRoll : input.classRoll;
      if (nextRoll !== student.classRoll || studentData.batchId !== undefined) {
        await assertClassRollFree(tx, batchId, nextRoll, userId);
      }
      if (changed(input.classRoll, student.classRoll)) {
        studentData.classRoll = input.classRoll;
        note('classRoll', student.classRoll, input.classRoll);
      }
      if (changed(input.section, student.section)) {
        studentData.section = input.section;
        note('section', student.section, input.section);
      }
      if (changed(input.studentStatus, student.status)) {
        studentData.status = input.studentStatus;
        note('studentStatus', student.status, input.studentStatus);
      }
    }

    // ── Teacher ──
    const teacher = current.teacherProfile;
    const teacherData: Prisma.TeacherProfileUncheckedUpdateInput = {};
    const teacherFieldsSent =
      input.designation !== undefined ||
      input.initials !== undefined ||
      input.departmentId !== undefined;
    if (teacherFieldsSent && !teacher) {
      throw AppError.badRequest('This person is not a teacher.');
    }
    if (teacher) {
      if (changed(input.designation, teacher.designation)) {
        teacherData.designation = input.designation;
        note('designation', teacher.designation, input.designation);
      }
      if (changed(input.initials, teacher.initials)) {
        await assertInitialsFree(tx, input.initials, userId);
        teacherData.initials = input.initials;
        note('initials', teacher.initials, input.initials);
      }
      if (changed(input.departmentId, teacher.departmentId)) {
        await assertDepartmentExists(tx, input.departmentId);
        teacherData.departmentId = input.departmentId;
        note('departmentId', teacher.departmentId, input.departmentId);
      }
    }

    if (Object.keys(after).length === 0) return;

    if (Object.keys(userData).length > 0) {
      await tx.user.update({ where: { id: userId }, data: userData });
    }
    if (Object.keys(studentData).length > 0) {
      await tx.studentProfile.update({ where: { userId }, data: studentData });
    }
    if (Object.keys(teacherData).length > 0) {
      await tx.teacherProfile.update({ where: { userId }, data: teacherData });
    }
    await recordAudit(tx, {
      ...audit,
      action: 'user.updated',
      entityType: 'User',
      entityId: userId,
      summary: `Updated ${Object.keys(after).join(', ')} of ${current.fullName}.`,
      before: before as Prisma.InputJsonValue,
      after: after as Prisma.InputJsonValue,
    });
  });
}

// ─────────────────── Suspending and administrators ───────────────────

/** Number of administrators who can currently sign in, not counting one user. */
async function otherActiveAdmins(db: Db, exceptUserId: string): Promise<number> {
  return db.user.count({
    where: { id: { not: exceptUserId }, status: 'ACTIVE', roles: { some: { role: 'ADMIN' } } },
  });
}

export async function suspendUser(userId: string, reason: string | null, audit: AuditBase) {
  if (userId === audit.actorId) {
    throw AppError.conflict('You cannot deactivate your own account.', 'SELF_ACTION');
  }
  await prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { fullName: true, status: true, roles: { select: { role: true } } },
    });
    if (!user) throw AppError.notFound('User not found.');
    if (user.status === 'SUSPENDED') return;
    if (user.status === 'PENDING') {
      throw AppError.conflict(
        'This account has not been activated, so there is nothing to deactivate.',
      );
    }
    if (user.roles.some((r) => r.role === 'ADMIN') && (await otherActiveAdmins(tx, userId)) === 0) {
      throw AppError.conflict(
        'This is the only active administrator. Make someone else an administrator first.',
        'LAST_ADMIN',
      );
    }

    await tx.user.update({ where: { id: userId }, data: { status: 'SUSPENDED' } });
    // Signed out everywhere, immediately.
    await revokeUserSessions(tx, userId, 'account_suspended');
    await tx.accountToken.deleteMany({ where: { userId, usedAt: null } });
    await recordAudit(tx, {
      ...audit,
      action: 'user.suspended',
      entityType: 'User',
      entityId: userId,
      summary: `Deactivated the account of ${user.fullName}.`,
      reason,
      before: { status: 'ACTIVE' },
      after: { status: 'SUSPENDED' },
    });
  });
}

export async function reactivateUser(userId: string, audit: AuditBase) {
  await prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { fullName: true, status: true },
    });
    if (!user) throw AppError.notFound('User not found.');
    if (user.status !== 'SUSPENDED') return;

    await tx.user.update({
      where: { id: userId },
      data: { status: 'ACTIVE', failedLoginCount: 0, lockedUntil: null },
    });
    await recordAudit(tx, {
      ...audit,
      action: 'user.reactivated',
      entityType: 'User',
      entityId: userId,
      summary: `Reactivated the account of ${user.fullName}.`,
      before: { status: 'SUSPENDED' },
      after: { status: 'ACTIVE' },
    });
  });
}

export async function setAdminRole(userId: string, isAdmin: boolean, audit: AuditBase) {
  if (userId === audit.actorId && !isAdmin) {
    throw AppError.conflict('You cannot remove your own administrator role.', 'SELF_ACTION');
  }
  await prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: {
        fullName: true,
        status: true,
        roles: { select: { role: true } },
        studentProfile: { select: { id: true } },
        teacherProfile: { select: { id: true } },
      },
    });
    if (!user) throw AppError.notFound('User not found.');
    const has = user.roles.some((r) => r.role === 'ADMIN');
    if (has === isAdmin) return;

    if (isAdmin) {
      if (user.studentProfile && !user.teacherProfile) {
        throw AppError.conflict('A student account cannot be made an administrator.');
      }
      await tx.userRole.create({
        data: { userId, role: 'ADMIN', grantedById: audit.actorId },
      });
    } else {
      if (!user.studentProfile && !user.teacherProfile) {
        throw AppError.conflict(
          'This account exists only as an administrator. Deactivate it instead of removing the role.',
        );
      }
      if (user.status === 'ACTIVE' && (await otherActiveAdmins(tx, userId)) === 0) {
        throw AppError.conflict(
          'This is the only active administrator. Make someone else an administrator first.',
          'LAST_ADMIN',
        );
      }
      await tx.userRole.delete({ where: { userId_role: { userId, role: 'ADMIN' } } });
    }

    await recordAudit(tx, {
      ...audit,
      action: isAdmin ? 'role.admin_granted' : 'role.admin_revoked',
      entityType: 'User',
      entityId: userId,
      summary: isAdmin
        ? `Made ${user.fullName} an administrator.`
        : `Removed the administrator role from ${user.fullName}.`,
      before: { isAdmin: has },
      after: { isAdmin },
    });
  });
}

export async function setClassRepresentative(
  userId: string,
  isClassRepresentative: boolean,
  audit: AuditBase,
) {
  await prisma.$transaction(async (tx) => {
    const student = await tx.studentProfile.findUnique({
      where: { userId },
      select: {
        id: true,
        batchId: true,
        status: true,
        user: { select: { fullName: true } },
        batch: { select: { name: true } },
      },
    });
    if (!student) throw AppError.conflict('Only a student can be a Class Representative.');

    const current = await tx.classRepresentative.findFirst({
      where: { studentId: student.id, batchId: student.batchId, revokedAt: null },
      select: { id: true },
    });
    if ((current !== null) === isClassRepresentative) return;

    if (isClassRepresentative) {
      if (student.status !== 'ACTIVE') {
        throw AppError.conflict('Only a current student can be a Class Representative.');
      }
      await tx.classRepresentative.create({
        data: { studentId: student.id, batchId: student.batchId, assignedById: audit.actorId },
      });
    } else {
      await tx.classRepresentative.update({
        where: { id: current!.id },
        data: { revokedAt: new Date(), revokedById: audit.actorId },
      });
    }

    await recordAudit(tx, {
      ...audit,
      action: isClassRepresentative ? 'cr.assigned' : 'cr.revoked',
      entityType: 'User',
      entityId: userId,
      batchId: student.batchId,
      summary: isClassRepresentative
        ? `Made ${student.user.fullName} a Class Representative of ${student.batch.name}.`
        : `${student.user.fullName} is no longer a Class Representative of ${student.batch.name}.`,
      before: { isClassRepresentative: !isClassRepresentative },
      after: { isClassRepresentative },
    });
  });
}
