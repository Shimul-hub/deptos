import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle, MonitorSmartphone, Pencil } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate, useParams } from 'react-router';
import { z } from 'zod';
import { profileSchema, updateOwnProfileRequestSchema, type Profile } from '@damp/shared';
import { useAuth } from '@/auth/auth-context';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Page } from '@/layout/page';
import { ApiError, apiRequest, errorMessage } from '@/lib/api';
import { NoAccessPage } from '@/auth/route-guards';
import { PROFILE_QUERY_KEY } from './home';

const roleLabels = { STUDENT: 'Student', TEACHER: 'Teacher', ADMIN: 'Administrator' } as const;

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col-reverse">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="text-sm font-medium break-words">{children}</dd>
    </div>
  );
}

// An empty box means "remove my number".
const phoneFormSchema = z.object({
  phone: z.union([z.literal(''), updateOwnProfileRequestSchema.shape.phone.unwrap()]),
});
type PhoneForm = z.infer<typeof phoneFormSchema>;

function PhoneEditor({ profile }: { profile: Profile }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const form = useForm<PhoneForm>({
    resolver: zodResolver(phoneFormSchema),
    defaultValues: { phone: profile.phone ?? '' },
  });

  const save = useMutation({
    mutationFn: (values: PhoneForm) =>
      apiRequest<Profile>('/profiles/me', {
        method: 'PATCH',
        body: { phone: values.phone === '' ? null : values.phone },
        schema: profileSchema,
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(PROFILE_QUERY_KEY, updated);
      form.reset({ phone: updated.phone ?? '' });
      setEditing(false);
    },
  });

  if (!editing) {
    return (
      <div className="flex items-center gap-2">
        <span>{profile.phone ?? 'Not provided'}</span>
        <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
          <Pencil aria-hidden /> {profile.phone ? 'Change' : 'Add'}
        </Button>
      </div>
    );
  }

  return (
    <form
      noValidate
      className="mt-1 flex flex-col gap-3 font-normal"
      onSubmit={form.handleSubmit((values) => save.mutate(values))}
    >
      {save.isError ? <Alert variant="error">{errorMessage(save.error)}</Alert> : null}
      <FormField
        label="Phone number"
        type="tel"
        autoComplete="tel"
        inputMode="tel"
        autoFocus
        hint="Visible only to you and department administrators. Leave empty to remove it."
        error={form.formState.errors.phone?.message}
        {...form.register('phone')}
      />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={save.isPending}>
          {save.isPending ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
          Save
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            form.reset({ phone: profile.phone ?? '' });
            save.reset();
            setEditing(false);
          }}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}

function SecurityCard() {
  const { signOut } = useAuth();
  const navigate = useNavigate();
  const leave = useMutation({
    mutationFn: () => signOut(true),
    onSettled: () => navigate('/login', { replace: true }),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Security</CardTitle>
        <CardDescription>
          If you signed in on a shared computer and forgot to sign out, end every session here.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2 sm:flex-row">
        <Button variant="outline" onClick={() => navigate('/account/password')}>
          Change password
        </Button>
        <Button variant="outline" onClick={() => leave.mutate()} disabled={leave.isPending}>
          <MonitorSmartphone aria-hidden /> Sign out on all devices
        </Button>
      </CardContent>
    </Card>
  );
}

function ProfileView({ profile }: { profile: Profile }) {
  const { student, teacher } = profile;
  const badges: string[] = profile.roles.map((role) => roleLabels[role]);
  if (student?.isClassRepresentative) badges.push('Class Representative');

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>{profile.fullName}</CardTitle>
          <div className="flex flex-wrap gap-2 pt-1">
            {badges.map((label) => (
              <Badge key={label} variant="secondary">
                {label}
              </Badge>
            ))}
          </div>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
            <Detail label="E-mail">{profile.email ?? 'Not on record'}</Detail>
            {profile.isSelf ? (
              <Detail label="Phone">
                <PhoneEditor profile={profile} />
              </Detail>
            ) : profile.phone ? (
              <Detail label="Phone">{profile.phone}</Detail>
            ) : null}
            {student ? (
              <>
                <Detail label="Registration number">{student.registrationNo}</Detail>
                <Detail label="Class roll">{student.classRoll ?? '—'}</Detail>
                <Detail label="Batch">
                  {student.batch.name} (admitted {student.batch.admissionSession})
                </Detail>
                <Detail label="Current semester">
                  {student.currentSemester
                    ? `${student.currentSemester.code} · Session ${student.currentSemester.academicSession}`
                    : 'None running'}
                </Detail>
              </>
            ) : null}
            {teacher ? (
              <>
                <Detail label="Designation">{teacher.designation}</Detail>
                <Detail label="Department">
                  {teacher.department.name} ({teacher.department.code})
                </Detail>
              </>
            ) : null}
          </dl>
        </CardContent>
      </Card>

      {student ? (
        <Card>
          <CardHeader>
            <CardTitle>Enrolled courses</CardTitle>
            <CardDescription>
              {student.courses.length === 0
                ? 'Not enrolled in any course this semester.'
                : `${student.courses.length} course(s) · ${student.courses.reduce((s, c) => s + c.credits, 0)} credits this semester`}
            </CardDescription>
          </CardHeader>
          {student.courses.length > 0 ? (
            <CardContent>
              <ul className="divide-y rounded-lg border">
                {student.courses.map((course) => (
                  <li
                    key={course.offeringId}
                    className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium">
                        {course.code} · {course.title}
                      </p>
                      <p className="text-muted-foreground text-xs">
                        {course.teachers.join(', ') || 'Teacher not assigned'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {course.isRetake ? <Badge variant="outline">Retake</Badge> : null}
                      <span className="text-muted-foreground text-xs">
                        {course.credits} credits
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </CardContent>
          ) : null}
        </Card>
      ) : null}

      {teacher ? (
        <Card>
          <CardHeader>
            <CardTitle>Courses being taught</CardTitle>
            <CardDescription>
              {teacher.courses.length === 0
                ? 'No courses in a running or upcoming semester.'
                : 'Running and upcoming semesters'}
            </CardDescription>
          </CardHeader>
          {teacher.courses.length > 0 ? (
            <CardContent>
              <ul className="divide-y rounded-lg border">
                {teacher.courses.map((course) => (
                  <li
                    key={course.offeringId}
                    className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium">
                        {course.code} · {course.title}
                      </p>
                      <p className="text-muted-foreground text-xs">
                        {course.batchName} · Semester {course.semesterCode}
                      </p>
                    </div>
                    <span className="text-muted-foreground text-xs">
                      {course.studentCount} students · {course.credits} credits
                    </span>
                  </li>
                ))}
              </ul>
            </CardContent>
          ) : null}
        </Card>
      ) : null}

      {profile.isSelf ? <SecurityCard /> : null}
    </>
  );
}

/** `/profile` shows your own profile; `/people/:userId` shows someone else's, if you may see it. */
export function ProfilePage() {
  const { userId } = useParams();
  const { user } = useAuth();
  const isOwn = !userId || userId === user?.id;

  const profile = useQuery({
    queryKey: isOwn ? PROFILE_QUERY_KEY : ['profile', userId],
    queryFn: ({ signal }) =>
      apiRequest<Profile>(isOwn ? '/profiles/me' : `/profiles/${userId}`, {
        schema: profileSchema,
        signal,
      }),
    retry: false,
  });

  if (profile.error instanceof ApiError && profile.error.status === 403) return <NoAccessPage />;

  return (
    <Page
      title={isOwn ? 'My profile' : 'Profile'}
      description={
        isOwn
          ? 'Your official details are maintained by the department. Contact an administrator if something is wrong.'
          : undefined
      }
    >
      {profile.isPending ? (
        <div className="text-muted-foreground flex items-center gap-2 text-sm" role="status">
          <LoaderCircle className="size-4 animate-spin" aria-hidden /> Loading profile…
        </div>
      ) : profile.isError ? (
        <Alert variant="error">{errorMessage(profile.error)}</Alert>
      ) : (
        <ProfileView profile={profile.data} />
      )}
    </Page>
  );
}
