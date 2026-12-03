import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, LoaderCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { academicLookupsSchema, type AcademicLookups, type SemesterStatus } from '@damp/shared';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { apiRequest } from '@/lib/api';

export const ACADEMICS_KEY = ['admin', 'academics'] as const;

export function useAcademicLookups() {
  return useQuery({
    queryKey: [...ACADEMICS_KEY, 'lookups'],
    queryFn: ({ signal }) =>
      apiRequest<AcademicLookups>('/admin/academics/lookups', {
        schema: academicLookupsSchema,
        signal,
      }),
    staleTime: 60_000,
  });
}

const statusView: Record<SemesterStatus, { label: string; variant: BadgeProps['variant'] }> = {
  UPCOMING: { label: 'Upcoming', variant: 'secondary' },
  ACTIVE: { label: 'Running', variant: 'success' },
  COMPLETED: { label: 'Completed', variant: 'outline' },
  ARCHIVED: { label: 'Archived', variant: 'outline' },
};

export function SemesterStatusBadge({ status }: { status: SemesterStatus }) {
  const view = statusView[status];
  return <Badge variant={view.variant}>{view.label}</Badge>;
}

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });

/** "2026-07-05" → "5 Jul 2026" (dates are calendar days, shown without time-zone shifts). */
export function formatDay(value: string | null): string {
  return value ? dateFormat.format(new Date(`${value}T00:00:00Z`)) : 'Not set';
}

/** "3-2" → "3/2", the way the department writes semesters. */
export const semesterName = (code: string) => code.replace('-', '/');

export function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      className="text-muted-foreground hover:text-foreground flex items-center gap-1.5 text-sm"
    >
      <ArrowLeft className="size-4" aria-hidden /> {children}
    </Link>
  );
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="text-muted-foreground flex items-center gap-2 text-sm" role="status">
      <LoaderCircle className="size-4 animate-spin" aria-hidden /> {label}
    </div>
  );
}

export const tableHeadClass = 'text-muted-foreground bg-muted/50 text-xs';
export const thClass = 'px-4 py-2.5 font-medium';
export const tdClass = 'px-4 py-2.5';
