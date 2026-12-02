import { useQuery } from '@tanstack/react-query';
import { Inbox, RefreshCw } from 'lucide-react';
import { Link } from 'react-router';
import { devOutboxSchema, type DevOutbox } from '@damp/shared';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { apiRequest, errorMessage } from '@/lib/api';

const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });

/** Turns an absolute link to this app into an in-app path, keeping the "#token" part. */
function localPath(link: string): string | null {
  try {
    const url = new URL(link);
    return url.origin === window.location.origin ? url.pathname + url.search + url.hash : null;
  } catch {
    return null;
  }
}

/** Development only: shows the e-mails the system would have sent. */
export function DevOutboxPage() {
  const outbox = useQuery({
    queryKey: ['dev', 'outbox'],
    queryFn: ({ signal }) =>
      apiRequest<DevOutbox>('/dev/outbox', { schema: devOutboxSchema, signal }),
    refetchInterval: 3000,
    retry: false,
  });

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col gap-6 px-4 py-8 sm:py-14">
      <header className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold sm:text-xl">E-mail outbox</h1>
          <p className="text-muted-foreground text-sm">
            Development only. No e-mail is really sent; messages are shown here instead and are
            cleared when the API restarts.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void outbox.refetch()}
          disabled={outbox.isFetching}
        >
          <RefreshCw className={outbox.isFetching ? 'animate-spin' : undefined} aria-hidden />
          Refresh
        </Button>
      </header>

      {outbox.isError ? <Alert variant="error">{errorMessage(outbox.error)}</Alert> : null}

      {outbox.data?.messages.length === 0 ? (
        <Card>
          <CardContent className="text-muted-foreground flex flex-col items-center gap-2 py-10 text-center text-sm">
            <Inbox className="size-8" aria-hidden />
            <p>No messages yet.</p>
            <p>
              Request a link on the{' '}
              <Link to="/activate" className="text-primary underline underline-offset-4">
                activation
              </Link>{' '}
              or{' '}
              <Link to="/forgot-password" className="text-primary underline underline-offset-4">
                forgot password
              </Link>{' '}
              page and it will appear here.
            </p>
          </CardContent>
        </Card>
      ) : null}

      {outbox.data?.messages.map((message) => {
        const path = message.link ? localPath(message.link) : null;
        return (
          <Card key={message.id}>
            <CardHeader>
              <CardTitle>{message.subject}</CardTitle>
              <CardDescription>
                To <span className="break-all">{message.to}</span> ·{' '}
                {timeFormat.format(new Date(message.sentAt))}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <pre className="bg-muted overflow-x-auto rounded-lg p-3 font-sans text-sm break-words whitespace-pre-wrap">
                {message.text}
              </pre>
              {path ? (
                // A full page load, exactly as if the link were opened from a mail app.
                <a
                  href={path}
                  className="bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-ring/50 inline-flex h-10 items-center justify-center self-start rounded-md px-4 text-sm font-medium outline-none focus-visible:ring-[3px]"
                >
                  Open the link in this message
                </a>
              ) : null}
            </CardContent>
          </Card>
        );
      })}

      <p className="text-muted-foreground mt-auto text-center text-xs">
        <Link to="/login" className="underline underline-offset-4">
          Sign in
        </Link>{' '}
        ·{' '}
        <Link to="/status" className="underline underline-offset-4">
          System status
        </Link>
      </p>
    </div>
  );
}
