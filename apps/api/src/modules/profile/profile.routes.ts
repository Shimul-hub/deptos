import { Router } from 'express';
import { updateOwnProfileRequestSchema, type Profile } from '@damp/shared';
import { auditActor } from '../../lib/audit';
import { requireActor, uuidParam } from '../../lib/permissions/authorize';
import { requireAuth } from '../../middleware/authenticate';
import { getProfile, updateOwnPhone } from './profile.service';

export const profileRouter = Router();

profileRouter.use(requireAuth);

profileRouter.get('/me', async (req, res) => {
  const actor = requireActor(req);
  res.json((await getProfile(actor, actor.userId)) satisfies Profile);
});

profileRouter.patch('/me', async (req, res) => {
  const actor = requireActor(req);
  const { phone } = updateOwnProfileRequestSchema.parse(req.body);
  await updateOwnPhone(actor, phone, auditActor(req));
  res.json((await getProfile(actor, actor.userId)) satisfies Profile);
});

// Who may see what is decided inside getProfile.
profileRouter.get('/:userId', async (req, res) => {
  const actor = requireActor(req);
  res.json((await getProfile(actor, uuidParam(req, 'userId'))) satisfies Profile);
});
