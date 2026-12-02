import { useInfiniteQuery } from '@tanstack/react-query';
import { History, LoaderCircle, RefreshCw } from 'lucide-react';
import { auditLogPageSchema, type AuditLogEntry, type AuditLogPage } from '@damp/shared';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Page } from '@/layout/page';
import { apiRequest, errorMessage } from '@/lib/api';

const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Shows a stored before/after value compactly, e.g. `phone: 017…`. */
function describeChange(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object') return String(value);
  return Object.entries(value as Record<string, unknown>)
    .map(([key, v]) => `${key}: ${v === null ? 'none' : String(v)}`)
    .join(', ');
}

function Entry({ entry }: { entry: AuditLogEntry }) {
  const before = describeChange(entry.before);
  const after = describeChange(entry.after);
  return (
    <li className="flex flex-col gap-1.5 px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-sm font-medium">{entry.summary}</p>
        <time dateTime={entry.occurredAt} className="text-muted-foreground shrink-0 text-xs">
          {timeFormat.format(new Date(entry.occurredAt))}
        </time>
      </div>
      <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <span>
          {entry.actor
            ? `${entry.actor.fullName}${entry.actorRole ? ` (${entry.actorRole.toLowerCase()})` : ''}`
            : 'System or not signed in'}
        </span>
        <Badge variant="outline" className="font-mono font-normal">
          {entry.action}
        </Badge>
      </div>
      {before || after ? (
        <p className="text-muted-foreground text-xs break-words">
          {before ? <>Before: {before}</> : null}
          {before && after ? ' → ' : null}
          {after ? <>After: {after}</> : null}
        </p>
      ) : null}
      {entry.reason ? <p className="text-xs">Reason: {entry.reason}</p> : null}
    </li>
  );
}

/** Administrator view of everything recorded in the audit log, newest first. */
export function ActivityLogPage() {
  const log = useInfiniteQuery({
    queryKey: ['admin', 'audit-logs'],
    queryFn: ({ pageParam, signal }) =>
      apiRequest<AuditLogPage>(
        `/admin/audit-logs?limit=30${pageParam ? `&cursor=${pageParam}` : ''}`,
        { schema: auditLogPageSchema, signal },
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });

  const entries = log.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <Page
      title="Activity log"
      description="Every important change in the system, newest first. Entries can never be edited or deleted."
      actions={
        <Button
          variant="outline"
          size="sm"
          onClick={() => void log.refetch()}
          disabled={log.isFetching}
        >
          <RefreshCw className={log.isFetching ? 'animate-spin' : undefined} aria-hidden />
          Refresh
        </Button>
      }
    >
      {log.isError ? <Alert variant="error">{errorMessage(log.error)}</Alert> : null}

      {log.isPending ? (
        <div className="text-muted-foreground flex items-center gap-2 text-sm" role="status">
          <LoaderCircle className="size-4 animate-spin" aria-hidden /> Loading activity…
        </div>
      ) : null}

      {log.isSuccess && entries.length === 0 ? (
        <Card>
          <CardContent className="text-muted-foreground flex flex-col items-center gap-2 py-12 text-center text-sm">
            <History className="size-8" aria-hidden />
            <p>Nothing has been recorded yet.</p>
          </CardContent>
        </Card>
      ) : null}

      {entries.length > 0 ? (
        <Card>
          <ul className="divide-y">
            {entries.map((entry) => (
              <Entry key={entry.id} entry={entry} />
            ))}
          </ul>
        </Card>
      ) : null}

      {log.hasNextPage ? (
        <Button
          variant="outline"
          className="self-center"
          onClick={() => void log.fetchNextPage()}
          disabled={log.isFetchingNextPage}
        >
          {log.isFetchingNextPage ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
          Show older entries
        </Button>
      ) : null}
    </Page>
  );
}
