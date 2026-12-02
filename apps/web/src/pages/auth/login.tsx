import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { LoaderCircle } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { Link, useLocation, useNavigate } from 'react-router';
import type { z } from 'zod';
import { authResponseSchema, loginRequestSchema, type AuthResponse } from '@damp/shared';
import { useAuth } from '@/auth/auth-context';
import { AuthLayout, linkClass } from '@/auth/auth-layout';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { apiRequest, errorMessage } from '@/lib/api';

type LoginForm = z.input<typeof loginRequestSchema>;

interface LoginLocationState {
  from?: string;
  notice?: string;
}

export function LoginPage() {
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const state = (useLocation().state ?? {}) as LoginLocationState;

  const form = useForm<LoginForm>({
    resolver: zodResolver(loginRequestSchema),
    defaultValues: { email: '', password: '' },
  });

  const login = useMutation({
    mutationFn: (values: LoginForm) =>
      apiRequest<AuthResponse>('/auth/login', {
        method: 'POST',
        body: values,
        schema: authResponseSchema,
      }),
    onSuccess: ({ user }) => {
      setUser(user);
      // Return to the page the person was trying to open, if it is one of ours.
      const target = state.from?.startsWith('/') && !state.from.startsWith('//') ? state.from : '/';
      navigate(target, { replace: true });
    },
    onError: () => form.resetField('password'),
  });

  return (
    <AuthLayout
      title="Sign in"
      description="Use the e-mail address registered with the department."
      footer={
        <>
          First time here?{' '}
          <Link to="/activate" className={linkClass}>
            Activate your account
          </Link>
        </>
      }
    >
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={form.handleSubmit((values) => login.mutate(values))}
      >
        {state.notice && !login.isError ? <Alert variant="success">{state.notice}</Alert> : null}
        {login.isError ? <Alert variant="error">{errorMessage(login.error)}</Alert> : null}

        <FormField
          label="E-mail address"
          type="email"
          autoComplete="username"
          inputMode="email"
          autoFocus
          error={form.formState.errors.email?.message}
          {...form.register('email')}
        />
        <FormField
          label="Password"
          type="password"
          autoComplete="current-password"
          labelAction={
            <Link to="/forgot-password" className={`${linkClass} text-sm`}>
              Forgot password?
            </Link>
          }
          error={form.formState.errors.password?.message}
          {...form.register('password')}
        />
        <Button type="submit" size="lg" disabled={login.isPending}>
          {login.isPending ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
          Sign in
        </Button>
      </form>
    </AuthLayout>
  );
}
