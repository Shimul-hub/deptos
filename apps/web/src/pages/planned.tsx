import { Hammer } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import type { NavItem } from '@/layout/nav';
import { Page } from '@/layout/page';

/** Shown for a section that is on the build plan but not built yet. */
export function PlannedPage({ item }: { item: NavItem }) {
  return (
    <Page title={item.label}>
      <Card>
        <CardContent className="flex flex-col items-center gap-3 px-6 py-12 text-center">
          <span className="bg-accent text-accent-foreground flex size-12 items-center justify-center rounded-full">
            <Hammer className="size-5" aria-hidden />
          </span>
          <h2 className="text-base font-semibold">This section is being built</h2>
          <p className="text-muted-foreground max-w-md text-sm">{item.planned?.summary}</p>
          <p className="text-muted-foreground text-xs">
            Planned for Step {item.planned?.step} of the build.
          </p>
        </CardContent>
      </Card>
    </Page>
  );
}
