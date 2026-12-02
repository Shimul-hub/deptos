// Building blocks shared by the activation and password-reset pages.
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery } from '@tanstack/react-query';
import { LoaderCircle } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { z } from 'zod';
import {
  PASSWORD_MIN_LENGTH,
  emailOnlyRequestSchema,
  linkPreviewSchema,
  messageResponseSchema,
  newPasswordSchema,
  type LinkPreview,
  type MessageResponse,
} from '@damp/shared';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ApiError, apiRequest, errorMessage } from '@/lib/api';
import { linkClass } from './auth-layout';

/**
 * Reads the one-time token from the address ("…#token=abc") and then removes
 * it from the address bar, so it does not stay in the browser history.
 */
export function useLinkToken(): string | null {
  const [token] = useState(() => {
    const match = /^#token=([A-Za-z0-9_-]+)$/.exec(window.location.hash);
    if (match) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    return match?.[1] ?? null;
  });
  return token;
}

// ─────────────────── Ask for a link by e-mail ───────────────────

type EmailForm = z.input<typeof emailOnlyRequestSchema>;

interface RequestLinkFormProps {
  endpoint: '/auth/activation/request' | '/auth/password/forgot';
  submitLabel: string;
}

export function RequestLinkForm({ endpoint, submitLabel }: RequestLinkFormProps) {
  const form = useForm<EmailForm>({
    resolver: zodResolver(emailOnlyRequestSchema),
    defaultValues: { email: '' },
  });
  const request = useMutation({
    mutationFn: (values: EmailForm) =>
      apiRequest<MessageResponse>(endpoint, {
        method: 'POST',
        body: values,
        schema: messageResponseSchema,
      }),
  });

  if (request.isSuccess) {
    return (
      <div className="flex flex-col gap-4">
        <Alert variant="success">{request.data.message}</Alert>
        <p className="text-muted-foreground text-sm">
          The link can take a minute to arrive. Check your spam folder too.
        </p>
        {import.meta.env.DEV ? (
          <Alert>
            Development mode: no e-mail is really sent. Open the{' '}
            <Link to="/dev/outbox" className={linkClass}>
              e-mail outbox
            </Link>{' '}
            to find the link.
          </Alert>
        ) : null}
        <Button variant="outline" onClick={() => request.reset()}>
          Use a different address
        </Button>
      </div>
    );
  }

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={form.handleSubmit((values) => request.mutate(values))}
    >
      {request.isError ? <Alert variant="error">{errorMessage(request.error)}</Alert> : null}
      <FormField
        label="E-mail address"
        type="email"
        autoComplete="email"
        inputMode="email"
        autoFocus
        error={form.formState.errors.email?.message}
        {...form.register('email')}
      />
      <Button type="submit" size="lg" disabled={request.isPending}>
        {request.isPending ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
        {submitLabel}
      </Button>
    </form>
  );
}

// ─────────────────── Choose a password with a link ───────────────────

const setPasswordFormSchema = z
  .object({ password: newPasswordSchema, confirm: z.string() })
  .refine((values) => values.password === values.confirm, {
    path: ['confirm'],
    message: 'The two passwords do not match.',
  });
type SetPasswordForm = z.infer<typeof setPasswordFormSchema>;

interface SetPasswordWithLinkProps<T> {
  token: string;
  verifyEndpoint: '/auth/activation/verify' | '/auth/password/reset/verify';
  submitEndpoint: '/auth/activation/complete' | '/auth/password/reset';
  responseSchema: z.ZodType<T>;
  submitLabel: string;
  /** Greeting shown once the link has been checked. */
  intro: (preview: LinkPreview) => ReactNode;
  /** What to show when the link is expired, used or malformed. */
  invalidLinkHelp: ReactNode;
  onDone: (result: T) => void;
}

export function SetPasswordWithLink<T>(props: SetPasswordWithLinkProps<T>) {
  const { token, verifyEndpoint, submitEndpoint, responseSchema, submitLabel } = props;

  const preview = useQuery({
    queryKey: ['auth', 'link', verifyEndpoint, token],
    queryFn: () =>
      apiRequest<LinkPreview>(verifyEndpoint, {
        method: 'POST',
        body: { token },
        schema: linkPreviewSchema,
      }),
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });

  const form = useForm<SetPasswordForm>({
    resolver: zodResolver(setPasswordFormSchema),
    defaultValues: { password: '', confirm: '' },
  });

  const submit = useMutation({
    mutationFn: (values: SetPasswordForm) =>
      apiRequest<T>(submitEndpoint, {
        method: 'POST',
        body: { token, password: values.password },
        schema: responseSchema,
      }),
    onSuccess: props.onDone,
    onError: (error) => {
      if (error instanceof ApiError) {
        for (const field of error.fieldErrors) {
          if (field.path === 'password') form.setError('password', { message: field.message });
        }
      }
    },
  });

  if (preview.isPending) {
    return (
      <div className="text-muted-foreground flex items-center gap-2 text-sm" role="status">
        <LoaderCircle className="size-4 animate-spin" aria-hidden /> Checking your link…
      </div>
    );
  }

  const linkDead =
    (preview.error instanceof ApiError && preview.error.code === 'LINK_INVALID') ||
    (submit.error instanceof ApiError && submit.error.code === 'LINK_INVALID');

  if (preview.isError || linkDead) {
    return (
      <div className="flex flex-col gap-4">
        <Alert variant="error">{errorMessage(preview.error ?? submit.error)}</Alert>
        {linkDead ? props.invalidLinkHelp : null}
      </div>
    );
  }

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={form.handleSubmit((values) => submit.mutate(values))}
    >
      <div className="text-sm">{props.intro(preview.data)}</div>
      {submit.isError ? <Alert variant="error">{errorMessage(submit.error)}</Alert> : null}
      {/* Lets password managers save the new password under the right account. */}
      <input
        type="email"
        autoComplete="username"
        value={preview.data.email}
        readOnly
        hidden
        aria-hidden
      />
      <FormField
        label="New password"
        type="password"
        autoComplete="new-password"
        autoFocus
        hint={`At least ${PASSWORD_MIN_LENGTH} characters. A few unrelated words work well.`}
        error={form.formState.errors.password?.message}
        {...form.register('password')}
      />
      <FormField
        label="Repeat the password"
        type="password"
        autoComplete="new-password"
        error={form.formState.errors.confirm?.message}
        {...form.register('confirm')}
      />
      <Button type="submit" size="lg" disabled={submit.isPending}>
        {submit.isPending ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
        {submitLabel}
      </Button>
    </form>
  );
}
