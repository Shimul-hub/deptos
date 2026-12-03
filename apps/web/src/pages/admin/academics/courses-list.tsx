import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileUp, LoaderCircle, Plus, Search } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import {
  COURSE_TYPES,
  courseListSchema,
  courseSchema,
  createCourseRequestSchema,
  updateCourseRequestSchema,
  type Course,
} from '@damp/shared';
import { FormDialog } from '@/components/form-dialog';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectField } from '@/components/ui/select';
import { Page } from '@/layout/page';
import { apiRequest, errorMessage } from '@/lib/api';
import { formValues, issuesToErrors, serverFieldErrors, type FieldErrors } from '@/lib/form-errors';
import {
  ACADEMICS_KEY,
  Loading,
  tableHeadClass,
  tdClass,
  thClass,
  useAcademicLookups,
} from './shared';

const typeLabels: Record<(typeof COURSE_TYPES)[number], string> = {
  THEORY: 'Theory',
  LAB: 'Lab',
  PROJECT: 'Project',
  VIVA: 'Viva',
  OTHER: 'Other',
};

const hours = (course: Course) =>
  course.theoryHours === null && course.labHours === null
    ? '—'
    : `${course.theoryHours ?? 0}+${course.labHours ?? 0}`;

function CourseDialog({
  course,
  open,
  onOpenChange,
}: {
  /** null to add a new course. */
  course: Course | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const lookups = useAcademicLookups();
  const [errors, setErrors] = useState<FieldErrors>({});
  const save = useMutation({
    mutationFn: (body: unknown) =>
      apiRequest<Course>(course ? `/admin/courses/${course.id}` : '/admin/courses', {
        method: course ? 'PATCH' : 'POST',
        body,
        schema: courseSchema,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [...ACADEMICS_KEY, 'courses'] });
      onOpenChange(false);
    },
    onError: (error) => setErrors(serverFieldErrors(error)),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values: Record<string, unknown> = formValues(event.currentTarget);
    if (course) values.isActive = values.isActive === 'on';
    if (!course && !values.departmentId) delete values.departmentId;
    const parsed = course
      ? updateCourseRequestSchema.safeParse(values)
      : createCourseRequestSchema.safeParse(values);
    if (!parsed.success) return setErrors(issuesToErrors(parsed.error));
    setErrors({});
    save.mutate(parsed.data);
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={course ? `Edit ${course.code}` : 'Add course'}
      description={
        course
          ? 'Semesters already running keep the credits they were given.'
          : 'Codes are accepted however they are typed, e.g. CSE 06131133 becomes CSE 0613 1133.'
      }
    >
      <form
        key={course?.id ?? 'new'}
        noValidate
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={submit}
      >
        {save.isError && Object.keys(errors).length === 0 ? (
          <Alert variant="error" className="sm:col-span-2">
            {errorMessage(save.error)}
          </Alert>
        ) : null}
        <FormField
          label="Code"
          name="code"
          defaultValue={course?.code}
          placeholder="CSE 0613 1133"
          error={errors.code}
        />
        <FormField
          label="Credits"
          name="credits"
          inputMode="decimal"
          defaultValue={course?.credits}
          error={errors.credits}
        />
        <FormField
          label="Title"
          name="title"
          defaultValue={course?.title}
          error={errors.title}
          className="sm:col-span-2"
        />
        <SelectField
          label="Type"
          name="type"
          defaultValue={course?.type ?? 'THEORY'}
          error={errors.type}
        >
          {COURSE_TYPES.map((type) => (
            <option key={type} value={type}>
              {typeLabels[type]}
            </option>
          ))}
        </SelectField>
        {course ? null : (
          <SelectField
            label="Department"
            name="departmentId"
            defaultValue=""
            error={errors.departmentId}
          >
            <option value="">From the code (CSE …)</option>
            {lookups.data?.departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.code} · {d.name}
              </option>
            ))}
          </SelectField>
        )}
        <FormField
          label="Theory hours / week"
          name="theoryHours"
          inputMode="decimal"
          defaultValue={course?.theoryHours ?? ''}
          error={errors.theoryHours}
        />
        <FormField
          label="Lab hours / week"
          name="labHours"
          inputMode="decimal"
          defaultValue={course?.labHours ?? ''}
          error={errors.labHours}
        />
        <SelectField
          label="Year in syllabus"
          name="yearLevel"
          defaultValue={course?.yearLevel ?? ''}
          error={errors.yearLevel}
        >
          <option value="">Not set</option>
          {[1, 2, 3, 4].map((y) => (
            <option key={y} value={y}>
              Year {y}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Term in syllabus"
          name="term"
          defaultValue={course?.term ?? ''}
          error={errors.term}
        >
          <option value="">Not set</option>
          <option value={1}>Term 1</option>
          <option value={2}>Term 2</option>
        </SelectField>
        <FormField
          label="Description (optional)"
          name="description"
          defaultValue={course?.description ?? ''}
          error={errors.description}
          className="sm:col-span-2"
        />
        {course ? (
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input
              type="checkbox"
              name="isActive"
              defaultChecked={course.isActive}
              className="accent-primary size-4"
            />
            Still offered (unticked courses are hidden from pickers but kept for history)
          </label>
        ) : null}
        <Button type="submit" className="sm:col-span-2" disabled={save.isPending}>
          {save.isPending ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
          {course ? 'Save changes' : 'Add course'}
        </Button>
      </form>
    </FormDialog>
  );
}

/** The course catalogue (courses exist across semesters; offerings put them in one). */
export function CoursesListPage() {
  const navigate = useNavigate();
  const lookups = useAcademicLookups();
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [yearLevel, setYearLevel] = useState('');
  const [includeInactive, setIncludeInactive] = useState(false);
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Course | null>(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchText.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchText]);

  const query = new URLSearchParams({ page: String(page), pageSize: '50' });
  if (search) query.set('search', search);
  if (departmentId) query.set('departmentId', departmentId);
  if (yearLevel) query.set('yearLevel', yearLevel);
  if (includeInactive) query.set('includeInactive', 'true');
  const queryString = query.toString();

  const courses = useQuery({
    queryKey: [...ACADEMICS_KEY, 'courses', queryString],
    queryFn: ({ signal }) =>
      apiRequest(`/admin/courses?${queryString}`, { schema: courseListSchema, signal }),
    placeholderData: keepPreviousData,
  });

  const total = courses.data?.total ?? 0;
  const last = Math.min(page * 50, total);

  return (
    <Page
      title="Course catalogue"
      description="Every course the department teaches or arranges, independent of any semester."
      width="wide"
      actions={
        <>
          <Button variant="outline" onClick={() => navigate('/admin/courses/import')}>
            <FileUp aria-hidden /> Import course distribution
          </Button>
          <Button onClick={() => setAdding(true)}>
            <Plus aria-hidden /> Add course
          </Button>
        </>
      }
    >
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_repeat(2,minmax(0,1fr))_auto]">
        <div className="relative sm:col-span-2 lg:col-span-1">
          <Search
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
            aria-hidden
          />
          <Input
            type="search"
            aria-label="Search by code or title"
            placeholder="Search code or title, e.g. 1133 or Database"
            className="pl-9"
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
          />
        </div>
        <Select
          aria-label="Department"
          value={departmentId}
          onChange={(e) => (setDepartmentId(e.target.value), setPage(1))}
        >
          <option value="">All departments</option>
          {lookups.data?.departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.code}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Year"
          value={yearLevel}
          onChange={(e) => (setYearLevel(e.target.value), setPage(1))}
        >
          <option value="">All years</option>
          {[1, 2, 3, 4].map((y) => (
            <option key={y} value={y}>
              Year {y}
            </option>
          ))}
        </Select>
        <label className="flex items-center gap-2 text-sm whitespace-nowrap">
          <input
            type="checkbox"
            className="accent-primary size-4"
            checked={includeInactive}
            onChange={(e) => (setIncludeInactive(e.target.checked), setPage(1))}
          />
          Include retired
        </label>
      </div>

      {courses.isPending ? <Loading /> : null}
      {courses.isError ? <Alert variant="error">{errorMessage(courses.error)}</Alert> : null}
      {courses.data?.items.length === 0 ? (
        <p className="text-muted-foreground py-8 text-center text-sm">
          No courses found. Add them one by one, or import the department's course distribution
          sheet.
        </p>
      ) : null}

      {courses.data && courses.data.items.length > 0 ? (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className={tableHeadClass}>
                <tr>
                  <th scope="col" className={thClass}>
                    Code
                  </th>
                  <th scope="col" className={thClass}>
                    Title
                  </th>
                  <th scope="col" className={thClass}>
                    Credits
                  </th>
                  <th scope="col" className={thClass}>
                    Hours
                  </th>
                  <th scope="col" className={thClass}>
                    Year/term
                  </th>
                  <th scope="col" className={thClass}>
                    Type
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {courses.data.items.map((c) => (
                  <tr key={c.id} className="hover:bg-accent/50">
                    <td className={`${tdClass} whitespace-nowrap`}>
                      <button
                        type="button"
                        onClick={() => setEditing(c)}
                        className="font-medium underline-offset-4 hover:underline"
                      >
                        {c.code}
                      </button>
                    </td>
                    <td className={tdClass}>
                      {c.title}
                      {c.isActive ? null : (
                        <Badge variant="outline" className="ml-2">
                          Retired
                        </Badge>
                      )}
                    </td>
                    <td className={`${tdClass} tabular-nums`}>{c.credits}</td>
                    <td className={`${tdClass} tabular-nums`}>{hours(c)}</td>
                    <td className={tdClass}>
                      {c.yearLevel ? `${c.yearLevel}/${c.term ?? '?'}` : '—'}
                    </td>
                    <td className={tdClass}>{typeLabels[c.type]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      {total > 50 ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-muted-foreground text-sm">
            {(page - 1) * 50 + 1}–{last} of {total}
          </p>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage(page - 1)}
              disabled={page <= 1}
            >
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage(page + 1)}
              disabled={last >= total}
            >
              Next
            </Button>
          </div>
        </div>
      ) : total > 0 ? (
        <p className="text-muted-foreground text-sm">{total} course(s)</p>
      ) : null}

      <CourseDialog course={null} open={adding} onOpenChange={setAdding} />
      <CourseDialog
        course={editing}
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
      />
    </Page>
  );
}
