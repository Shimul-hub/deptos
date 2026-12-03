import { useQuery } from '@tanstack/react-query';
import {
  adminLookupsSchema,
  type AdminLookups,
  type AdminUserSummary,
  type UserStatus,
} from '@damp/shared';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { apiRequest } from '@/lib/api';

export const USERS_KEY = ['admin', 'users'] as const;

export function useAdminLookups() {
  return useQuery({
    queryKey: [...USERS_KEY, 'lookups'],
    queryFn: ({ signal }) =>
      apiRequest<AdminLookups>('/admin/users/lookups', { schema: adminLookupsSchema, signal }),
    staleTime: 60_000,
  });
}

const statusView: Record<UserStatus, { label: string; variant: BadgeProps['variant'] }> = {
  PENDING: { label: 'Not activated', variant: 'warning' },
  ACTIVE: { label: 'Active', variant: 'success' },
  SUSPENDED: { label: 'Deactivated', variant: 'destructive' },
};

export function StatusBadge({ status }: { status: UserStatus }) {
  const view = statusView[status];
  return <Badge variant={view.variant}>{view.label}</Badge>;
}

/** Student / Teacher / Administrator / Class Representative labels for one person. */
export function roleLabels(user: AdminUserSummary): string[] {
  const labels: string[] = [];
  if (user.student) labels.push('Student');
  if (user.teacher) labels.push('Teacher');
  if (user.roles.includes('ADMIN')) labels.push('Administrator');
  if (user.student?.isClassRepresentative) labels.push('Class Representative');
  return labels;
}

export function RoleBadges({ user }: { user: AdminUserSummary }) {
  return (
    <span className="flex flex-wrap gap-1.5">
      {roleLabels(user).map((label) => (
        <Badge key={label} variant="secondary">
          {label}
        </Badge>
      ))}
    </span>
  );
}

/** The identifier people recognise each other by: registration number or initials. */
export function identifierOf(user: AdminUserSummary): string {
  if (user.student) return user.student.registrationNo;
  if (user.teacher?.initials) return user.teacher.initials;
  return '—';
}
