import { cva, type VariantProps } from 'class-variance-authority';
import { CircleAlert, CircleCheck, Info } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

const alertVariants = cva('flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-sm', {
  variants: {
    variant: {
      info: 'border-border bg-muted text-foreground',
      success: 'border-success/30 bg-success/10 text-foreground',
      error: 'border-destructive/30 bg-destructive/10 text-foreground',
    },
  },
  defaultVariants: { variant: 'info' },
});

const icons = { info: Info, success: CircleCheck, error: CircleAlert } as const;
const iconColors = {
  info: 'text-muted-foreground',
  success: 'text-success',
  error: 'text-destructive',
} as const;

export type AlertProps = ComponentProps<'div'> & VariantProps<typeof alertVariants>;

export function Alert({ className, variant, children, ...props }: AlertProps) {
  const kind = variant ?? 'info';
  const Icon = icons[kind];
  return (
    <div
      // Errors interrupt screen readers; other messages wait their turn.
      role={kind === 'error' ? 'alert' : 'status'}
      className={cn(alertVariants({ variant }), className)}
      {...props}
    >
      <Icon className={cn('mt-0.5 size-4 shrink-0', iconColors[kind])} aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
