import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, Copy, LoaderCircle } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import {
  activationLinkResponseSchema,
  adminUserDetailSchema,
  updateUserRequestSchema,
  type ActivationLinkResponse,
  type AdminUserDetail,
} from '@damp/shared';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { SelectField } from '@/components/ui/select';
import { Page } from '@/layout/page';
import { ApiError, apiRequest, errorMessage } from '@/lib/api';
import { RoleBadges, StatusBadge, USERS_KEY, useAdminLookups } from './shared';

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const formatTime = (iso: string | null) => (iso ? dateTime.format(new Date(iso)) : 'Never');

/** Runs one action on the user and puts the fresh record into the cache. */
function useUserAction<TBody>(userId: string, path: string, method: 'POST' | 'PUT' | 'PATCH') {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: TBody) =>
      apiRequest<AdminUserDetail>(`/admin/users/${userId}${path}`, {
        method,
        body,
        schema: adminUserDetailSchema,
      }),
    onSuccess: async (user) => {
      queryClient.setQueryData([...USERS_KEY, 'detail', userId], user);
      await queryClient.invalidateQueries({ queryKey: [...USERS_KEY, 'list'] });
      await queryClient.invalidateQueries({ queryKey: [...USERS_KEY, 'lookups'] });
    },
  });
}

// ───────────────────────────── Details form ─────────────────────────────

function DetailsCard({ user }: { user: AdminUserDetail }) {
  const lookups = useAdminLookups();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useUserAction<unknown>(user.id, '', 'PATCH');

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = updateUserRequestSchema.safeParse(
      Object.fromEntries(new FormData(event.currentTarget)),
    );
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) next[String(issue.path[0] ?? '')] ??= issue.message;
      setErrors(next);
      save.reset();
      return;
    }
    setErrors({});
    save.mutate(parsed.data, {
      onError: (error) => {
        if (error instanceof ApiError) {
          setErrors(Object.fromEntries(error.fieldErrors.map((f) => [f.path, f.message])));
        }
      },
    });
  }

  const generalError =
    save.isError && Object.keys(errors).length === 0 ? errorMessage(save.error) : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Official details</CardTitle>
        <CardDescription>Every change is recorded in the activity log.</CardDescription>
      </CardHeader>
      <CardContent>
        {/* Remount when the record changes so the boxes show the saved values. */}
        <form
          key={JSON.stringify([user.fullName, user.email, user.phone, user.student, user.teacher])}
          noValidate
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={submit}
        >
          {save.isSuccess ? (
            <Alert variant="success" className="sm:col-span-2">
              Saved.
            </Alert>
          ) : null}
          {generalError ? (
            <Alert variant="error" className="sm:col-span-2">
              {generalError}
            </Alert>
          ) : null}

          <FormField
            label="Full name"
            name="fullName"
            defaultValue={user.fullName}
            autoComplete="off"
            error={errors.fullName}
          />
          <FormField
            label="E-mail address"
            name="email"
            type="email"
            defaultValue={user.email ?? ''}
            autoComplete="off"
            hint={user.email ? undefined : 'Add an e-mail so this person can activate an account.'}
            error={errors.email}
          />
          <FormField
            label="Phone"
            name="phone"
            type="tel"
            defaultValue={user.phone ?? ''}
            autoComplete="off"
            error={errors.phone}
          />

          {user.student ? (
            <>
              <FormField
                label="Registration number"
                name="registrationNo"
                inputMode="numeric"
                defaultValue={user.student.registrationNo}
                autoComplete="off"
                error={errors.registrationNo}
              />
              <SelectField
                label="Batch"
                name="batchId"
                defaultValue={user.student.batchId}
                hint="Moving a student ends any Class Representative duty."
                error={errors.batchId}
              >
                {lookups.data?.batches.map((batch) => (
                  <option key={batch.id} value={batch.id}>
                    {batch.name}
                  </option>
                )) ?? <option value={user.student.batchId}>{user.student.batchName}</option>}
              </SelectField>
              <FormField
                label="Class roll"
                name="classRoll"
                inputMode="numeric"
                defaultValue={user.student.classRoll ?? ''}
                autoComplete="off"
                error={errors.classRoll}
              />
              <FormField
                label="Section"
                name="section"
                maxLength={1}
                defaultValue={user.student.section ?? ''}
                autoComplete="off"
                hint="Leave empty when the batch is not split."
                error={errors.section}
              />
              <SelectField
                label="Student status"
                name="studentStatus"
                defaultValue={user.student.status}
                error={errors.studentStatus}
              >
                <option value="ACTIVE">Current student</option>
                <option value="GRADUATED">Graduated</option>
                <option value="WITHDRAWN">Withdrawn</option>
              </SelectField>
            </>
          ) : null}

          {user.teacher ? (
            <>
              <FormField
                label="Designation"
                name="designation"
                defaultValue={user.teacher.designation}
                autoComplete="off"
                error={errors.designation}
              />
              <FormField
                label="Initials"
                name="initials"
                defaultValue={user.teacher.initials ?? ''}
                autoComplete="off"
                error={errors.initials}
              />
              <SelectField
                label="Department"
                name="departmentId"
                defaultValue={user.teacher.departmentId}
                error={errors.departmentId}
              >
                {lookups.data?.departments.map((dept) => (
                  <option key={dept.id} value={dept.id}>
                    {dept.code} · {dept.name}
                  </option>
                )) ?? (
                  <option value={user.teacher.departmentId}>{user.teacher.departmentCode}</option>
                )}
              </SelectField>
            </>
          ) : null}

          <div className="sm:col-span-2">
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
              Save changes
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

// ───────────────────────────── Account ─────────────────────────────

function ActivationLink({ user }: { user: AdminUserDetail }) {
  const queryClient = useQueryClient();
  const [copied, setCopied] = useState(false);
  const issue = useMutation({
    mutationFn: () =>
      apiRequest<ActivationLinkResponse>(`/admin/users/${user.id}/activation-link`, {
        method: 'POST',
        schema: activationLinkResponseSchema,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [...USERS_KEY, 'detail', user.id] }),
  });

  if (!user.email) {
    return (
      <Alert>
        This person has no e-mail address, so they cannot have an account yet. Add one under
        "Official details" first.
      </Alert>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-muted-foreground text-sm">
        The person can request a link themselves from the sign-in page, or you can create one here
        and send it to them directly.
        {user.activationLinkExpiresAt && !issue.data
          ? ` A link is already outstanding until ${formatTime(user.activationLinkExpiresAt)}; creating a new one cancels it.`
          : ''}
      </p>
      {issue.isError ? <Alert variant="error">{errorMessage(issue.error)}</Alert> : null}
      {issue.data ? (
        <div className="flex flex-col gap-2">
          <label htmlFor="activation-link" className="text-sm font-medium">
            Activation link for {issue.data.fullName}
          </label>
          <div className="flex gap-2">
            <Input
              id="activation-link"
              readOnly
              value={issue.data.link}
              onFocus={(event) => event.currentTarget.select()}
              className="font-mono text-xs sm:text-xs"
            />
            <Button
              variant="outline"
              onClick={async () => {
                await navigator.clipboard.writeText(issue.data.link);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
            >
              {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
          <p className="text-muted-foreground text-xs" aria-live="polite">
            Works once, until {formatTime(issue.data.expiresAt)}. Anyone with this link can set the
            password, so send it only to {issue.data.fullName}.
          </p>
        </div>
      ) : (
        <Button
          variant="outline"
          className="self-start"
          onClick={() => issue.mutate()}
          disabled={issue.isPending}
        >
          {issue.isPending ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
          Create activation link
        </Button>
      )}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col-reverse">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="text-sm font-medium">{children}</dd>
    </div>
  );
}

function AccountCard({ user }: { user: AdminUserDetail }) {
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState('');
  const suspend = useUserAction<{ reason?: string }>(user.id, '/suspend', 'POST');
  const reactivate = useUserAction<undefined>(user.id, '/reactivate', 'POST');

  return (
    <Card>
      <CardHeader>
        <CardTitle>Account</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Fact label="Status">
            <StatusBadge status={user.status} />
          </Fact>
          <Fact label="Last sign-in">{formatTime(user.lastLoginAt)}</Fact>
          <Fact label="Activated">{formatTime(user.activatedAt)}</Fact>
          <Fact label="Added">{formatTime(user.createdAt)}</Fact>
        </dl>

        {user.isLocked ? (
          <Alert>
            Sign-in is temporarily locked after several wrong passwords. It unlocks by itself within
            15 minutes, or at once when the person resets their password.
          </Alert>
        ) : null}

        {user.status === 'PENDING' ? <ActivationLink user={user} /> : null}

        {user.status === 'ACTIVE' ? (
          <div className="flex flex-col gap-2">
            <p className="text-muted-foreground text-sm">
              Deactivating signs the person out everywhere and blocks sign-in. Their records are
              kept, and the account can be reactivated later.
            </p>
            <Button
              variant="outline"
              className="self-start"
              onClick={() => {
                suspend.reset();
                setConfirming(true);
              }}
              disabled={user.isSelf}
            >
              Deactivate account
            </Button>
            {user.isSelf ? (
              <p className="text-muted-foreground text-xs">
                You cannot deactivate your own account.
              </p>
            ) : null}
          </div>
        ) : null}

        {user.status === 'SUSPENDED' ? (
          <div className="flex flex-col gap-2">
            {reactivate.isError ? (
              <Alert variant="error">{errorMessage(reactivate.error)}</Alert>
            ) : null}
            <p className="text-muted-foreground text-sm">
              This account is deactivated. Reactivating lets the person sign in again with their
              existing password.
            </p>
            <Button
              variant="outline"
              className="self-start"
              onClick={() => reactivate.mutate(undefined)}
              disabled={reactivate.isPending}
            >
              {reactivate.isPending ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
              Reactivate account
            </Button>
          </div>
        ) : null}
      </CardContent>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Deactivate ${user.fullName}?`}
        description="They will be signed out immediately and will not be able to sign in until the account is reactivated."
        confirmLabel="Deactivate"
        destructive
        pending={suspend.isPending}
        error={suspend.isError ? errorMessage(suspend.error) : null}
        onConfirm={() =>
          suspend.mutate(
            { reason: reason.trim() || undefined },
            {
              onSuccess: () => {
                setConfirming(false);
                setReason('');
              },
            },
          )
        }
      >
        <FormField
          label="Reason (optional, kept in the activity log)"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          maxLength={300}
        />
      </ConfirmDialog>
    </Card>
  );
}

// ───────────────────────────── Roles ─────────────────────────────

function RolesCard({ user }: { user: AdminUserDetail }) {
  const isAdmin = user.roles.includes('ADMIN');
  const [confirmAdmin, setConfirmAdmin] = useState(false);
  const adminRole = useUserAction<{ isAdmin: boolean }>(user.id, '/admin-role', 'PUT');
  const cr = useUserAction<{ isClassRepresentative: boolean }>(
    user.id,
    '/class-representative',
    'PUT',
  );
  const staffOnly = !user.student && !user.teacher;
  const isCr = user.student?.isClassRepresentative ?? false;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Roles</CardTitle>
        <CardDescription>Changes take effect immediately.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {user.student ? (
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">Class Representative</h3>
            <p className="text-muted-foreground text-sm">
              {isCr
                ? `${user.fullName} is a Class Representative of ${user.student.batchName}.`
                : `A Class Representative can change class schedules, reserve free rooms, create polls and upload materials for ${user.student.batchName}. They can never change marks or attendance.`}
            </p>
            {cr.isError ? <Alert variant="error">{errorMessage(cr.error)}</Alert> : null}
            <Button
              variant="outline"
              className="self-start"
              onClick={() => cr.mutate({ isClassRepresentative: !isCr })}
              disabled={cr.isPending}
            >
              {cr.isPending ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
              {isCr ? 'Remove as Class Representative' : 'Make Class Representative'}
            </Button>
          </div>
        ) : null}

        {user.teacher || staffOnly ? (
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">Administrator</h3>
            <p className="text-muted-foreground text-sm">
              {isAdmin
                ? `${user.fullName} is a department administrator.`
                : 'Administrators manage users, semesters, courses, rooms and the routine, and can see the activity log.'}
            </p>
            {staffOnly ? (
              <p className="text-muted-foreground text-xs">
                This account exists only as an administrator. To end its access, deactivate it.
              </p>
            ) : (
              <>
                <Button
                  variant="outline"
                  className="self-start"
                  onClick={() => {
                    adminRole.reset();
                    setConfirmAdmin(true);
                  }}
                  disabled={user.isSelf && isAdmin}
                >
                  {isAdmin ? 'Remove administrator role' : 'Make administrator'}
                </Button>
                {user.isSelf && isAdmin ? (
                  <p className="text-muted-foreground text-xs">
                    You cannot remove your own administrator role.
                  </p>
                ) : null}
              </>
            )}
          </div>
        ) : null}
      </CardContent>

      <ConfirmDialog
        open={confirmAdmin}
        onOpenChange={setConfirmAdmin}
        title={
          isAdmin
            ? `Remove the administrator role from ${user.fullName}?`
            : `Make ${user.fullName} an administrator?`
        }
        description={
          isAdmin
            ? 'They will lose access to user management and all other administration pages at once.'
            : 'They will be able to manage every user, semester, course, room and the routine.'
        }
        confirmLabel={isAdmin ? 'Remove role' : 'Make administrator'}
        destructive={isAdmin}
        pending={adminRole.isPending}
        error={adminRole.isError ? errorMessage(adminRole.error) : null}
        onConfirm={() =>
          adminRole.mutate({ isAdmin: !isAdmin }, { onSuccess: () => setConfirmAdmin(false) })
        }
      />
    </Card>
  );
}

// ───────────────────────────── Page ─────────────────────────────

export function UserDetailPage() {
  const { userId = '' } = useParams();
  const user = useQuery({
    queryKey: [...USERS_KEY, 'detail', userId],
    queryFn: ({ signal }) =>
      apiRequest<AdminUserDetail>(`/admin/users/${userId}`, {
        schema: adminUserDetailSchema,
        signal,
      }),
    retry: false,
  });

  return (
    <Page
      title={user.data?.fullName ?? 'User'}
      description={user.data ? <RoleBadges user={user.data} /> : undefined}
      actions={
        <Link
          to="/admin/users"
          className="text-muted-foreground hover:text-foreground flex items-center gap-1.5 text-sm"
        >
          <ArrowLeft className="size-4" aria-hidden /> Users
        </Link>
      }
    >
      {user.isPending ? (
        <div className="text-muted-foreground flex items-center gap-2 text-sm" role="status">
          <LoaderCircle className="size-4 animate-spin" aria-hidden /> Loading…
        </div>
      ) : user.isError ? (
        <Alert variant="error">{errorMessage(user.error)}</Alert>
      ) : (
        <>
          <AccountCard user={user.data} />
          <DetailsCard user={user.data} />
          <RolesCard user={user.data} />
        </>
      )}
    </Page>
  );
}
