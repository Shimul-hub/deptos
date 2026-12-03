import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle, Star, Trash2, UsersRound, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  enrollmentResultSchema,
  offeringDetailSchema,
  type EnrollmentResult,
  type OfferingDetail,
} from '@damp/shared';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select } from '@/components/ui/select';
import { Page } from '@/layout/page';
import { apiRequest, errorMessage } from '@/lib/api';
import { z } from 'zod';
import {
  ACADEMICS_KEY,
  BackLink,
  Loading,
  semesterName,
  tableHeadClass,
  tdClass,
  thClass,
  useAcademicLookups,
} from './shared';

const offeringKey = (id: string) => [...ACADEMICS_KEY, 'offering', id];

function useOfferingUpdate(id: string) {
  const queryClient = useQueryClient();
  return async (offering: OfferingDetail) => {
    queryClient.setQueryData(offeringKey(id), offering);
    await queryClient.invalidateQueries({ queryKey: [...ACADEMICS_KEY, 'semester'] });
  };
}

function TeachersCard({ offering, locked }: { offering: OfferingDetail; locked: boolean }) {
  const lookups = useAcademicLookups();
  const update = useOfferingUpdate(offering.id);
  const [choice, setChoice] = useState('');
  const save = useMutation({
    mutationFn: (teachers: { teacherId: string; isPrimary: boolean }[]) =>
      apiRequest<OfferingDetail>(`/admin/offerings/${offering.id}/teachers`, {
        method: 'PUT',
        body: { teachers },
        schema: offeringDetailSchema,
      }),
    onSuccess: async (updated) => {
      setChoice('');
      await update(updated);
    },
  });

  const current = offering.teachers.map((t) => ({
    teacherId: t.teacherId,
    isPrimary: t.isPrimary,
  }));
  const remove = (teacherId: string) => {
    const rest = current.filter((t) => t.teacherId !== teacherId);
    if (rest.length > 0 && !rest.some((t) => t.isPrimary)) rest[0]!.isPrimary = true;
    save.mutate(rest);
  };
  const makePrimary = (teacherId: string) =>
    save.mutate(current.map((t) => ({ ...t, isPrimary: t.teacherId === teacherId })));
  const add = () => {
    if (!choice) return;
    save.mutate([...current, { teacherId: choice, isPrimary: current.length === 0 }]);
  };
  const available = lookups.data?.teachers.filter(
    (t) => !offering.teachers.some((existing) => existing.teacherId === t.id),
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>Teachers</CardTitle>
        <CardDescription>
          Teachers can manage materials, attendance and marks of this course. Changes apply at once.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {save.isError ? <Alert variant="error">{errorMessage(save.error)}</Alert> : null}
        {offering.teachers.length === 0 ? (
          <p className="text-muted-foreground text-sm">No teacher is assigned yet.</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {offering.teachers.map((t) => (
              <li key={t.teacherId} className="flex items-center justify-between gap-2 px-3 py-2">
                <Link
                  to={`/admin/users/${t.userId}`}
                  className="min-w-0 text-sm font-medium underline-offset-4 hover:underline"
                >
                  {t.initials ? `${t.initials} · ` : ''}
                  {t.fullName}
                </Link>
                <div className="flex shrink-0 items-center gap-1">
                  {t.isPrimary ? (
                    <Badge variant="secondary">Primary</Badge>
                  ) : locked ? null : (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => makePrimary(t.teacherId)}
                      disabled={save.isPending}
                    >
                      <Star aria-hidden /> Make primary
                    </Button>
                  )}
                  {locked ? null : (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${t.fullName}`}
                      onClick={() => remove(t.teacherId)}
                      disabled={save.isPending}
                    >
                      <X aria-hidden />
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {locked ? null : (
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="flex-1">
              <Select
                aria-label="Teacher to add"
                value={choice}
                onChange={(event) => setChoice(event.target.value)}
              >
                <option value="">Choose a teacher to add</option>
                {available?.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.initials ? `${t.initials} · ` : ''}
                    {t.fullName}
                  </option>
                ))}
              </Select>
            </div>
            <Button variant="outline" onClick={add} disabled={!choice || save.isPending}>
              {save.isPending ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
              Add teacher
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

const addResponseSchema = z.object({
  result: enrollmentResultSchema,
  offering: offeringDetailSchema,
});
const batchResponseSchema = z.object({ added: z.number(), offering: offeringDetailSchema });

function describeResult(result: EnrollmentResult): string {
  const parts = [];
  if (result.added) parts.push(`${result.added} enrolled`);
  if (result.reenrolled) parts.push(`${result.reenrolled} enrolled again`);
  if (result.alreadyEnrolled) parts.push(`${result.alreadyEnrolled} already enrolled`);
  if (result.notFound.length) parts.push(`not found: ${result.notFound.join(', ')}`);
  if (result.notCurrent.length) parts.push(`not current students: ${result.notCurrent.join(', ')}`);
  return parts.join(' · ') || 'Nothing changed.';
}

function StudentsCard({ offering, locked }: { offering: OfferingDetail; locked: boolean }) {
  const update = useOfferingUpdate(offering.id);
  const [numbers, setNumbers] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [showWithdrawn, setShowWithdrawn] = useState(false);

  const addByNumber = useMutation({
    mutationFn: (registrationNos: string[]) =>
      apiRequest(`/admin/offerings/${offering.id}/enrollments`, {
        method: 'POST',
        body: { registrationNos },
        schema: addResponseSchema,
      }),
    onSuccess: async ({ result, offering: updated }) => {
      setMessage(describeResult(result));
      if (result.notFound.length === 0 && result.notCurrent.length === 0) setNumbers('');
      await update(updated);
    },
  });
  const enrolBatch = useMutation({
    mutationFn: () =>
      apiRequest(`/admin/offerings/${offering.id}/enrol-batch`, {
        method: 'POST',
        schema: batchResponseSchema,
      }),
    onSuccess: async ({ added, offering: updated }) => {
      setMessage(
        added === 0
          ? 'Everyone in the batch is already enrolled.'
          : `${added} student(s) enrolled.`,
      );
      await update(updated);
    },
  });
  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'ENROLLED' | 'WITHDRAWN' }) =>
      apiRequest<OfferingDetail>(`/admin/enrollments/${id}`, {
        method: 'PATCH',
        body: { status },
        schema: offeringDetailSchema,
      }),
    onSuccess: update,
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const list = numbers.split(/[\s,;]+/).filter(Boolean);
    if (list.length === 0) return setMessage('Enter at least one registration number.');
    addByNumber.mutate(list);
  }

  const shown = offering.enrollments.filter((e) => showWithdrawn || e.status === 'ENROLLED');
  const error = addByNumber.error ?? enrolBatch.error ?? setStatus.error;

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <CardTitle>Students</CardTitle>
          <CardDescription>
            {offering.enrolledCount} enrolled
            {offering.withdrawnCount ? ` · ${offering.withdrawnCount} withdrawn` : ''}
            {offering.notEnrolledCount
              ? ` · ${offering.notEnrolledCount} student(s) of ${offering.semester.batch.name}${offering.section ? ` section ${offering.section}` : ''} not enrolled`
              : ''}
          </CardDescription>
        </div>
        {locked ? null : (
          <Button
            variant="outline"
            size="sm"
            onClick={() => enrolBatch.mutate()}
            disabled={enrolBatch.isPending || offering.notEnrolledCount === 0}
          >
            <UsersRound aria-hidden /> Enrol the batch
            {offering.section ? ` (section ${offering.section})` : ''}
          </Button>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {message ? <Alert>{message}</Alert> : null}
        {error ? <Alert variant="error">{errorMessage(error)}</Alert> : null}

        {locked ? null : (
          <form noValidate onSubmit={submit} className="flex flex-col gap-2">
            <label htmlFor="registration-numbers" className="text-sm font-medium">
              Enrol by registration number
            </label>
            <textarea
              id="registration-numbers"
              rows={2}
              value={numbers}
              onChange={(event) => setNumbers(event.target.value)}
              placeholder="2021331029, 2021331030"
              className="border-input bg-background focus-visible:border-ring focus-visible:ring-ring/50 rounded-md border px-3 py-2 text-base shadow-xs outline-none focus-visible:ring-[3px] sm:text-sm"
            />
            <p className="text-muted-foreground text-xs">
              Separate several numbers with commas or spaces. Students of another batch are recorded
              as retaking the course.
            </p>
            <Button
              type="submit"
              variant="outline"
              className="self-start"
              disabled={addByNumber.isPending}
            >
              {addByNumber.isPending ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
              Enrol
            </Button>
          </form>
        )}

        {offering.withdrawnCount > 0 ? (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="accent-primary size-4"
              checked={showWithdrawn}
              onChange={(event) => setShowWithdrawn(event.target.checked)}
            />
            Show withdrawn students
          </label>
        ) : null}

        {shown.length === 0 ? (
          <p className="text-muted-foreground py-4 text-center text-sm">Nobody is enrolled yet.</p>
        ) : (
          <div className="max-h-[36rem] overflow-auto rounded-lg border">
            <table className="w-full text-left text-sm">
              <thead className={`${tableHeadClass} sticky top-0`}>
                <tr>
                  <th scope="col" className={thClass}>
                    Reg. no
                  </th>
                  <th scope="col" className={thClass}>
                    Name
                  </th>
                  <th scope="col" className={thClass}>
                    Notes
                  </th>
                  {locked ? null : (
                    <th scope="col" className={thClass}>
                      <span className="sr-only">Action</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y">
                {shown.map((e) => (
                  <tr
                    key={e.id}
                    className={e.status === 'WITHDRAWN' ? 'text-muted-foreground' : undefined}
                  >
                    <td className={`${tdClass} tabular-nums`}>{e.student.registrationNo}</td>
                    <td className={tdClass}>
                      <Link
                        to={`/admin/users/${e.student.userId}`}
                        className="underline-offset-4 hover:underline"
                      >
                        {e.student.fullName}
                      </Link>
                    </td>
                    <td className={tdClass}>
                      <span className="flex flex-wrap gap-1.5">
                        {e.type === 'RETAKE' ? (
                          <Badge variant="outline">Retake · {e.student.batchName}</Badge>
                        ) : null}
                        {e.student.section ? (
                          <Badge variant="outline">Section {e.student.section}</Badge>
                        ) : null}
                        {e.status === 'WITHDRAWN' ? (
                          <Badge variant="destructive">Withdrawn</Badge>
                        ) : null}
                      </span>
                    </td>
                    {locked ? null : (
                      <td className={`${tdClass} text-right`}>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={setStatus.isPending}
                          onClick={() =>
                            setStatus.mutate({
                              id: e.id,
                              status: e.status === 'ENROLLED' ? 'WITHDRAWN' : 'ENROLLED',
                            })
                          }
                        >
                          {e.status === 'ENROLLED' ? 'Withdraw' : 'Enrol again'}
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function OfferingDetailPage() {
  const { offeringId = '' } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const offering = useQuery({
    queryKey: offeringKey(offeringId),
    queryFn: ({ signal }) =>
      apiRequest<OfferingDetail>(`/admin/offerings/${offeringId}`, {
        schema: offeringDetailSchema,
        signal,
      }),
    retry: false,
  });
  const remove = useMutation({
    mutationFn: () => apiRequest(`/admin/offerings/${offeringId}`, { method: 'DELETE' }),
    onSuccess: async () => {
      const semesterId = offering.data?.semester.id;
      await queryClient.invalidateQueries({ queryKey: ACADEMICS_KEY });
      navigate(semesterId ? `/admin/academics/semesters/${semesterId}` : '/admin/academics', {
        replace: true,
      });
    },
  });

  const data = offering.data;
  const locked = data?.semester.status === 'ARCHIVED';
  const canDelete = data && !locked && data.enrolledCount + data.withdrawnCount === 0;

  return (
    <Page
      title={
        data ? `${data.course.code}${data.section ? ` · section ${data.section}` : ''}` : 'Course'
      }
      description={
        data
          ? `${data.course.title} · ${data.credits} credits · ${data.semester.batch.name} ${semesterName(data.semester.code)} (${data.semester.academicSession})`
          : undefined
      }
      actions={
        data ? (
          <BackLink to={`/admin/academics/semesters/${data.semester.id}`}>
            {data.semester.batch.name} · {semesterName(data.semester.code)}
          </BackLink>
        ) : null
      }
    >
      {offering.isPending ? <Loading /> : null}
      {offering.isError ? <Alert variant="error">{errorMessage(offering.error)}</Alert> : null}
      {data ? (
        <>
          {locked ? (
            <Alert>This semester is archived; its courses can no longer be changed.</Alert>
          ) : null}
          <TeachersCard offering={data} locked={locked ?? false} />
          <StudentsCard offering={data} locked={locked ?? false} />
          {canDelete ? (
            <div>
              <Button variant="outline" onClick={() => setConfirmDelete(true)}>
                <Trash2 aria-hidden /> Remove this course from the semester
              </Button>
            </div>
          ) : null}
          <ConfirmDialog
            open={confirmDelete}
            onOpenChange={setConfirmDelete}
            title={`Remove ${data.course.code} from this semester?`}
            description="Nobody is enrolled, so nothing else is affected. The course stays in the catalogue."
            confirmLabel="Remove"
            destructive
            pending={remove.isPending}
            error={remove.isError ? errorMessage(remove.error) : null}
            onConfirm={() => remove.mutate()}
          />
        </>
      ) : null}
    </Page>
  );
}
