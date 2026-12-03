import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle, Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  batchDetailSchema,
  createSemesterRequestSchema,
  semesterDetailSchema,
  updateBatchRequestSchema,
  type BatchDetail,
  type SemesterDetail,
} from '@damp/shared';
import { FormDialog } from '@/components/form-dialog';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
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
  formatDay,
  semesterName,
  tableHeadClass,
  tdClass,
  thClass,
} from './shared';

function BatchForm({ batch }: { batch: BatchDetail }) {
  const queryClient = useQueryClient();
  const [errors, setErrors] = useState<FieldErrors>({});
  const save = useMutation({
    mutationFn: (body: unknown) =>
      apiRequest<BatchDetail>(`/admin/batches/${batch.id}`, {
        method: 'PATCH',
        body,
        schema: batchDetailSchema,
      }),
    onSuccess: async (updated) => {
      queryClient.setQueryData([...ACADEMICS_KEY, 'batch', batch.id], updated);
      await queryClient.invalidateQueries({ queryKey: [...ACADEMICS_KEY, 'batches'] });
    },
    onError: (error) => setErrors(serverFieldErrors(error)),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = updateBatchRequestSchema.safeParse(formValues(event.currentTarget));
    if (!parsed.success) return setErrors(issuesToErrors(parsed.error));
    setErrors({});
    save.mutate(parsed.data);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Batch details</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          key={`${batch.name}|${batch.admissionSession}|${batch.status}`}
          noValidate
          className="grid gap-4 sm:grid-cols-3"
          onSubmit={submit}
        >
          {save.isSuccess ? (
            <Alert variant="success" className="sm:col-span-3">
              Saved.
            </Alert>
          ) : null}
          {save.isError && Object.keys(errors).length === 0 ? (
            <Alert variant="error" className="sm:col-span-3">
              {errorMessage(save.error)}
            </Alert>
          ) : null}
          <FormField label="Name" name="name" defaultValue={batch.name} error={errors.name} />
          <FormField
            label="Admission session"
            name="admissionSession"
            defaultValue={batch.admissionSession}
            error={errors.admissionSession}
          />
          <SelectField
            label="Status"
            name="status"
            defaultValue={batch.status}
            error={errors.status}
          >
            <option value="ACTIVE">Studying</option>
            <option value="GRADUATED">Graduated</option>
          </SelectField>
          <div className="sm:col-span-3">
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

function AddSemesterDialog({
  batch,
  open,
  onOpenChange,
}: {
  batch: BatchDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [errors, setErrors] = useState<FieldErrors>({});
  const create = useMutation({
    mutationFn: (body: unknown) =>
      apiRequest<SemesterDetail>(`/admin/batches/${batch.id}/semesters`, {
        method: 'POST',
        body,
        schema: semesterDetailSchema,
      }),
    onSuccess: async (semester) => {
      await queryClient.invalidateQueries({ queryKey: ACADEMICS_KEY });
      navigate(`/admin/academics/semesters/${semester.id}`);
    },
    onError: (error) => setErrors(serverFieldErrors(error)),
  });

  // Suggest the semester after the latest one.
  const last = batch.semesters.at(-1);
  const next = last
    ? last.term === 1
      ? { yearLevel: last.yearLevel, term: 2 }
      : { yearLevel: Math.min(last.yearLevel + 1, 4), term: 1 }
    : { yearLevel: 1, term: 1 };

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = createSemesterRequestSchema.safeParse(formValues(event.currentTarget));
    if (!parsed.success) return setErrors(issuesToErrors(parsed.error));
    setErrors({});
    create.mutate(parsed.data);
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Add a semester for ${batch.name}`}
      description="Dates can be left empty until the department announces them. A semester needs dates to be running."
    >
      <form noValidate className="grid gap-4 sm:grid-cols-2" onSubmit={submit}>
        {create.isError && Object.keys(errors).length === 0 ? (
          <Alert variant="error" className="sm:col-span-2">
            {errorMessage(create.error)}
          </Alert>
        ) : null}
        <SelectField
          label="Year"
          name="yearLevel"
          defaultValue={next.yearLevel}
          error={errors.yearLevel}
        >
          {[1, 2, 3, 4].map((y) => (
            <option key={y} value={y}>
              Year {y}
            </option>
          ))}
        </SelectField>
        <SelectField label="Term" name="term" defaultValue={next.term} error={errors.term}>
          <option value={1}>Term 1</option>
          <option value={2}>Term 2</option>
        </SelectField>
        <FormField
          label="Session"
          name="academicSession"
          defaultValue={batch.admissionSession}
          hint="Written in brackets, as in 3/2 (2022-23)."
          error={errors.academicSession}
          className="sm:col-span-2"
        />
        <FormField label="Start date" name="startDate" type="date" error={errors.startDate} />
        <FormField label="End date" name="endDate" type="date" error={errors.endDate} />
        <SelectField
          label="Status"
          name="status"
          defaultValue="UPCOMING"
          error={errors.status}
          className="sm:col-span-2"
        >
          <option value="UPCOMING">Upcoming</option>
          <option value="ACTIVE">Running now</option>
        </SelectField>
        <Button type="submit" className="sm:col-span-2" disabled={create.isPending}>
          {create.isPending ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
          Add semester
        </Button>
      </form>
    </FormDialog>
  );
}

export function BatchDetailPage() {
  const { batchId = '' } = useParams();
  const [adding, setAdding] = useState(false);
  const batch = useQuery({
    queryKey: [...ACADEMICS_KEY, 'batch', batchId],
    queryFn: ({ signal }) =>
      apiRequest<BatchDetail>(`/admin/batches/${batchId}`, { schema: batchDetailSchema, signal }),
    retry: false,
  });

  const data = batch.data;
  const sectioned = data?.sections.filter((s) => s.section !== null) ?? [];

  return (
    <Page
      title={data?.name ?? 'Batch'}
      description={
        data
          ? `${data.department.code} · admitted ${data.admissionSession} · ${data.studentCount} students${
              sectioned.length > 0
                ? ` (${sectioned.map((s) => `section ${s.section}: ${s.count}`).join(', ')})`
                : ''
            }`
          : undefined
      }
      actions={<BackLink to="/admin/academics">Batches</BackLink>}
    >
      {batch.isPending ? <Loading /> : null}
      {batch.isError ? <Alert variant="error">{errorMessage(batch.error)}</Alert> : null}
      {data ? (
        <>
          <Card>
            <CardHeader className="flex-row items-start justify-between gap-4">
              <div className="flex flex-col gap-1.5">
                <CardTitle>Semesters</CardTitle>
                <CardDescription>
                  Open a semester to manage its courses and enrolment.
                </CardDescription>
              </div>
              <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
                <Plus aria-hidden /> Add semester
              </Button>
            </CardHeader>
            <CardContent>
              {data.semesters.length === 0 ? (
                <p className="text-muted-foreground py-4 text-center text-sm">No semesters yet.</p>
              ) : (
                <div className="overflow-x-auto rounded-lg border">
                  <table className="w-full text-left text-sm">
                    <thead className={tableHeadClass}>
                      <tr>
                        <th scope="col" className={thClass}>
                          Semester
                        </th>
                        <th scope="col" className={thClass}>
                          Status
                        </th>
                        <th scope="col" className={thClass}>
                          Dates
                        </th>
                        <th scope="col" className={thClass}>
                          Courses
                        </th>
                        <th scope="col" className={thClass}>
                          Enrolments
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {data.semesters.map((s) => (
                        <tr key={s.id} className="hover:bg-accent/50">
                          <td className={tdClass}>
                            <Link
                              to={`/admin/academics/semesters/${s.id}`}
                              className="font-medium underline-offset-4 hover:underline"
                            >
                              {semesterName(s.code)} ({s.academicSession})
                            </Link>
                          </td>
                          <td className={tdClass}>
                            <SemesterStatusBadge status={s.status} />
                          </td>
                          <td className={`${tdClass} text-muted-foreground`}>
                            {s.startDate
                              ? `${formatDay(s.startDate)} – ${formatDay(s.endDate)}`
                              : 'Not set'}
                          </td>
                          <td className={`${tdClass} tabular-nums`}>{s.offeringCount}</td>
                          <td className={`${tdClass} tabular-nums`}>{s.enrollmentCount}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
          <BatchForm batch={data} />
          <p className="text-muted-foreground text-sm">
            <Link
              to={`/admin/users?batchId=${data.id}`}
              className="text-primary font-medium underline-offset-4 hover:underline"
            >
              See the students of {data.name}
            </Link>
          </p>
          <AddSemesterDialog batch={data} open={adding} onOpenChange={setAdding} />
        </>
      ) : null}
    </Page>
  );
}
