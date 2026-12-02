import { useQuery } from '@tanstack/react-query';
import { databaseSummarySchema, type DatabaseSummary } from '@damp/shared';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ApiError, apiRequest } from '@/lib/api';

const statusLabels: Record<string, { label: string; variant: BadgeProps['variant'] }> = {
  ACTIVE: { label: 'Active', variant: 'success' },
  UPCOMING: { label: 'Upcoming', variant: 'secondary' },
  COMPLETED: { label: 'Completed', variant: 'outline' },
  ARCHIVED: { label: 'Archived', variant: 'outline' },
};

/** Development-only overview of the seeded data. Hidden when the endpoint is absent. */
export function DatabaseContents() {
  const summary = useQuery({
    queryKey: ['dev', 'database-summary'],
    queryFn: ({ signal }) =>
      apiRequest<DatabaseSummary>('/dev/database-summary', {
        schema: databaseSummarySchema,
        signal,
      }),
    refetchInterval: 10_000,
    retry: false,
  });

  // In production the endpoint does not exist; show nothing.
  if (summary.error instanceof ApiError && summary.error.status === 404) return null;
  if (!summary.data) return null;

  const { counts, semesters } = summary.data;
  const isEmpty = counts.every((item) => item.count === 0);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Database contents</CardTitle>
        <CardDescription>
          {isEmpty
            ? 'The database is empty. Run "npm run db:seed" to load the sample department.'
            : 'Sample department loaded by the seed. Shown in development only.'}
        </CardDescription>
      </CardHeader>
      {isEmpty ? null : (
        <CardContent className="flex flex-col gap-6">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
            {counts.map((item) => (
              <div key={item.label} className="flex flex-col-reverse">
                <dt className="text-muted-foreground text-xs">{item.label}</dt>
                <dd className="text-xl font-semibold tabular-nums">
                  {item.count.toLocaleString()}
                </dd>
              </div>
            ))}
          </dl>

          <div>
            <h3 className="mb-2 text-sm font-medium">Semesters</h3>
            <ul className="divide-y rounded-lg border">
              {semesters.map((semester) => {
                const status = statusLabels[semester.status] ?? {
                  label: semester.status,
                  variant: 'outline' as const,
                };
                return (
                  <li
                    key={`${semester.batch}-${semester.code}`}
                    className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium">
                        {semester.batch} · Semester {semester.code}
                      </p>
                      <p className="text-muted-foreground text-xs">
                        Session {semester.academicSession} · {semester.offerings} courses ·{' '}
                        {semester.students} students
                      </p>
                    </div>
                    <Badge variant={status.variant}>{status.label}</Badge>
                  </li>
                );
              })}
            </ul>
          </div>
        </CardContent>
      )}
    </Card>
  );
}
