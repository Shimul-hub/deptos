// Schedule changes: the classes in the next two weeks that the person can move
// or cancel, and the recent changes to their classes (PRD section 8).
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { useAuth } from '@/auth/auth-context';
import { scheduleChangesOverviewSchema } from '@damp/shared';
import { Alert } from '@/components/ui/alert';
import { Page } from '@/layout/page';
import { apiRequest, errorMessage } from '@/lib/api';
import { Loading } from '../admin/academics/shared';
import { SessionCard, dayTitle } from './schedule-ui';
import { HistoryItem } from './session-page';

export function ScheduleChangesPage() {
  const { user } = useAuth();
  const isAdmin = user?.roles.includes('ADMIN') ?? false;
  const overview = useQuery({
    queryKey: ['routine', 'changes'],
    queryFn: ({ signal }) =>
      apiRequest('/routine/changes', { schema: scheduleChangesOverviewSchema, signal }),
  });
  const data = overview.data;
  const days = new Map<string, NonNullable<typeof data>['changeable']>();
  for (const s of data?.changeable ?? []) days.set(s.date, [...(days.get(s.date) ?? []), s]);

  return (
    <Page
      title="Schedule changes"
      width="wide"
      description="Move a class to another time or room, or cancel it, after agreeing it with the teacher. Only that one class changes; the weekly routine stays."
    >
      {overview.isPending ? <Loading /> : null}
      {overview.isError ? <Alert variant="error">{errorMessage(overview.error)}</Alert> : null}
      {data ? (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <section className="flex flex-col gap-3">
            <h2 className="font-semibold">Your classes, next two weeks</h2>
            {isAdmin ? (
              <p className="text-muted-foreground text-sm">
                As an administrator you can change any class: open it from{' '}
                <Link
                  to="/routine?view=department"
                  className="text-primary underline-offset-4 hover:underline"
                >
                  Routine → Department
                </Link>
                .
              </p>
            ) : null}
            {days.size === 0 ? (
              <p className="text-muted-foreground text-sm">
                No upcoming classes you can change. Teachers change their own courses' classes; a
                Class Representative changes their batch's.
              </p>
            ) : (
              [...days].map(([date, sessions]) => (
                <div key={date} className="flex flex-col gap-2">
                  <h3 className="text-muted-foreground text-sm font-medium">
                    {date === data.today ? 'Today' : dayTitle(date)}
                  </h3>
                  <ul className="flex flex-col gap-2">
                    {sessions.map((s) => (
                      <SessionCard key={s.id} session={s} showBatch />
                    ))}
                  </ul>
                </div>
              ))
            )}
          </section>
          <section className="flex flex-col gap-3">
            <h2 className="font-semibold">Recent changes</h2>
            {data.recent.length === 0 ? (
              <p className="text-muted-foreground text-sm">No changes yet.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {data.recent.map((c) => (
                  <HistoryItem key={c.id} change={c} showCourse />
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : null}
    </Page>
  );
}
