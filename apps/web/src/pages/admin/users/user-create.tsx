import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, LoaderCircle } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  adminUserDetailSchema,
  createUserRequestSchema,
  type AdminUserDetail,
  type CreateUserRequest,
} from '@damp/shared';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { SelectField } from '@/components/ui/select';
import { Page } from '@/layout/page';
import { ApiError, apiRequest, errorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';
import { USERS_KEY, useAdminLookups } from './shared';

type Kind = CreateUserRequest['kind'];

const KINDS: { value: Kind; label: string; help: string }[] = [
  { value: 'STUDENT', label: 'Student', help: 'Belongs to a batch and enrols in courses.' },
  { value: 'TEACHER', label: 'Teacher', help: 'Teaches courses; can also be an administrator.' },
  {
    value: 'STAFF',
    label: 'Administrator',
    help: 'Department staff who manage the system but neither teach nor study.',
  },
];

type FieldErrors = Record<string, string>;

/** Add one person by hand. For a whole class list, the import is faster. */
export function UserCreatePage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const lookups = useAdminLookups();
  const [kind, setKind] = useState<Kind>('STUDENT');
  const [errors, setErrors] = useState<FieldErrors>({});

  const create = useMutation({
    mutationFn: (input: CreateUserRequest) =>
      apiRequest<AdminUserDetail>('/admin/users', {
        method: 'POST',
        body: input,
        schema: adminUserDetailSchema,
      }),
    onSuccess: async (user) => {
      await queryClient.invalidateQueries({ queryKey: USERS_KEY });
      navigate(`/admin/users/${user.id}`, { replace: true });
    },
    onError: (error) => {
      if (error instanceof ApiError) {
        setErrors(Object.fromEntries(error.fieldErrors.map((f) => [f.path, f.message])));
      }
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget));
    const parsed = createUserRequestSchema.safeParse({
      ...form,
      kind,
      isAdmin: form.isAdmin === 'on',
    });
    if (!parsed.success) {
      const next: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? '');
        next[key] ??= issue.message;
      }
      setErrors(next);
      create.reset();
      return;
    }
    setErrors({});
    create.mutate(parsed.data);
  }

  const home = lookups.data?.departments.find(
    (dept) => dept.code === lookups.data?.homeDepartmentCode,
  );
  const generalError =
    create.isError && Object.keys(errors).length === 0 ? errorMessage(create.error) : null;

  return (
    <Page
      title="Add person"
      description="They will get a 'not activated' account. Give them an activation link from their page afterwards."
      width="narrow"
      actions={
        <Link
          to="/admin/users"
          className="text-muted-foreground hover:text-foreground flex items-center gap-1.5 text-sm"
        >
          <ArrowLeft className="size-4" aria-hidden /> Users
        </Link>
      }
    >
      <Card>
        <CardContent className="pt-5 sm:pt-6">
          <form noValidate className="flex flex-col gap-4" onSubmit={submit}>
            <fieldset>
              <legend className="mb-1.5 text-sm font-medium">This person is a</legend>
              <div className="grid grid-cols-3 gap-2">
                {KINDS.map((option) => (
                  <label
                    key={option.value}
                    className={cn(
                      'flex min-h-11 cursor-pointer items-center justify-center rounded-md border px-2 text-center text-sm font-medium',
                      'has-focus-visible:ring-ring/50 has-focus-visible:ring-[3px]',
                      kind === option.value
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'hover:bg-accent',
                    )}
                  >
                    <input
                      type="radio"
                      name="kindChoice"
                      className="sr-only"
                      checked={kind === option.value}
                      onChange={() => {
                        setKind(option.value);
                        setErrors({});
                      }}
                    />
                    {option.label}
                  </label>
                ))}
              </div>
              <p className="text-muted-foreground mt-1.5 text-xs">
                {KINDS.find((option) => option.value === kind)?.help}
              </p>
            </fieldset>

            {generalError ? <Alert variant="error">{generalError}</Alert> : null}

            <FormField
              label="Full name"
              name="fullName"
              autoComplete="off"
              error={errors.fullName}
            />
            <FormField
              label={kind === 'STAFF' ? 'E-mail address' : 'E-mail address (optional)'}
              name="email"
              type="email"
              autoComplete="off"
              hint={
                kind === 'STAFF'
                  ? undefined
                  : 'Without an e-mail the person is on record but cannot sign in.'
              }
              error={errors.email}
            />
            <FormField
              label="Phone (optional)"
              name="phone"
              type="tel"
              autoComplete="off"
              error={errors.phone}
            />

            {kind === 'STUDENT' ? (
              <>
                <FormField
                  label="Registration number"
                  name="registrationNo"
                  inputMode="numeric"
                  autoComplete="off"
                  error={errors.registrationNo}
                />
                <SelectField label="Batch" name="batchId" defaultValue="" error={errors.batchId}>
                  <option value="" disabled>
                    Choose a batch
                  </option>
                  {lookups.data?.batches.map((batch) => (
                    <option key={batch.id} value={batch.id}>
                      {batch.name} ({batch.admissionSession})
                    </option>
                  ))}
                </SelectField>
                <FormField
                  label="Class roll (optional)"
                  name="classRoll"
                  inputMode="numeric"
                  autoComplete="off"
                  error={errors.classRoll}
                />
                <FormField
                  label="Section (optional)"
                  name="section"
                  maxLength={1}
                  autoComplete="off"
                  hint="Only when the batch is split into sections, like A and B."
                  error={errors.section}
                />
              </>
            ) : null}

            {kind === 'TEACHER' ? (
              <>
                <FormField
                  label="Designation"
                  name="designation"
                  placeholder="Assistant Professor"
                  autoComplete="off"
                  error={errors.designation}
                />
                <FormField
                  label="Initials (optional)"
                  name="initials"
                  placeholder="MSR"
                  autoComplete="off"
                  hint="The short code used on the printed routine."
                  error={errors.initials}
                />
                <SelectField
                  label="Department"
                  name="departmentId"
                  key={home?.id ?? 'loading'}
                  defaultValue={home?.id ?? ''}
                  error={errors.departmentId}
                >
                  <option value="" disabled>
                    Choose a department
                  </option>
                  {lookups.data?.departments.map((dept) => (
                    <option key={dept.id} value={dept.id}>
                      {dept.code} · {dept.name}
                    </option>
                  ))}
                </SelectField>
                <label className="flex items-start gap-2.5 text-sm">
                  <input type="checkbox" name="isAdmin" className="accent-primary mt-0.5 size-4" />
                  <span>
                    Also make this teacher a department administrator
                    <span className="text-muted-foreground block text-xs">
                      Administrators can manage users, semesters, rooms and the routine.
                    </span>
                  </span>
                </label>
              </>
            ) : null}

            <Button type="submit" size="lg" disabled={create.isPending}>
              {create.isPending ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
              Add person
            </Button>
          </form>
        </CardContent>
      </Card>
    </Page>
  );
}
