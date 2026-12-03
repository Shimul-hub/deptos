import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle, Plus, UsersRound } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  courseListSchema,
  createOfferingRequestSchema,
  offeringDetailSchema,
  semesterDetailSchema,
  updateSemesterRequestSchema,
  type OfferingDetail,
  type SemesterDetail,
} from '@damp/shared';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { FormDialog } from '@/components/form-dialog';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { SelectField } from '@/components/ui/select';
import { Page } from '@/layout/page';
import { apiRequest, errorMessage } from '@/lib/api';
import { formValues, issuesToErrors, serverFieldErrors, type FieldErrors } from '@/lib/form-errors';
import {
  ACADEMICS_KEY,
  BackLink,
  Loading,
  SemesterStatusBadge,
  semesterName,
  tableHeadClass,
  tdClass,
  thClass,
  useAcademicLookups,
} from './shared';

const semesterKey = (id: string) => [...ACADEMICS_KEY, 'semester', id];

function SemesterForm({ semester }: { semester: SemesterDetail }) {
  const queryClient = useQueryClient();
  const [errors, setErrors] = useState<FieldErrors>({});
  const locked = semester.status === 'ARCHIVED';
  const save = useMutation({
    mutationFn: (body: unknown) =>
      apiRequest<SemesterDetail>(`/admin/semesters/${semester.id}`, {
        method: 'PATCH',
        body,
        schema: semesterDetailSchema,
      }),
    onSuccess: async (updated) => {
      queryClient.setQueryData(semesterKey(semester.id), updated);
      await queryClient.invalidateQueries({ queryKey: [...ACADEMICS_KEY, 'batch'] });
      await queryClient.invalidateQueries({ queryKey: [...ACADEMICS_KEY, 'batches'] });
    },
    onError: (error) => setErrors(serverFieldErrors(error)),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = formValues(event.currentTarget);
    // Empty date boxes mean "clear the date".
    const parsed = updateSemesterRequestSchema.safeParse({
      ...values,
      startDate: values.startDate ?? '',
      endDate: values.endDate ?? '',
    });
    if (!parsed.success) return setErrors(issuesToErrors(parsed.error));
    setErrors({});
    save.mutate(parsed.data);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Semester details</CardTitle>
        <CardDescription>
          Only one semester of a batch can be running. Mark the previous one completed first.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          key={`${semester.status}|${semester.startDate}|${semester.endDate}|${semester.academicSession}`}
          noValidate
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
          onSubmit={submit}
        >
          {save.isSuccess ? (
            <Alert variant="success" className="sm:col-span-2 lg:col-span-4">
              Saved.
            </Alert>
          ) : null}
          {save.isError && Object.keys(errors).length === 0 ? (
            <Alert variant="error" className="sm:col-span-2 lg:col-span-4">
              {errorMessage(save.error)}
            </Alert>
          ) : null}
          <FormField
            label="Session"
            name="academicSession"
            defaultValue={semester.academicSession}
            error={errors.academicSession}
            disabled={locked}
          />
          <FormField
            label="Start date"
            name="startDate"
            type="date"
            defaultValue={semester.startDate ?? ''}
            error={errors.startDate}
            disabled={locked}
          />
          <FormField
            label="End date"
            name="endDate"
            type="date"
            defaultValue={semester.endDate ?? ''}
            error={errors.endDate}
            disabled={locked}
          />
          <SelectField
            label="Status"
            name="status"
            defaultValue={semester.status}
            error={errors.status}
            disabled={locked}
          >
            <option value="UPCOMING">Upcoming</option>
            <option value="ACTIVE">Running</option>
            <option value="COMPLETED">Completed</option>
            {locked ? <option value="ARCHIVED">Archived</option> : null}
          </SelectField>
          {locked ? null : (
            <div className="sm:col-span-2 lg:col-span-4">
              <Button type="submit" disabled={save.isPending}>
                {save.isPending ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
                Save changes
              </Button>
            </div>
          )}
        </form>
      </CardContent>
    </Card>
  );
}

function AddCourseDialog({
  semester,
  open,
  onOpenChange,
}: {
  semester: SemesterDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const lookups = useAcademicLookups();
  const [errors, setErrors] = useState<FieldErrors>({});
  const courses = useQuery({
    queryKey: [...ACADEMICS_KEY, 'courses', 'all'],
    queryFn: ({ signal }) =>
      apiRequest('/admin/courses?pageSize=500', { schema: courseListSchema, signal }),
    enabled: open,
  });

  const create = useMutation({
    mutationFn: (body: unknown) =>
      apiRequest<OfferingDetail>(`/admin/semesters/${semester.id}/offerings`, {
        method: 'POST',
        body,
        schema: offeringDetailSchema,
      }),
    onSuccess: async (offering) => {
      await queryClient.invalidateQueries({ queryKey: semesterKey(semester.id) });
      navigate(`/admin/academics/offerings/${offering.id}`);
    },
    onError: (error) => setErrors(serverFieldErrors(error)),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = formValues(event.currentTarget);
    const teacherIds = [values.primaryTeacher, values.secondTeacher].filter(
      (id, index, all): id is string => Boolean(id) && all.indexOf(id) === index,
    );
    const parsed = createOfferingRequestSchema.safeParse({ ...values, teacherIds });
    if (!parsed.success) return setErrors(issuesToErrors(parsed.error));
    setErrors({});
    create.mutate(parsed.data);
  }

  // Courses meant for this year and term first.
  const sorted = [...(courses.data?.items ?? [])].sort((a, b) => {
    const fits = (c: typeof a) =>
      c.yearLevel === semester.yearLevel && c.term === semester.term ? 0 : 1;
    return fits(a) - fits(b) || a.code.localeCompare(b.code);
  });
  const teacherOptions = lookups.data?.teachers.map((t) => (
    <option key={t.id} value={t.id}>
      {t.initials ? `${t.initials} · ` : ''}
      {t.fullName}
    </option>
  ));

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Add a course to ${semester.batch.name} · ${semesterName(semester.code)}`}
      description={
        <>
          The course must be in the{' '}
          <Link to="/admin/courses" className="text-primary underline">
            catalogue
          </Link>{' '}
          first.
        </>
      }
    >
      <form noValidate className="flex flex-col gap-4" onSubmit={submit}>
        {create.isError && Object.keys(errors).length === 0 ? (
          <Alert variant="error">{errorMessage(create.error)}</Alert>
        ) : null}
        <SelectField label="Course" name="courseId" defaultValue="" error={errors.courseId}>
          <option value="" disabled>
            {courses.isPending ? 'Loading courses…' : 'Choose a course'}
          </option>
          {sorted.map((c) => (
            <option key={c.id} value={c.id}>
              {c.code} · {c.title} ({c.credits} cr)
            </option>
          ))}
        </SelectField>
        <FormField
          label="Section (optional)"
          name="section"
          placeholder="A"
          maxLength={1}
          hint="Only when the batch is split, as in 1/1 (2025-26) A."
          error={errors.section}
        />
        <SelectField
          label="Teacher"
          name="primaryTeacher"
          defaultValue=""
          error={errors.teacherIds}
        >
          <option value="">Not assigned yet</option>
          {teacherOptions}
        </SelectField>
        <SelectField label="Second teacher (optional)" name="secondTeacher" defaultValue="">
          <option value="">None</option>
          {teacherOptions}
        </SelectField>
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
          Add course
        </Button>
      </form>
    </FormDialog>
  );
}

export function SemesterDetailPage() {
  const { semesterId = '' } = useParams();
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [confirmEnrol, setConfirmEnrol] = useState(false);

  const semester = useQuery({
    queryKey: semesterKey(semesterId),
    queryFn: ({ signal }) =>
      apiRequest<SemesterDetail>(`/admin/semesters/${semesterId}`, {
        schema: semesterDetailSchema,
        signal,
      }),
    retry: false,
  });

  const enrol = useMutation({
    mutationFn: () =>
      apiRequest<{ added: number; semester: unknown }>(
        `/admin/semesters/${semesterId}/enrol-batch`,
        {
          method: 'POST',
        },
      ),
    onSuccess: async () => {
      setConfirmEnrol(false);
      await queryClient.invalidateQueries({ queryKey: ACADEMICS_KEY });
    },
  });

  const data = semester.data;
  const locked = data?.status === 'ARCHIVED';

  return (
    <Page
      title={
        data
          ? `${data.batch.name} · ${semesterName(data.code)} (${data.academicSession})`
          : 'Semester'
      }
      description={data ? <SemesterStatusBadge status={data.status} /> : undefined}
      width="wide"
      actions={
        data ? (
          <BackLink to={`/admin/academics/batches/${data.batch.id}`}>{data.batch.name}</BackLink>
        ) : null
      }
    >
      {semester.isPending ? <Loading /> : null}
      {semester.isError ? <Alert variant="error">{errorMessage(semester.error)}</Alert> : null}
      {data ? (
        <>
          <Card>
            <CardHeader className="flex-row flex-wrap items-start justify-between gap-4">
              <div className="flex flex-col gap-1.5">
                <CardTitle>Courses</CardTitle>
                <CardDescription>
                  {data.offeringCount} course(s) · {data.enrollmentCount} enrolment(s) ·{' '}
                  {data.batch.studentCount} student(s) in the batch
                </CardDescription>
              </div>
              {locked ? null : (
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      enrol.reset();
                      setConfirmEnrol(true);
                    }}
                    disabled={data.offeringCount === 0 || data.batch.studentCount === 0}
                  >
                    <UsersRound aria-hidden /> Enrol all students
                  </Button>
                  <Button size="sm" onClick={() => setAdding(true)}>
                    <Plus aria-hidden /> Add course
                  </Button>
                </div>
              )}
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {enrol.isSuccess ? (
                <Alert variant="success">
                  {enrol.data.added === 0
                    ? 'Everyone was already enrolled.'
                    : `${enrol.data.added} enrolment(s) added.`}
                </Alert>
              ) : null}
              {data.offerings.length === 0 ? (
                <p className="text-muted-foreground py-4 text-center text-sm">
                  No courses yet. Add them one by one, or{' '}
                  <Link to="/admin/courses/import" className="text-primary underline">
                    import the course distribution
                  </Link>
                  .
                </p>
              ) : (
                <div className="overflow-x-auto rounded-lg border">
                  <table className="w-full text-left text-sm">
                    <thead className={tableHeadClass}>
                      <tr>
                        <th scope="col" className={thClass}>
                          Course
                        </th>
                        <th scope="col" className={thClass}>
                          Credits
                        </th>
                        <th scope="col" className={thClass}>
                          Teachers
                        </th>
                        <th scope="col" className={thClass}>
                          Enrolled
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {data.offerings.map((o) => (
                        <tr key={o.id} className="hover:bg-accent/50">
                          <td className={tdClass}>
                            <Link
                              to={`/admin/academics/offerings/${o.id}`}
                              className="font-medium underline-offset-4 hover:underline"
                            >
                              {o.course.code}
                            </Link>
                            {o.section ? (
                              <Badge variant="outline" className="ml-2">
                                Section {o.section}
                              </Badge>
                            ) : null}
                            <p className="text-muted-foreground text-xs">{o.course.title}</p>
                          </td>
                          <td className={`${tdClass} tabular-nums`}>{o.credits}</td>
                          <td className={tdClass}>
                            {o.teachers.length === 0 ? (
                              <span className="text-muted-foreground">Not assigned</span>
                            ) : (
                              o.teachers.map((t) => t.initials ?? t.fullName).join(', ')
                            )}
                          </td>
                          <td className={`${tdClass} tabular-nums`}>
                            {o.enrolledCount}
                            {o.withdrawnCount > 0 ? (
                              <span className="text-muted-foreground text-xs">
                                {' '}
                                (+{o.withdrawnCount} withdrawn)
                              </span>
                            ) : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <SemesterForm semester={data} />
          <AddCourseDialog semester={data} open={adding} onOpenChange={setAdding} />
          <ConfirmDialog
            open={confirmEnrol}
            onOpenChange={setConfirmEnrol}
            title={`Enrol the students of ${data.batch.name}?`}
            description="Every current student of the batch is enrolled in every course of this semester (split courses take only their own section). Students already enrolled or withdrawn are left as they are. For electives, enrol students course by course instead."
            confirmLabel="Enrol students"
            pending={enrol.isPending}
            error={enrol.isError ? errorMessage(enrol.error) : null}
            onConfirm={() => enrol.mutate()}
          />
        </>
      ) : null}
    </Page>
  );
}
