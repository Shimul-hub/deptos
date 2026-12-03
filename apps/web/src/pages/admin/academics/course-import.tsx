import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, FileSpreadsheet, LoaderCircle } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import {
  IMPORT_MAX_FILE_BYTES,
  courseImportResultSchema,
  type CourseImportResult,
  type CourseImportRow,
} from '@damp/shared';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { SelectField } from '@/components/ui/select';
import { Page } from '@/layout/page';
import { apiRequest, errorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';
import { ACADEMICS_KEY, BackLink } from './shared';

interface Settings {
  file: File;
  updateExisting: boolean;
  createMissingTeachers: boolean;
  startDate: string;
  endDate: string;
  activate: boolean;
  sheet: string;
}

function toFormData(settings: Settings, mode: 'preview' | 'commit') {
  const data = new FormData();
  data.set('mode', mode);
  data.set('updateExisting', String(settings.updateExisting));
  data.set('createMissingTeachers', String(settings.createMissingTeachers));
  data.set('activate', String(settings.activate));
  if (settings.startDate) data.set('startDate', settings.startDate);
  if (settings.endDate) data.set('endDate', settings.endDate);
  if (settings.sheet) data.set('sheet', settings.sheet);
  data.set('file', settings.file);
  return data;
}

const actionView: Record<
  CourseImportRow['action'],
  { label: string; variant: BadgeProps['variant'] }
> = {
  CREATE: { label: 'Add', variant: 'success' },
  UPDATE: { label: 'Update', variant: 'default' },
  UNCHANGED: { label: 'No change', variant: 'outline' },
  SKIP: { label: 'Skip', variant: 'destructive' },
};

function Tile({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div className="rounded-lg border px-3 py-2.5">
      <p className={cn('text-xl font-semibold tabular-nums', tone)}>{value}</p>
      <p className="text-muted-foreground text-xs">{label}</p>
    </div>
  );
}

function NewThings({ result }: { result: CourseImportResult }) {
  const items: { label: string; values: string[] }[] = [
    { label: 'New departments', values: result.newDepartments },
    { label: 'New batches', values: result.newBatches.map((b) => `${b.name} (${b.session})`) },
    {
      label: 'New semesters',
      values: result.newSemesters.map(
        (s) => `${s.label}${s.status === 'ACTIVE' ? ' · running' : ''}`,
      ),
    },
    {
      label: 'New teachers (initials only, complete their details later)',
      values: result.newTeachers,
    },
    { label: 'Teachers not found and left out', values: result.unknownTeachers },
  ].filter((item) => item.values.length > 0);
  if (items.length === 0) return null;
  return (
    <dl className="grid gap-3 sm:grid-cols-2">
      {items.map((item) => (
        <div key={item.label} className="rounded-lg border px-3 py-2.5">
          <dt className="text-muted-foreground text-xs">
            {item.label} ({item.values.length})
          </dt>
          <dd className="mt-1 text-sm break-words">{item.values.join(', ')}</dd>
        </div>
      ))}
    </dl>
  );
}

type RowFilter = 'all' | 'skipped' | 'notes';

function RowsTable({ result }: { result: CourseImportResult }) {
  const [filter, setFilter] = useState<RowFilter>(result.counts.skip > 0 ? 'skipped' : 'all');
  const rows = result.rows.filter((r) =>
    filter === 'skipped' ? r.action === 'SKIP' : filter === 'notes' ? r.warnings.length > 0 : true,
  );
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Rows to show">
        {(
          [
            ['all', `All rows (${result.counts.rows})`],
            ['skipped', `Skipped (${result.counts.skip})`],
            ['notes', `With notes (${result.counts.withWarnings})`],
          ] as const
        ).map(([value, label]) => (
          <Button
            key={value}
            size="sm"
            variant={filter === value ? 'default' : 'outline'}
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
          >
            {label}
          </Button>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className="text-muted-foreground rounded-lg border px-3 py-6 text-center text-sm">
          No rows in this view.
        </p>
      ) : (
        <div className="max-h-[32rem] overflow-auto rounded-lg border">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted text-muted-foreground sticky top-0 text-xs">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Row
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Result
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  For
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Course
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Teachers
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Notes
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <tr key={r.rowNumber} className="align-top">
                  <td className="text-muted-foreground px-3 py-2 tabular-nums">{r.rowNumber}</td>
                  <td className="px-3 py-2">
                    <Badge variant={actionView[r.action].variant}>
                      {actionView[r.action].label}
                    </Badge>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {r.audience ?? '?'} {r.semester ?? ''}
                  </td>
                  <td className="px-3 py-2">
                    <p className="font-medium whitespace-nowrap">{r.code ?? '—'}</p>
                    <p className="text-muted-foreground text-xs">
                      {r.title} {r.credits !== null ? `· ${r.credits} cr` : ''}{' '}
                      {r.hours ? `· ${r.hours}` : ''}
                    </p>
                  </td>
                  <td className="px-3 py-2">{r.teachers.join(', ') || '—'}</td>
                  <td className="min-w-48 px-3 py-2 text-xs">
                    {r.errors.map((m) => (
                      <p key={m} className="text-destructive font-medium">
                        {m}
                      </p>
                    ))}
                    {r.changes.map((m) => (
                      <p key={m}>{m}</p>
                    ))}
                    {r.warnings.map((m) => (
                      <p key={m} className="text-muted-foreground">
                        {m}
                      </p>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Upload the department's course distribution sheet, check it, then import it. */
export function CourseImportPage() {
  const fileInputId = useId();
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [checked, setChecked] = useState<Settings | null>(null);

  const preview = useMutation({
    mutationFn: (settings: Settings) =>
      apiRequest<CourseImportResult>('/admin/course-imports', {
        method: 'POST',
        body: toFormData(settings, 'preview'),
        schema: courseImportResultSchema,
      }),
    onSuccess: (_result, settings) => setChecked(settings),
  });
  const commit = useMutation({
    mutationFn: (settings: Settings) =>
      apiRequest<CourseImportResult>('/admin/course-imports', {
        method: 'POST',
        body: toFormData(settings, 'commit'),
        schema: courseImportResultSchema,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ACADEMICS_KEY }),
  });

  function startOver() {
    preview.reset();
    commit.reset();
    setChecked(null);
    setFile(null);
  }

  function check(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (!file) return setFormError('Choose a file first.');
    if (file.size > IMPORT_MAX_FILE_BYTES) return setFormError('The file is larger than 5 MB.');
    const startDate = String(form.get('startDate') ?? '');
    const endDate = String(form.get('endDate') ?? '');
    const activate = form.get('activate') === 'on';
    if (Boolean(startDate) !== Boolean(endDate))
      return setFormError('Give both term dates, or neither.');
    if (activate && !startDate)
      return setFormError('Give the term dates to make the new semesters running.');
    setFormError(null);
    preview.mutate({
      file,
      startDate,
      endDate,
      activate,
      updateExisting: form.get('updateExisting') === 'on',
      createMissingTeachers: form.get('createMissingTeachers') === 'on',
      sheet: '',
    });
  }

  const result = commit.data ?? preview.data;
  const back = <BackLink to="/admin/courses">Course catalogue</BackLink>;

  if (commit.isSuccess && result) {
    return (
      <Page title="Import course distribution" actions={back}>
        <Card>
          <CardContent className="flex flex-col items-center gap-3 px-6 py-10 text-center">
            <CircleCheck className="text-success size-10" aria-hidden />
            <h2 className="text-lg font-semibold">Import finished</h2>
            <p className="text-muted-foreground max-w-lg text-sm">
              {result.counts.offeringsCreate} course offering(s) added and{' '}
              {result.counts.offeringsUpdate} updated across {result.newSemesters.length} new
              semester(s); {result.counts.coursesCreate} course(s) added to the catalogue.{' '}
              {result.newTeachers.length > 0
                ? `${result.newTeachers.length} teacher(s) were added with initials only; fill in their names on the Users page.`
                : ''}
            </p>
            <p className="text-muted-foreground max-w-lg text-sm">
              Next: import each batch's students, then open the semester and use "Enrol all
              students".
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <Link
                to="/admin/academics"
                className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex h-10 items-center rounded-md px-4 text-sm font-medium"
              >
                See batches & semesters
              </Link>
              <Button variant="outline" onClick={startOver}>
                Import another sheet
              </Button>
            </div>
          </CardContent>
        </Card>
      </Page>
    );
  }

  if (result && checked) {
    const willChange =
      result.counts.offeringsCreate +
      result.counts.offeringsUpdate +
      result.counts.coursesCreate +
      result.counts.coursesUpdate;
    return (
      <Page
        title="Check before importing"
        description="Nothing has been saved yet."
        width="wide"
        actions={back}
      >
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileSpreadsheet className="size-4.5" aria-hidden /> {result.fileName}
            </CardTitle>
            <CardDescription>Sheet "{result.sheetName}"</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              <Tile
                label="Course offerings to add"
                value={result.counts.offeringsCreate}
                tone="text-success"
              />
              <Tile label="To update" value={result.counts.offeringsUpdate} />
              <Tile label="Already in place" value={result.counts.offeringsUnchanged} />
              <Tile label="New catalogue courses" value={result.counts.coursesCreate} />
              <Tile
                label="Rows skipped"
                value={result.counts.skip}
                tone={result.counts.skip > 0 ? 'text-destructive' : undefined}
              />
            </div>
            {result.notes.map((note) => (
              <Alert key={note}>{note}</Alert>
            ))}
            <NewThings result={result} />
            {result.sheetNames.length > 1 ? (
              <SelectField
                label="Sheet"
                className="max-w-xs"
                value={result.sheetName}
                onChange={(event) => preview.mutate({ ...checked, sheet: event.target.value })}
                disabled={preview.isPending}
              >
                {result.sheetNames.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </SelectField>
            ) : null}
            <RowsTable key={result.sheetName} result={result} />
            {preview.isError ? <Alert variant="error">{errorMessage(preview.error)}</Alert> : null}
            {commit.isError ? <Alert variant="error">{errorMessage(commit.error)}</Alert> : null}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="outline" onClick={startOver} disabled={commit.isPending}>
                Choose another file
              </Button>
              <Button
                onClick={() => commit.mutate({ ...checked, sheet: result.sheetName })}
                disabled={commit.isPending || preview.isPending || willChange === 0}
              >
                {commit.isPending ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
                {willChange === 0 ? 'Nothing to import' : 'Import'}
              </Button>
            </div>
          </CardContent>
        </Card>
      </Page>
    );
  }

  return (
    <Page
      title="Import course distribution"
      description="Upload the department's course distribution sheet (like Courses.xlsx). It creates the catalogue courses, the batches and semesters they are taught in, and assigns teachers by their initials. You see everything before it is saved."
      width="narrow"
      actions={back}
    >
      <Card>
        <CardContent className="pt-5 sm:pt-6">
          <form noValidate className="flex flex-col gap-4" onSubmit={check}>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={fileInputId} className="text-sm font-medium">
                File
              </label>
              <input
                id={fileInputId}
                type="file"
                accept=".xlsx,.csv"
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                className="border-input file:bg-secondary file:text-secondary-foreground focus-visible:ring-ring/50 w-full rounded-md border text-sm outline-none file:mr-3 file:h-11 file:cursor-pointer file:border-0 file:px-4 file:text-sm file:font-medium focus-visible:ring-[3px]"
              />
              <p className="text-muted-foreground text-xs">
                Excel (.xlsx) or CSV. Needs a heading row with Course, Title and Cr; a semester like
                3/2 (2022-23) in the first column; teacher initials in the two columns after Cr.
                Non-major courses go under a "Non-Major" title with the students' department code in
                the first column.
              </p>
            </div>

            <fieldset className="flex flex-col gap-3 rounded-lg border p-3">
              <legend className="px-1 text-sm font-medium">Term dates (optional)</legend>
              <p className="text-muted-foreground text-xs">
                Applied to the semesters this import creates. Semesters that already exist keep
                their dates.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label="Start date" name="startDate" type="date" />
                <FormField label="End date" name="endDate" type="date" />
              </div>
              <label className="flex items-start gap-2.5 text-sm">
                <input type="checkbox" name="activate" className="accent-primary mt-0.5 size-4" />
                <span>
                  Make the new semesters running
                  <span className="text-muted-foreground block text-xs">
                    Skipped for a batch that already has a running semester.
                  </span>
                </span>
              </label>
            </fieldset>

            <label className="flex items-start gap-2.5 text-sm">
              <input
                type="checkbox"
                name="createMissingTeachers"
                defaultChecked
                className="accent-primary mt-0.5 size-4"
              />
              <span>
                Add teachers who are not in the system yet
                <span className="text-muted-foreground block text-xs">
                  They are created with their initials as the name; complete their details on the
                  Users page.
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2.5 text-sm">
              <input
                type="checkbox"
                name="updateExisting"
                className="accent-primary mt-0.5 size-4"
              />
              <span>
                Update existing courses
                <span className="text-muted-foreground block text-xs">
                  Replace the title, credits and hours of courses already in the catalogue with the
                  sheet's values.
                </span>
              </span>
            </label>

            {formError ? <Alert variant="error">{formError}</Alert> : null}
            {preview.isError ? <Alert variant="error">{errorMessage(preview.error)}</Alert> : null}
            <Button type="submit" size="lg" disabled={preview.isPending}>
              {preview.isPending ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
              Check file
            </Button>
          </form>
        </CardContent>
      </Card>
    </Page>
  );
}
