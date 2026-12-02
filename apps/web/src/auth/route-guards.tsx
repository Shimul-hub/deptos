import { LoaderCircle, ShieldAlert } from 'lucide-react';
import { Link, Navigate, Outlet, useLocation } from 'react-router';
import type { Role } from '@damp/shared';
import { useAuth } from './auth-context';

function FullPageSpinner() {
  return (
    <div className="flex min-h-dvh items-center justify-center" role="status">
      <LoaderCircle className="text-muted-foreground size-6 animate-spin" aria-hidden />
      <span className="sr-only">Loading…</span>
    </div>
  );
}

/** Pages for signed-in people. Visitors are sent to the sign-in page and brought back after. */
export function RequireAuth() {
  const { user, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) return <FullPageSpinner />;
  if (!user) {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  return <Outlet />;
}

/** Pages for visitors only (sign in, activate). Signed-in people go to the home page. */
export function GuestOnly() {
  const { user, isLoading } = useAuth();
  if (isLoading) return <FullPageSpinner />;
  if (user) return <Navigate to="/" replace />;
  return <Outlet />;
}

export function NoAccessPage() {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-20 text-center">
      <ShieldAlert className="text-muted-foreground size-10" aria-hidden />
      <h1 className="text-xl font-semibold">You do not have access to this page</h1>
      <p className="text-muted-foreground text-sm">
        This section is for other roles in the department. If you think you should be able to open
        it, contact a department administrator.
      </p>
      <Link to="/" className="text-primary text-sm font-medium underline-offset-4 hover:underline">
        Go to the home page
      </Link>
    </div>
  );
}

/**
 * Shows the nested pages only to people holding one of the roles. This is a
 * courtesy to avoid dead ends; the API independently refuses the data.
 */
export function RequireRole({ roles }: { roles: Role[] }) {
  const { user } = useAuth();
  if (!user || !user.roles.some((role) => roles.includes(role))) return <NoAccessPage />;
  return <Outlet />;
}

/** Shows the nested pages only to current Class Representatives. */
export function RequireClassRepresentative() {
  const { user } = useAuth();
  if (!user?.student?.isClassRepresentative) return <NoAccessPage />;
  return <Outlet />;
}
