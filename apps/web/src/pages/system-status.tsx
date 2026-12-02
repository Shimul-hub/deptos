import { useQuery } from '@tanstack/react-query';
import {
  CircleAlert,
  CircleCheck,
  Database,
  GraduationCap,
  LoaderCircle,
  MonitorSmartphone,
  RefreshCw,
  Server,
} from 'lucide-react';
import type { ComponentType, ReactNode } from 'react';
import {
  APP_NAME,
  DEPARTMENT_NAME,
  UNIVERSITY_NAME,
  healthResponseSchema,
  type HealthResponse,
} from '@damp/shared';
import { DatabaseContents } from '@/components/database-contents';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { apiRequest } from '@/lib/api';

type ServiceState = 'up' | 'down' | 'checking' | 'unknown';

function StatusBadge({ state }: { state: ServiceState }) {
  switch (state) {
    case 'up':
      return (
        <Badge variant="success">
          <CircleCheck aria-hidden /> Connected
        </Badge>
      );
    case 'down':
      return (
        <Badge variant="destructive">
          <CircleAlert aria-hidden /> Not connected
        </Badge>
      );
    case 'checking':
      return (
        <Badge variant="secondary">
          <LoaderCircle aria-hidden className="animate-spin" /> Checking
        </Badge>
      );
    default:
      return <Badge variant="outline">Unknown</Badge>;
  }
}

interface ServiceRowProps {
  icon: ComponentType<{ className?: string }>;
  name: string;
  state: ServiceState;
  children: ReactNode;
}

function ServiceRow({ icon: Icon, name, state, children }: ServiceRowProps) {
  return (
    <li className="flex items-start gap-3 py-4 first:pt-0 last:pb-0">
      <span className="bg-accent text-accent-foreground mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg">
        <Icon className="size-4.5" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <h3 className="text-sm font-medium">{name}</h3>
          <StatusBadge state={state} />
        </div>
        <p className="text-muted-foreground mt-1 text-sm break-words">{children}</p>
      </div>
    </li>
  );
}

function formatUptime(seconds: number) {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
  return `${Math.floor(seconds / 3600)} h ${Math.floor((seconds % 3600) / 60)} min`;
}

export function SystemStatusPage() {
  const health = useQuery({
    queryKey: ['health'],
    queryFn: ({ signal }) =>
      apiRequest<HealthResponse>('/health', {
        schema: healthResponseSchema,
        acceptStatuses: [503],
        signal,
      }),
    refetchInterval: 5000,
    retry: false,
  });

  const firstLoad = health.isPending;
  const apiState: ServiceState = firstLoad ? 'checking' : health.isError ? 'down' : 'up';
  const dbState: ServiceState = firstLoad
    ? 'checking'
    : health.isError
      ? 'unknown'
      : health.data.database.status;
  const allUp = apiState === 'up' && dbState === 'up';

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col gap-6 px-4 py-8 sm:py-14">
      <header className="flex items-center gap-3">
        <span className="bg-primary text-primary-foreground flex size-11 shrink-0 items-center justify-center rounded-xl">
          <GraduationCap className="size-6" aria-hidden />
        </span>
        <div className="min-w-0">
          <h1 className="text-lg leading-tight font-semibold sm:text-xl">{APP_NAME}</h1>
          <p className="text-muted-foreground text-sm">
            {DEPARTMENT_NAME}, {UNIVERSITY_NAME}
          </p>
        </div>
      </header>

      <Card>
        <CardHeader className="flex-row items-start justify-between gap-4">
          <div className="flex flex-col gap-1.5">
            <CardTitle>System status</CardTitle>
            <CardDescription aria-live="polite">
              {firstLoad
                ? 'Checking the local services…'
                : allUp
                  ? 'Everything is running. The foundation is ready.'
                  : 'Something is not running. See the details below.'}
            </CardDescription>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void health.refetch()}
            disabled={health.isFetching}
          >
            <RefreshCw className={health.isFetching ? 'animate-spin' : undefined} aria-hidden />
            Refresh
          </Button>
        </CardHeader>
        <CardContent>
          <ul className="divide-y">
            <ServiceRow icon={MonitorSmartphone} name="Web app" state="up">
              React app served from {window.location.origin}
            </ServiceRow>

            <ServiceRow icon={Server} name="API server" state={apiState}>
              {apiState === 'up' && health.data
                ? `Version ${health.data.api.version} · ${health.data.api.environment} · up for ${formatUptime(health.data.api.uptimeSeconds)}`
                : apiState === 'down'
                  ? 'The API did not answer. Make sure "npm run dev" is still running.'
                  : 'Contacting the API…'}
            </ServiceRow>

            <ServiceRow icon={Database} name="Database" state={dbState}>
              {dbState === 'up' && health.data
                ? `${health.data.database.version} · answered in ${health.data.database.latencyMs} ms · ${health.data.database.appliedMigrations} migration(s) applied`
                : dbState === 'down'
                  ? 'The API is running but cannot reach PostgreSQL.'
                  : dbState === 'unknown'
                    ? 'Unknown while the API is unreachable.'
                    : 'Checking the database…'}
            </ServiceRow>
          </ul>
        </CardContent>
      </Card>

      <DatabaseContents />

      <Card>
        <CardHeader>
          <CardTitle>Build progress</CardTitle>
          <CardDescription>Step 13 of 28 — course classroom and materials.</CardDescription>
        </CardHeader>
      </Card>

      <footer className="text-muted-foreground mt-auto text-center text-xs">
        Status refreshes every 5 seconds.
        {health.data ? ` Server time zone: ${health.data.api.timeZone}.` : null}
      </footer>
    </div>
  );
}
