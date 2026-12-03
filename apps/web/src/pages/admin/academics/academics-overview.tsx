import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileUp, LoaderCircle, Pencil, Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  batchDetailSchema,
  batchListSchema,
  createBatchRequestSchema,
  createDepartmentRequestSchema,
  departmentListSchema,
  updateDepartmentRequestSchema,
  type BatchDetail,
  type Department,
} from '@damp/shared';
import { FormDialog } from '@/components/form-dialog';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectField } from '@/components/ui/select';
import { Page } from '@/layout/page';
import { apiRequest, errorMessage } from '@/lib/api';
import { formValues, issuesToErrors, serverFieldErrors, type FieldErrors } from '@/lib/form-errors';
import {
  ACADEMICS_KEY,
  Loading,
  SemesterStatusBadge,
  semesterName,
  tableHeadClass,
  tdClass,
  thClass,
  useAcademicLookups,
} from './shared';

function AddBatchDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const lookups = useAcademicLookups();
  const [errors, setErrors] = useState<FieldErrors>({});
  const home = lookups.data?.departments.find((d) => d.code === lookups.data?.homeDepartmentCode);

  const create = useMutation({
    mutationFn: (body: unknown) =>
      apiRequest<BatchDetail>('/admin/batches', {
        method: 'POST',
        body,
        schema: batchDetailSchema,
      }),
    onSuccess: async (batch) => {
      await queryClient.invalidateQueries({ queryKey: ACADEMICS_KEY });
      navigate(`/admin/academics/batches/${batch.id}`);
    },
    onError: (error) => setErrors(serverFieldErrors(error)),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = createBatchRequestSchema.safeParse(formValues(event.currentTarget));
    if (!parsed.success) return setErrors(issuesToErrors(parsed.error));
    setErrors({});
    create.mutate(parsed.data);
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add batch"
      description="A batch is the group of students admitted in one session."
    >
      <form noValidate className="flex flex-col gap-4" onSubmit={submit}>
        {create.isError && Object.keys(errors).length === 0 ? (
          <Alert variant="error">{errorMessage(create.error)}</Alert>
        ) : null}
        <SelectField
          label="Department"
          name="departmentId"
          key={home?.id ?? 'loading'}
          defaultValue={home?.id ?? ''}
          error={errors.departmentId}
          hint="Other departments' batches are only needed for courses CSE teachers give them."
        >
          {lookups.data?.departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.code} · {d.name}
            </option>
          ))}
        </SelectField>
        <FormField label="Name" name="name" placeholder="CSE 2026" error={errors.name} />
        <FormField
          label="Admission session"
          name="admissionSession"
          placeholder="2026-27"
          error={errors.admissionSession}
        />
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
          Add batch
        </Button>
      </form>
    </FormDialog>
  );
}

function DepartmentsCard() {
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<Department | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});

  const departments = useQuery({
    queryKey: [...ACADEMICS_KEY, 'departments'],
    queryFn: ({ signal }) =>
      apiRequest('/admin/departments', { schema: departmentListSchema, signal }),
  });

  const save = useMutation({
    mutationFn: ({ id, body }: { id?: string; body: unknown }) =>
      apiRequest(id ? `/admin/departments/${id}` : '/admin/departments', {
        method: id ? 'PATCH' : 'POST',
        body,
        schema: departmentListSchema,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ACADEMICS_KEY });
      setAdding(false);
      setRenaming(null);
    },
    onError: (error) => setErrors(serverFieldErrors(error)),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = formValues(event.currentTarget);
    const parsed = renaming
      ? updateDepartmentRequestSchema.safeParse(values)
      : createDepartmentRequestSchema.safeParse(values);
    if (!parsed.success) return setErrors(issuesToErrors(parsed.error));
    setErrors({});
    save.mutate({ id: renaming?.id, body: parsed.data });
  }

  const open = adding || renaming !== null;

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <CardTitle>Departments</CardTitle>
          <CardDescription>
            Departments that own courses or whose students take CSE courses.
          </CardDescription>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            save.reset();
            setErrors({});
            setAdding(true);
          }}
        >
          <Plus aria-hidden /> Add
        </Button>
      </CardHeader>
      <CardContent>
        {departments.isPending ? <Loading /> : null}
        {departments.isError ? (
          <Alert variant="error">{errorMessage(departments.error)}</Alert>
        ) : null}
        <ul className="divide-y rounded-lg border">
          {departments.data?.items.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <div className="min-w-0">
                <p className="text-sm font-medium">
                  {d.code} <span className="text-muted-foreground font-normal">· {d.name}</span>
                </p>
                <p className="text-muted-foreground text-xs">
                  {d.batchCount} batches · {d.courseCount} courses · {d.teacherCount} teachers
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Rename ${d.code}`}
                onClick={() => {
                  save.reset();
                  setErrors({});
                  setRenaming(d);
                }}
              >
                <Pencil aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      </CardContent>

      <FormDialog
        open={open}
        onOpenChange={(value) => {
          if (!value) {
            setAdding(false);
            setRenaming(null);
          }
        }}
        title={renaming ? `Rename ${renaming.code}` : 'Add department'}
      >
        <form
          key={renaming?.id ?? 'new'}
          noValidate
          className="flex flex-col gap-4"
          onSubmit={submit}
        >
          {save.isError && Object.keys(errors).length === 0 ? (
            <Alert variant="error">{errorMessage(save.error)}</Alert>
          ) : null}
          {renaming ? null : (
            <FormField label="Code" name="code" placeholder="EEE" error={errors.code} />
          )}
          <FormField
            label="Name"
            name="name"
            defaultValue={renaming?.name}
            placeholder="Electrical and Electronic Engineering"
            error={errors.name}
          />
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
            Save
          </Button>
        </form>
      </FormDialog>
    </Card>
  );
}

/** Batches and their semesters, plus the departments list. */
export function AcademicsOverviewPage() {
  const lookups = useAcademicLookups();
  const [adding, setAdding] = useState(false);
  const [departmentId, setDepartmentId] = useState<string | null>(null);
  const home = lookups.data?.departments.find((d) => d.code === lookups.data?.homeDepartmentCode);
  const selected = departmentId ?? home?.id ?? '';

  const batches = useQuery({
    queryKey: [...ACADEMICS_KEY, 'batches', selected],
    queryFn: ({ signal }) =>
      apiRequest(`/admin/batches${selected ? `?departmentId=${selected}` : ''}`, {
        schema: batchListSchema,
        signal,
      }),
    enabled: lookups.isSuccess,
  });

  return (
    <Page
      title="Batches & semesters"
      description="Each batch moves through its semesters; each semester holds the courses taught to it."
      width="wide"
      actions={
        <>
          <Link
            to="/admin/courses/import"
            className="border-input hover:bg-accent inline-flex h-10 items-center gap-2 rounded-md border px-4 text-sm font-medium"
          >
            <FileUp className="size-4" aria-hidden /> Import course distribution
          </Link>
          <Button onClick={() => setAdding(true)}>
            <Plus aria-hidden /> Add batch
          </Button>
        </>
      }
    >
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
          <CardTitle>Batches</CardTitle>
          <div className="w-full sm:w-64">
            <Select
              aria-label="Department"
              value={selected}
              onChange={(event) => setDepartmentId(event.target.value)}
            >
              <option value="">All departments</option>
              {lookups.data?.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.code} · {d.name}
                </option>
              ))}
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          {batches.isPending ? <Loading /> : null}
          {batches.isError ? <Alert variant="error">{errorMessage(batches.error)}</Alert> : null}
          {batches.data?.items.length === 0 ? (
            <p className="text-muted-foreground py-6 text-center text-sm">
              No batches yet. Add one, or import the course distribution to create them.
            </p>
          ) : null}
          {batches.data && batches.data.items.length > 0 ? (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-left text-sm">
                <thead className={tableHeadClass}>
                  <tr>
                    <th scope="col" className={thClass}>
                      Batch
                    </th>
                    <th scope="col" className={thClass}>
                      Session
                    </th>
                    <th scope="col" className={thClass}>
                      Students
                    </th>
                    <th scope="col" className={thClass}>
                      Current semester
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {batches.data.items.map((batch) => (
                    <tr key={batch.id} className="hover:bg-accent/50">
                      <td className={tdClass}>
                        <Link
                          to={`/admin/academics/batches/${batch.id}`}
                          className="font-medium underline-offset-4 hover:underline"
                        >
                          {batch.name}
                        </Link>
                        {batch.status === 'GRADUATED' ? (
                          <Badge variant="outline" className="ml-2">
                            Graduated
                          </Badge>
                        ) : null}
                      </td>
                      <td className={`${tdClass} tabular-nums`}>{batch.admissionSession}</td>
                      <td className={`${tdClass} tabular-nums`}>{batch.studentCount}</td>
                      <td className={tdClass}>
                        {batch.currentSemester ? (
                          <span className="flex items-center gap-2">
                            <Link
                              to={`/admin/academics/semesters/${batch.currentSemester.id}`}
                              className="underline-offset-4 hover:underline"
                            >
                              {semesterName(batch.currentSemester.code)}
                            </Link>
                            <SemesterStatusBadge status={batch.currentSemester.status} />
                          </span>
                        ) : (
                          <span className="text-muted-foreground">None</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <DepartmentsCard />
      <AddBatchDialog open={adding} onOpenChange={setAdding} />
    </Page>
  );
}
