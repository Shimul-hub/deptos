import { Router } from 'express';
import { z } from 'zod';
import {
  adminUserListQuerySchema,
  createUserRequestSchema,
  setAdminRoleRequestSchema,
  setClassRepresentativeRequestSchema,
  updateUserRequestSchema,
  type ActivationLinkResponse,
  type AdminLookups,
  type AdminUserDetail,
  type AdminUserList,
} from '@damp/shared';
import { auditActor } from '../../lib/audit';
import { requireActor, requirePermission, uuidParam } from '../../lib/permissions/authorize';
import { prisma } from '../../lib/prisma';
import * as authService from '../auth/auth.service';
import * as users from './users.service';

/** Administrator management of people and accounts (PRD sections 4.4 and 37). */
export const adminUsersRouter = Router();

adminUsersRouter.use(requirePermission('user.manage'));

adminUsersRouter.get('/', async (req, res) => {
  const query = adminUserListQuerySchema.parse(req.query);
  res.json((await users.listUsers(query)) satisfies AdminUserList);
});

/** Batches and departments for the forms on the Users pages. */
adminUsersRouter.get('/lookups', async (_req, res) => {
  const [batches, departments, home] = await Promise.all([
    prisma.batch.findMany({
      orderBy: { admissionSession: 'desc' },
      select: {
        id: true,
        name: true,
        admissionSession: true,
        _count: { select: { students: true } },
      },
    }),
    prisma.department.findMany({
      orderBy: { code: 'asc' },
      select: { id: true, code: true, name: true },
    }),
    prisma.systemSetting.findUnique({ where: { key: 'department.home' } }),
  ]);
  const body: AdminLookups = {
    batches: batches.map((b) => ({
      id: b.id,
      name: b.name,
      admissionSession: b.admissionSession,
      studentCount: b._count.students,
    })),
    departments,
    homeDepartmentCode: typeof home?.value === 'string' ? home.value : 'CSE',
  };
  res.json(body);
});

adminUsersRouter.post('/', async (req, res) => {
  const input = createUserRequestSchema.parse(req.body);
  const actor = requireActor(req);
  const id = await users.createUser(input, auditActor(req));
  res.status(201).json((await users.getUser(id, actor.userId)) satisfies AdminUserDetail);
});

adminUsersRouter.get('/:userId', async (req, res) => {
  const actor = requireActor(req);
  res.json((await users.getUser(uuidParam(req, 'userId'), actor.userId)) satisfies AdminUserDetail);
});

adminUsersRouter.patch('/:userId', async (req, res) => {
  const actor = requireActor(req);
  const userId = uuidParam(req, 'userId');
  const input = updateUserRequestSchema.parse(req.body);
  await users.updateUser(userId, input, auditActor(req));
  res.json((await users.getUser(userId, actor.userId)) satisfies AdminUserDetail);
});

const suspendBody = z.object({ reason: z.string().trim().max(300).optional() });

adminUsersRouter.post('/:userId/suspend', async (req, res) => {
  const actor = requireActor(req);
  const userId = uuidParam(req, 'userId');
  const { reason } = suspendBody.parse(req.body ?? {});
  await users.suspendUser(userId, reason || null, auditActor(req));
  res.json((await users.getUser(userId, actor.userId)) satisfies AdminUserDetail);
});

adminUsersRouter.post('/:userId/reactivate', async (req, res) => {
  const actor = requireActor(req);
  const userId = uuidParam(req, 'userId');
  await users.reactivateUser(userId, auditActor(req));
  res.json((await users.getUser(userId, actor.userId)) satisfies AdminUserDetail);
});

adminUsersRouter.put('/:userId/admin-role', requirePermission('role.assign'), async (req, res) => {
  const actor = requireActor(req);
  const userId = uuidParam(req, 'userId');
  const { isAdmin } = setAdminRoleRequestSchema.parse(req.body);
  await users.setAdminRole(userId, isAdmin, auditActor(req));
  res.json((await users.getUser(userId, actor.userId)) satisfies AdminUserDetail);
});

adminUsersRouter.put(
  '/:userId/class-representative',
  requirePermission('role.assign'),
  async (req, res) => {
    const actor = requireActor(req);
    const userId = uuidParam(req, 'userId');
    const { isClassRepresentative } = setClassRepresentativeRequestSchema.parse(req.body);
    await users.setClassRepresentative(userId, isClassRepresentative, auditActor(req));
    res.json((await users.getUser(userId, actor.userId)) satisfies AdminUserDetail);
  },
);

/**
 * Creates an activation link the administrator can hand to the person
 * directly (useful where e-mail is not set up or not reliable).
 */
adminUsersRouter.post('/:userId/activation-link', async (req, res) => {
  const actor = requireActor(req);
  const issued = await authService.issueActivationLink(uuidParam(req, 'userId'), actor.userId);
  res.status(201).json({
    link: issued.link,
    expiresAt: issued.expiresAt.toISOString(),
    email: issued.email,
    fullName: issued.fullName,
  } satisfies ActivationLinkResponse);
});
