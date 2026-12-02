import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { LoaderCircle } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import {
  PASSWORD_MIN_LENGTH,
  changePasswordRequestSchema,
  messageResponseSchema,
  type MessageResponse,
} from '@damp/shared';
import { useAuth } from '@/auth/auth-context';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Page } from '@/layout/page';
import { ApiError, apiRequest, errorMessage } from '@/lib/api';

const formSchema = changePasswordRequestSchema
  .extend({ confirm: z.string() })
  .refine((values) => values.newPassword === values.confirm, {
    path: ['confirm'],
    message: 'The two passwords do not match.',
  })
  .refine((values) => values.newPassword !== values.currentPassword, {
    path: ['newPassword'],
    message: 'Choose a password that is different from the current one.',
  });
type ChangePasswordForm = z.infer<typeof formSchema>;

export function ChangePasswordPage() {
  const { user } = useAuth();
  const form = useForm<ChangePasswordForm>({
    resolver: zodResolver(formSchema),
    defaultValues: { currentPassword: '', newPassword: '', confirm: '' },
  });

  const change = useMutation({
    mutationFn: ({ currentPassword, newPassword }: ChangePasswordForm) =>
      apiRequest<MessageResponse>('/auth/password/change', {
        method: 'POST',
        body: { currentPassword, newPassword },
        schema: messageResponseSchema,
      }),
    onSuccess: () => form.reset(),
    onError: (error) => {
      if (!(error instanceof ApiError)) return;
      for (const field of error.fieldErrors) {
        if (field.path === 'currentPassword' || field.path === 'newPassword') {
          form.setError(field.path, { message: field.message });
        }
        if (field.path === 'password') form.setError('newPassword', { message: field.message });
      }
    },
  });

  const hasFieldErrors = change.error instanceof ApiError && change.error.fieldErrors.length > 0;

  return (
    <Page
      title="Change password"
      description="Your other devices will be signed out. This one stays signed in."
      width="narrow"
    >
      <Card>
        <CardContent className="pt-5 sm:pt-6">
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={form.handleSubmit((values) => change.mutate(values))}
          >
            {change.isSuccess ? <Alert variant="success">{change.data.message}</Alert> : null}
            {change.isError && !hasFieldErrors ? (
              <Alert variant="error">{errorMessage(change.error)}</Alert>
            ) : null}
            <input
              type="email"
              autoComplete="username"
              value={user?.email ?? ''}
              readOnly
              hidden
              aria-hidden
            />
            <FormField
              label="Current password"
              type="password"
              autoComplete="current-password"
              error={form.formState.errors.currentPassword?.message}
              {...form.register('currentPassword')}
            />
            <FormField
              label="New password"
              type="password"
              autoComplete="new-password"
              hint={`At least ${PASSWORD_MIN_LENGTH} characters. A few unrelated words work well.`}
              error={form.formState.errors.newPassword?.message}
              {...form.register('newPassword')}
            />
            <FormField
              label="Repeat the new password"
              type="password"
              autoComplete="new-password"
              error={form.formState.errors.confirm?.message}
              {...form.register('confirm')}
            />
            <Button type="submit" size="lg" disabled={change.isPending}>
              {change.isPending ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
              Change password
            </Button>
          </form>
        </CardContent>
      </Card>
    </Page>
  );
}
