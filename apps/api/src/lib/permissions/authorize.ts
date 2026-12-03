import type { Request, RequestHandler } from 'express';
import { z } from 'zod';
import { AppError } from '../errors';
import type { Actor } from './actor';
import {
  POLICY,
  type BatchGrant,
  type GlobalGrant,
  type OfferingGrant,
  type Permission,
  type ScopeFor,
} from './policy';

function holdsGlobalGrant(actor: Actor, grant: GlobalGrant): boolean {
  switch (grant) {
    case 'ADMIN':
      return actor.isAdmin;
    case 'TEACHER':
      return actor.isTeacher;
    case 'STUDENT':
      return actor.isStudent;
    case 'AUTHENTICATED':
      return true;
  }
}

async function holdsGrant(
  actor: Actor,
  grant: OfferingGrant | BatchGrant,
  scope: { offeringId?: string; batchId?: string },
): Promise<boolean> {
  switch (grant) {
    case 'OFFERING_TEACHER':
      return actor.teachesOffering(scope.offeringId!);
    case 'OFFERING_STUDENT':
      return actor.isEnrolledIn(scope.offeringId!);
    case 'OFFERING_CR':
      return actor.isCrForOffering(scope.offeringId!);
    case 'BATCH_CR':
      return actor.isCrOfBatch(scope.batchId!);
    case 'BATCH_STUDENT':
      return actor.isStudentOfBatch(scope.batchId!);
    default:
      return holdsGlobalGrant(actor, grant);
  }
}

/** True when the actor may perform the action on the given offering or batch. */
export async function can<P extends Permission>(
  actor: Actor,
  permission: P,
  ...[scope]: ScopeFor<P> extends undefined ? [] : [ScopeFor<P>]
): Promise<boolean> {
  const definition = POLICY[permission];
  const resolved = (scope ?? {}) as { offeringId?: string; batchId?: string };

  if (definition.scope === 'offering' && !resolved.offeringId) {
    throw new Error(`Permission "${permission}" needs an offeringId.`);
  }
  if (definition.scope === 'batch' && !resolved.batchId) {
    throw new Error(`Permission "${permission}" needs a batchId.`);
  }

  for (const grant of definition.grants) {
    if (await holdsGrant(actor, grant, resolved)) return true;
  }
  return false;
}

/** Like `can`, but throws the standard 403 when the answer is no. */
export async function assertCan<P extends Permission>(
  actor: Actor,
  permission: P,
  ...scope: ScopeFor<P> extends undefined ? [] : [ScopeFor<P>]
): Promise<void> {
  if (!(await can(actor, permission, ...scope))) throw AppError.forbidden();
}

/** The signed-in actor, or the standard 401. */
export function requireActor(req: Request): Actor {
  if (req.actor) return req.actor;
  if (req.authFailure === 'expired') {
    throw new AppError(401, 'ACCESS_TOKEN_EXPIRED', 'Your session needs refreshing.');
  }
  throw AppError.unauthenticated();
}

const uuid = z.uuid();

/** Reads a UUID route parameter, answering 400 for anything else. */
export function uuidParam(req: Request, name: string): string {
  const parsed = uuid.safeParse(req.params[name]);
  if (!parsed.success) throw AppError.badRequest(`"${name}" is not a valid id.`);
  return parsed.data;
}

/**
 * Route guard. Usage:
 *
 *   router.get('/users', requirePermission('user.manage'), handler)
 *   router.post('/offerings/:offeringId/materials',
 *     requirePermission('material.upload', (req) => ({ offeringId: uuidParam(req, 'offeringId') })),
 *     handler)
 */
export function requirePermission<P extends Permission>(
  permission: P,
  ...[resolveScope]: ScopeFor<P> extends undefined ? [] : [(req: Request) => ScopeFor<P>]
): RequestHandler {
  return async (req, _res, next) => {
    const actor = requireActor(req);
    const scope = resolveScope ? resolveScope(req) : undefined;
    const allowed = await (can as (a: Actor, p: Permission, s?: unknown) => Promise<boolean>)(
      actor,
      permission,
      scope,
    );
    if (!allowed) throw AppError.forbidden();
    next();
  };
}
