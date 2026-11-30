import type { Role } from '@damp/shared';
import type { Actor } from '../lib/permissions/actor';

/** Who is making the request. Set by the `authenticate` middleware. */
export interface AuthContext {
  userId: string;
  sessionId: string;
  roles: Role[];
  studentProfileId: string | null;
  teacherProfileId: string | null;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
      /** The same person with relationship checks; present whenever `auth` is. */
      actor?: Actor;
      /** Why `auth` is missing; decides which 401 message the client gets. */
      authFailure?: 'missing' | 'expired' | 'invalid';
    }
  }
}
