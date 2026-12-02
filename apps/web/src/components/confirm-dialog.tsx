import * as Dialog from '@radix-ui/react-dialog';
import { LoaderCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';

interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  /** Red confirm button for actions that take something away. */
  destructive?: boolean;
  pending?: boolean;
  error?: string | null;
  onConfirm: () => void;
  /** Extra form controls, e.g. a reason field. */
  children?: ReactNode;
}

/** Asks "are you sure?" before an action that affects someone's access. */
export function ConfirmDialog(props: ConfirmDialogProps) {
  return (
    <Dialog.Root open={props.open} onOpenChange={props.onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Content className="bg-background fixed top-1/2 left-1/2 z-50 flex w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-xl border p-5 shadow-lg outline-none sm:p-6">
          <div className="flex flex-col gap-1.5">
            <Dialog.Title className="text-base font-semibold">{props.title}</Dialog.Title>
            <Dialog.Description className="text-muted-foreground text-sm">
              {props.description}
            </Dialog.Description>
          </div>
          {props.children}
          {props.error ? <Alert variant="error">{props.error}</Alert> : null}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Dialog.Close asChild>
              <Button variant="outline" disabled={props.pending}>
                Cancel
              </Button>
            </Dialog.Close>
            <Button
              variant={props.destructive ? 'destructive' : 'default'}
              onClick={props.onConfirm}
              disabled={props.pending}
            >
              {props.pending ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
              {props.confirmLabel}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
