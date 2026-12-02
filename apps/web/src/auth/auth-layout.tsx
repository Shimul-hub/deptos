import { GraduationCap } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { APP_NAME, DEPARTMENT_NAME } from '@damp/shared';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';

interface AuthLayoutProps {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}

/** Centred card used by sign-in, activation and password pages. */
export function AuthLayout({ title, description, children, footer }: AuthLayoutProps) {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-6 px-4 py-8">
      <div className="flex items-center gap-3">
        <span className="bg-primary text-primary-foreground flex size-11 shrink-0 items-center justify-center rounded-xl">
          <GraduationCap className="size-6" aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="leading-tight font-semibold">{APP_NAME}</p>
          <p className="text-muted-foreground text-sm">{DEPARTMENT_NAME}, SUST</p>
        </div>
      </div>

      <Card>
        <CardHeader>
          <h1 className="text-xl leading-none font-semibold">{title}</h1>
          {description ? <CardDescription>{description}</CardDescription> : null}
        </CardHeader>
        <CardContent>{children}</CardContent>
      </Card>

      {footer ? <div className="text-muted-foreground text-center text-sm">{footer}</div> : null}

      {import.meta.env.DEV ? (
        <p className="text-muted-foreground text-center text-xs">
          Development:{' '}
          <Link to="/dev/outbox" className="underline underline-offset-4">
            e-mail outbox
          </Link>{' '}
          ·{' '}
          <Link to="/status" className="underline underline-offset-4">
            system status
          </Link>
        </p>
      ) : null}
    </div>
  );
}

export const linkClass = 'text-primary font-medium underline-offset-4 hover:underline';
