import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CircleCheck, FileSpreadsheet, LoaderCircle } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import {
  IMPORT_MAX_FILE_BYTES,
  importResultSchema,
  type ImportKind,
  type ImportResult,
  type ImportRow,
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
import { USERS_KEY, useAdminLookups } from './shared';

const NEW_BATCH = '__new__';

interface Settings {
  kind: ImportKind;
  file: File;
  batchChoice: string;
  newBatchName: string;
  newBatchSession: string;
  updateExisting: boolean;
  properCaseNames: boolean;
  sheet: string;
}

function toFormData(settings: Settings, mode: 'preview' | 'commit'): FormData {
  const data = new FormData();
  data.set('kind', settings.kind);
  data.set('mode', mode);
  data.set('updateExisting', String(settings.updateExisting));
  data.set('properCaseNames', String(settings.properCaseNames));
  if (settings.sheet) data.set('sheet', settings.sheet);
  if (settings.kind === 'STUDENTS') {
    if (settings.batchChoice === NEW_BATCH) {
      data.set('newBatchName', settings.newBatchName);
      data.set('newBatchSession', settings.newBatchSession);
    } else if (settings.batchChoice) {
      data.set('batchId', settings.batchChoice);
    }
  }
  // The file goes last so the server has the options before it starts reading.
  data.set('file', settings.file);
  return data;
}

const actionView: Record<ImportRow['action'], { label: string; variant: BadgeProps['variant'] }> = {
  CREATE: { label: 'Add', variant: 'success' },
  UPDATE: { label: 'Update', variant: 'default' },
  UNCHANGED: { label: 'No change', variant: 'outline' },
  SKIP: { label: 'Skip', variant: 'destructive' },
};

const fieldNames: Record<string, string> = {
  registrationNo: 'Registration number',
  fullName: 'Name',
  email: 'E-mail',
  phone: 'Phone',
  classRoll: 'Class roll',
  designation: 'Designation',
  initials: 'Initials',
  department: 'Department',
};

function Tile({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div className="rounded-lg border px-3 py-2.5">
      <p className={cn('text-xl font-semibold tabular-nums', tone)}>{value}</p>
      <p className="text-muted-foreground text-xs">{label}</p>
    </div>
  );
}

type RowFilter = 'all' | 'problems' | 'notes';

function ResultTable({ result }: { result: ImportResult }) {
  const [filter, setFilter] = useState<RowFilter>(result.counts.skip > 0 ? 'problems' : 'all');
  const isStudents = result.kind === 'STUDENTS';
  const rows = result.rows.filter((row) =>
    filter === 'problems'
      ? row.action === 'SKIP'
      : filter === 'notes'
        ? row.warnings.length > 0
        : true,
  );
  const filters: { value: RowFilter; label: string }[] = [
    { value: 'all', label: `All rows (${result.counts.total})` },
    { value: 'problems', label: `Skipped (${result.counts.skip})` },
    { value: 'notes', label: `With notes (${result.counts.withWarnings})` },
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Rows to show">
        {filters.map((option) => (
          <Button
            key={option.value}
            size="sm"
            variant={filter === option.value ? 'default' : 'outline'}
            aria-pressed={filter === option.value}
            onClick={() => setFilter(option.value)}
          >
            {option.label}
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
                  {isStudents ? 'Reg. no' : 'Initials'}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Name and contact
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Notes
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((row) => (
                <tr key={row.rowNumber} className="align-top">
                  <td className="text-muted-foreground px-3 py-2 tabular-nums">{row.rowNumber}</td>
                  <td className="px-3 py-2">
                    <Badge variant={actionView[row.action].variant}>
                      {actionView[row.action].label}
                    </Badge>
                  </td>
                  <td className="px-3 py-2 tabular-nums">
                    {(isStudents ? row.registrationNo : row.initials) ?? '—'}
                  </td>
                  <td className="px-3 py-2">
                    <p className="font-medium">{row.fullName || '—'}</p>
                    <p className="text-muted-foreground text-xs break-all">
                      {[row.email ?? 'no e-mail', row.phone, row.designation]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </td>
                  <td className="min-w-48 px-3 py-2 text-xs">
                    {row.errors.map((message) => (
                      <p key={message} className="text-destructive font-medium">
                        {message}
                      </p>
                    ))}
                    {row.changes.map((message) => (
                      <p key={message}>{message}</p>
                    ))}
                    {row.warnings.map((message) => (
                      <p key={message} className="text-muted-foreground">
                        {message}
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

/** Upload a class or teacher list, check what it would do, then import it. */
export function UserImportPage() {
  const fileInputId = useId();
  const queryClient = useQueryClient();
  const lookups = useAdminLookups();

  const [kind, setKind] = useState<ImportKind>('STUDENTS');
  const [file, setFile] = useState<File | null>(null);
  const [batchChoice, setBatchChoice] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  /** The settings the current preview was made with; commit reuses exactly these. */
  const [checked, setChecked] = useState<Settings | null>(null);

  const preview = useMutation({
    mutationFn: (settings: Settings) =>
      apiRequest<ImportResult>('/admin/imports', {
        method: 'POST',
        body: toFormData(settings, 'preview'),
        schema: importResultSchema,
      }),
    onSuccess: (_result, settings) => setChecked(settings),
  });

  const commit = useMutation({
    mutationFn: (settings: Settings) =>
      apiRequest<ImportResult>('/admin/imports', {
        method: 'POST',
        body: toFormData(settings, 'commit'),
        schema: importResultSchema,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: USERS_KEY }),
  });

  function startOver() {
    preview.reset();
    commit.reset();
    setChecked(null);
    setFile(null);
    setFormError(null);
  }

  function check(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (!file) return setFormError('Choose a file first.');
    if (file.size > IMPORT_MAX_FILE_BYTES) return setFormError('The file is larger than 5 MB.');
    const newBatchName = String(form.get('newBatchName') ?? '').trim();
    const newBatchSession = String(form.get('newBatchSession') ?? '').trim();
    if (kind === 'STUDENTS') {
      if (!batchChoice) return setFormError('Choose the batch these students belong to.');
      if (batchChoice === NEW_BATCH && (!newBatchName || !/^\d{4}-\d{2}$/.test(newBatchSession))) {
        return setFormError('Give the new batch a name and a session like 2021-22.');
      }
    }
    setFormError(null);
    commit.reset();
    preview.mutate({
      kind,
      file,
      batchChoice,
      newBatchName,
      newBatchSession,
      updateExisting: form.get('updateExisting') === 'on',
      properCaseNames: form.get('properCaseNames') === 'on',
      sheet: '',
    });
  }

  const result = commit.data ?? preview.data;
  const willChange = result ? result.counts.create + result.counts.update : 0;
  const back = (
    <Link
      to="/admin/users"
      className="text-muted-foreground hover:text-foreground flex items-center gap-1.5 text-sm"
    >
      <ArrowLeft className="size-4" aria-hidden /> Users
    </Link>
  );

  // ── Finished ──
  if (commit.isSuccess && result) {
    const batchFilter = result.batch?.id ? `?batchId=${result.batch.id}` : '';
    return (
      <Page title="Import list" actions={back}>
        <Card>
          <CardContent className="flex flex-col items-center gap-3 px-6 py-10 text-center">
            <CircleCheck className="text-success size-10" aria-hidden />
            <h2 className="text-lg font-semibold">Import finished</h2>
            <p className="text-muted-foreground max-w-md text-sm">
              {result.counts.create} added, {result.counts.update} updated,{' '}
              {result.counts.unchanged} already up to date, {result.counts.skip} skipped
              {result.batch ? ` in ${result.batch.name}` : ''}.
              {result.counts.withoutEmail > 0
                ? ` ${result.counts.withoutEmail} of the new people have no e-mail and cannot sign in until one is added.`
                : ''}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <Link
                to={`/admin/users${batchFilter}`}
                className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex h-10 items-center rounded-md px-4 text-sm font-medium"
              >
                {result.batch ? `View ${result.batch.name}` : 'View users'}
              </Link>
              <Button variant="outline" onClick={startOver}>
                Import another list
              </Button>
            </div>
          </CardContent>
        </Card>
        {result.counts.skip > 0 || result.counts.withWarnings > 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>Rows to look at</CardTitle>
              <CardDescription>
                Fix skipped rows in the spreadsheet and import it again; people already imported are
                not duplicated.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ResultTable result={result} />
            </CardContent>
          </Card>
        ) : null}
      </Page>
    );
  }

  // ── Preview ──
  if (result && checked) {
    return (
      <Page
        title="Check before importing"
        description="Nothing has been saved yet. Review what each row will do."
        width="wide"
        actions={back}
      >
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileSpreadsheet className="size-4.5" aria-hidden /> {result.fileName}
            </CardTitle>
            <CardDescription>
              {result.kind === 'STUDENTS' ? 'Students' : 'Teachers'}
              {result.batch
                ? ` for ${result.batch.name}${result.batch.isNew ? ' (new batch, created on import)' : ''}`
                : ''}{' '}
              · sheet "{result.sheetName}"
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              <Tile label="To add" value={result.counts.create} tone="text-success" />
              <Tile label="To update" value={result.counts.update} />
              <Tile label="Already up to date" value={result.counts.unchanged} />
              <Tile
                label="Skipped"
                value={result.counts.skip}
                tone={result.counts.skip > 0 ? 'text-destructive' : undefined}
              />
              <Tile label="New without e-mail" value={result.counts.withoutEmail} />
            </div>

            <p className="text-muted-foreground text-xs">
              Columns used:{' '}
              {Object.entries(result.columns)
                .map(([field, heading]) => `${fieldNames[field] ?? field} ← "${heading}"`)
                .join(', ')}
              .
              {result.ignoredColumns.length > 0
                ? ` Not used: ${result.ignoredColumns.map((c) => `"${c}"`).join(', ')}.`
                : ''}
            </p>

            {result.sheetNames.length > 1 ? (
              <SelectField
                label="Sheet"
                className="max-w-xs"
                value={result.sheetName}
                onChange={(event) => preview.mutate({ ...checked, sheet: event.target.value })}
                disabled={preview.isPending}
                hint="This workbook has several sheets. Pick the one to import."
              >
                {result.sheetNames.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </SelectField>
            ) : null}

            <ResultTable key={result.sheetName} result={result} />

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
                {willChange === 0
                  ? 'Nothing to import'
                  : `Import ${willChange} ${willChange === 1 ? 'person' : 'people'}`}
              </Button>
            </div>
          </CardContent>
        </Card>
      </Page>
    );
  }

  // ── Choose file ──
  return (
    <Page
      title="Import list"
      description="Add a whole class or the teachers at once from an Excel or CSV file. You will see exactly what will happen before anything is saved."
      width="narrow"
      actions={back}
    >
      <Card>
        <CardContent className="pt-5 sm:pt-6">
          <form noValidate className="flex flex-col gap-4" onSubmit={check}>
            <fieldset>
              <legend className="mb-1.5 text-sm font-medium">The file lists</legend>
              <div className="grid grid-cols-2 gap-2">
                {(['STUDENTS', 'TEACHERS'] as const).map((option) => (
                  <label
                    key={option}
                    className={cn(
                      'flex min-h-11 cursor-pointer items-center justify-center rounded-md border px-2 text-sm font-medium',
                      'has-focus-visible:ring-ring/50 has-focus-visible:ring-[3px]',
                      kind === option
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'hover:bg-accent',
                    )}
                  >
                    <input
                      type="radio"
                      name="kindChoice"
                      className="sr-only"
                      checked={kind === option}
                      onChange={() => setKind(option)}
                    />
                    {option === 'STUDENTS' ? 'Students' : 'Teachers'}
                  </label>
                ))}
              </div>
            </fieldset>

            {kind === 'STUDENTS' ? (
              <>
                <SelectField
                  label="Batch"
                  value={batchChoice}
                  onChange={(event) => setBatchChoice(event.target.value)}
                  hint="Every student in the file is put in this batch."
                >
                  <option value="" disabled>
                    Choose a batch
                  </option>
                  {lookups.data?.batches.map((batch) => (
                    <option key={batch.id} value={batch.id}>
                      {batch.name} ({batch.admissionSession}) · {batch.studentCount} students
                    </option>
                  ))}
                  <option value={NEW_BATCH}>Create a new batch…</option>
                </SelectField>
                {batchChoice === NEW_BATCH ? (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <FormField
                      label="New batch name"
                      name="newBatchName"
                      placeholder="CSE 2022"
                      autoComplete="off"
                    />
                    <FormField
                      label="Admission session"
                      name="newBatchSession"
                      placeholder="2022-23"
                      autoComplete="off"
                    />
                  </div>
                ) : null}
              </>
            ) : null}

            <div className="flex flex-col gap-1.5">
              <label htmlFor={fileInputId} className="text-sm font-medium">
                File
              </label>
              <input
                id={fileInputId}
                type="file"
                accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                className="border-input file:bg-secondary file:text-secondary-foreground focus-visible:ring-ring/50 w-full rounded-md border text-sm outline-none file:mr-3 file:h-11 file:cursor-pointer file:border-0 file:px-4 file:text-sm file:font-medium focus-visible:ring-[3px]"
              />
              <p className="text-muted-foreground text-xs">
                Excel (.xlsx) or CSV, up to 5 MB. The sheet needs a heading row.{' '}
                {kind === 'STUDENTS'
                  ? 'Needed columns: registration number and name. Optional: e-mail, mobile, class roll.'
                  : 'Needed column: name, plus e-mail or initials. Optional: designation, mobile, department.'}{' '}
                <a
                  href={`/api/admin/imports/template?kind=${kind}`}
                  className="text-primary font-medium underline underline-offset-4"
                >
                  Download a template
                </a>
              </p>
            </div>

            <label className="flex items-start gap-2.5 text-sm">
              <input
                type="checkbox"
                name="updateExisting"
                className="accent-primary mt-0.5 size-4"
              />
              <span>
                Update existing people
                <span className="text-muted-foreground block text-xs">
                  For people already in the system, replace their name, phone and e-mail with the
                  file's values. Empty cells never erase anything.
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2.5 text-sm">
              <input
                type="checkbox"
                name="properCaseNames"
                defaultChecked
                className="accent-primary mt-0.5 size-4"
              />
              <span>
                Tidy names written in capitals
                <span className="text-muted-foreground block text-xs">
                  MD. DELWAR JAHAN becomes Md. Delwar Jahan. Other names are left as typed.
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
