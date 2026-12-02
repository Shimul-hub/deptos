import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface PageProps {
  title: string;
  description?: ReactNode;
  /** Buttons shown beside the title. */
  actions?: ReactNode;
  /** Narrow pages (forms) read better at a smaller width. */
  width?: 'narrow' | 'normal' | 'wide';
  children: ReactNode;
}

const widths = { narrow: 'max-w-xl', normal: 'max-w-4xl', wide: 'max-w-6xl' } as const;

/** Standard page frame inside the app shell: heading, optional actions, content. */
export function Page({ title, description, actions, width = 'normal', children }: PageProps) {
  return (
    <div
      className={cn('mx-auto flex w-full flex-col gap-6 px-4 py-6 sm:px-6 lg:py-8', widths[width])}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{title}</h1>
          {description ? <p className="text-muted-foreground mt-1 text-sm">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
      {children}
    </div>
  );
}
