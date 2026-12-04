import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarCog, LoaderCircle, Plus, Settings2, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  DAY_NAMES,
  WEEK_DAYS,
  formatClock,
  roomListSchema,
  routineConflictSchema,
  routineEntrySchema,
  routineSemesterListSchema,
  routineSemesterSchema,
  routineSettingsSchema,
  saveRoutineEntryRequestSchema,
  toMinutes,
  type RoutineConflict,
  type RoutineEntry,
  type RoutinePeriod,
  type RoutineSemester,
  type RoutineSettings,
  type WeekDay,
} from '@damp/shared';
import { FormDialog } from '@/components/form-dialog';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectField } from '@/components/ui/select';
import { Page } from '@/layout/page';
import { ApiError, apiRequest, errorMessage } from '@/lib/api';
import { issuesToErrors, serverFieldErrors, type FieldErrors } from '@/lib/form-errors';
import { cn } from '@/lib/utils';
import { Loading, SemesterStatusBadge, formatDay, semesterName } from '../academics/shared';
import { ROOMS_KEY } from './rooms';

const ROUTINE_KEY = ['admin', 'routine'] as const;
const OTHER_PLACE = '__location__';

const clock = (time: string) => formatClock(toMinutes(time));

function useRoutineSettings() {
  return useQuery({
    queryKey: [...ROUTINE_KEY, 'settings'],
    queryFn: ({ signal }) =>
      apiRequest<RoutineSettings>('/admin/routine/settings', {
        schema: routineSettingsSchema,
        signal,
      }),
  });
}

// ───────────────────────────── Class periods ─────────────────────────────

function PeriodsDialog({
  settings,
  open,
  onOpenChange,
}: {
  settings: RoutineSettings;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [days, setDays] = useState<WeekDay[]>(settings.workingDays);
  const [periods, setPeriods] = useState<RoutinePeriod[]>(settings.periods);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setDays(settings.workingDays);
      setPeriods(settings.periods);
      setProblem(null);
    }
  }, [open, settings]);

  const save = useMutation({
    mutationFn: (body: RoutineSettings) =>
      apiRequest('/admin/routine/settings', { method: 'PUT', body, schema: routineSettingsSchema }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ROUTINE_KEY });
      onOpenChange(false);
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = routineSettingsSchema.safeParse({
      workingDays: WEEK_DAYS.filter((d) => days.includes(d)),
      periods,
    });
    if (!parsed.success) return setProblem(parsed.error.issues[0]?.message ?? 'Check the periods.');
    setProblem(null);
    save.mutate(parsed.data);
  }

  const update = (index: number, change: Partial<RoutinePeriod>) =>
    setPeriods((list) => list.map((p, i) => (i === index ? { ...p, ...change } : p)));

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Class periods and working days"
      description="Classes start and end on period boundaries. Classes already in the routine keep their times."
    >
      <form noValidate className="flex flex-col gap-4" onSubmit={submit}>
        <fieldset>
          <legend className="mb-2 text-sm font-medium">Working days</legend>
          <div className="flex flex-wrap gap-2">
            {WEEK_DAYS.map((day, index) => (
              <label
                key={day}
                className={cn(
                  'flex min-h-10 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm',
                  days.includes(day) && 'border-primary bg-primary/10',
                )}
              >
                <input
                  type="checkbox"
                  className="accent-primary size-4"
                  checked={days.includes(day)}
                  onChange={(event) =>
                    setDays((list) =>
                      event.target.checked ? [...list, day] : list.filter((d) => d !== day),
                    )
                  }
                />
                {DAY_NAMES[index]!.slice(0, 3)}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">Periods</legend>
          {periods.map((period, index) => (
            <div key={index} className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground w-6 text-sm tabular-nums">{index + 1}</span>
              <Input
                type="time"
                aria-label={`Period ${index + 1} start`}
                value={period.start}
                onChange={(event) => update(index, { start: event.target.value })}
                className="w-32"
              />
              <span aria-hidden>–</span>
              <Input
                type="time"
                aria-label={`Period ${index + 1} end`}
                value={period.end}
                onChange={(event) => update(index, { end: event.target.value })}
                className="w-32"
              />
              <label className="flex items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  className="accent-primary size-4"
                  checked={period.isBreak}
                  onChange={(event) => update(index, { isBreak: event.target.checked })}
                />
                Break
              </label>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Remove period ${index + 1}`}
                onClick={() => setPeriods((list) => list.filter((_, i) => i !== index))}
              >
                <X aria-hidden />
              </Button>
            </div>
          ))}
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => {
              const last = periods.at(-1);
              setPeriods((list) => [
                ...list,
                { start: last?.end ?? '09:00', end: last?.end ?? '09:45', isBreak: false },
              ]);
            }}
          >
            <Plus aria-hidden /> Add period
          </Button>
        </fieldset>
        {problem ? <Alert variant="error">{problem}</Alert> : null}
        {save.isError ? <Alert variant="error">{errorMessage(save.error)}</Alert> : null}
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
          Save
        </Button>
      </form>
    </FormDialog>
  );
}

// ───────────────────────────── Add / edit a class ─────────────────────────────

interface Draft {
  offeringId: string;
  dayOfWeek: number;
  start: string;
  end: string;
  section: string;
  place: string;
  location: string;
  allowsBatchOverlap: boolean;
  /** Chosen teachers; empty = all teachers of the course. */
  teacherIds: string[];
}

function draftFrom(entry: RoutineEntry): Draft {
  return {
    offeringId: entry.offeringId,
    dayOfWeek: entry.dayOfWeek,
    start: entry.start,
    end: entry.end,
    section: entry.section,
    place: entry.room?.id ?? (entry.location ? OTHER_PLACE : ''),
    location: entry.location ?? '',
    allowsBatchOverlap: entry.allowsBatchOverlap,
    teacherIds: entry.allTeachers ? [] : entry.teachers.map((t) => t.teacherId),
  };
}

function EntryDialog({
  data,
  settings,
  editing,
  initial,
  open,
  onOpenChange,
}: {
  data: RoutineSemester;
  settings: RoutineSettings;
  /** The class being edited, or null to add one. */
  editing: RoutineEntry | null;
  initial: Draft;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(initial);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [conflicts, setConflicts] = useState<RoutineConflict[]>([]);
  const rooms = useQuery({
    queryKey: [...ROOMS_KEY, false],
    queryFn: ({ signal }) => apiRequest('/admin/rooms', { schema: roomListSchema, signal }),
  });

  useEffect(() => {
    if (open) {
      setDraft(initial);
      setErrors({});
      setConflicts([]);
    }
  }, [open, initial]);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ROUTINE_KEY });
  const onError = (error: unknown) => {
    if (error instanceof ApiError && error.code === 'ROUTINE_CONFLICT') {
      setConflicts(routineConflictSchema.array().catch([]).parse(error.details));
      setErrors({});
    } else {
      setConflicts([]);
      setErrors(serverFieldErrors(error));
    }
  };
  const save = useMutation({
    mutationFn: (body: unknown) =>
      apiRequest<RoutineEntry>(
        editing ? `/admin/routine/entries/${editing.id}` : '/admin/routine/entries',
        {
          method: editing ? 'PUT' : 'POST',
          body,
          schema: routineEntrySchema,
        },
      ),
    onSuccess: async () => {
      await refresh();
      onOpenChange(false);
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: () => apiRequest(`/admin/routine/entries/${editing!.id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await refresh();
      onOpenChange(false);
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = saveRoutineEntryRequestSchema.safeParse({
      offeringId: draft.offeringId,
      dayOfWeek: draft.dayOfWeek,
      start: draft.start,
      end: draft.end,
      section: draft.section,
      roomId: draft.place && draft.place !== OTHER_PLACE ? draft.place : null,
      location: draft.place === OTHER_PLACE ? draft.location : null,
      allowsBatchOverlap: draft.allowsBatchOverlap,
      teacherIds: draft.teacherIds,
    });
    if (!parsed.success) {
      setConflicts([]);
      return setErrors(issuesToErrors(parsed.error));
    }
    setErrors({});
    save.mutate(parsed.data);
  }

  const teaching = settings.periods.filter((p) => !p.isBreak);
  const offering = data.offerings.find((o) => o.id === draft.offeringId);
  const sections = [...new Set(['A', 'B', ...data.semester.sections])].sort();
  const set = (change: Partial<Draft>) => setDraft((d) => ({ ...d, ...change }));
  const generalError =
    save.isError && conflicts.length === 0 && Object.keys(errors).length === 0
      ? errorMessage(save.error)
      : null;

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? `${editing.course.code} in the routine` : 'Add a class to the routine'}
      description={`${data.semester.batch.name} · ${semesterName(data.semester.code)} (${data.semester.academicSession})`}
    >
      <form noValidate className="grid gap-4 sm:grid-cols-2" onSubmit={submit}>
        <SelectField
          label="Course"
          value={draft.offeringId}
          onChange={(event) => set({ offeringId: event.target.value, teacherIds: [] })}
          error={errors.offeringId}
          className="sm:col-span-2"
        >
          <option value="" disabled>
            Choose a course
          </option>
          {data.offerings.map((o) => (
            <option key={o.id} value={o.id}>
              {o.course.code}
              {o.section ? ` (section ${o.section})` : ''} · {o.course.title}
              {o.teachers.length
                ? ` · ${o.teachers.map((t) => t.initials ?? t.fullName).join(', ')}`
                : ''}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Day"
          value={draft.dayOfWeek}
          onChange={(event) => set({ dayOfWeek: Number(event.target.value) })}
          error={errors.dayOfWeek}
        >
          {WEEK_DAYS.map((day, index) =>
            settings.workingDays.includes(day) ? (
              <option key={day} value={index}>
                {DAY_NAMES[index]}
              </option>
            ) : null,
          )}
        </SelectField>
        <SelectField
          label="For"
          value={offering?.section || draft.section}
          onChange={(event) => set({ section: event.target.value })}
          disabled={Boolean(offering?.section)}
          error={errors.section}
          hint="Labs are often split by section."
        >
          <option value="">Whole batch</option>
          {sections.map((s) => (
            <option key={s} value={s}>
              Section {s}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Starts"
          value={draft.start}
          onChange={(event) => {
            const start = event.target.value;
            const nextEnd = teaching.find((p) => toMinutes(p.end) > toMinutes(start))?.end ?? start;
            set({ start, end: toMinutes(draft.end) > toMinutes(start) ? draft.end : nextEnd });
          }}
          error={errors.start}
        >
          {teaching.map((p) => (
            <option key={p.start} value={p.start}>
              {clock(p.start)}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Ends"
          value={draft.end}
          onChange={(event) => set({ end: event.target.value })}
          error={errors.end}
        >
          {teaching
            .filter((p) => toMinutes(p.end) > toMinutes(draft.start))
            .map((p) => (
              <option key={p.end} value={p.end}>
                {clock(p.end)}
              </option>
            ))}
        </SelectField>
        <SelectField
          label="Room"
          value={draft.place}
          onChange={(event) => set({ place: event.target.value })}
          error={errors.roomId}
          className={draft.place === OTHER_PLACE ? undefined : 'sm:col-span-2'}
        >
          <option value="">No room yet</option>
          {rooms.data?.items.map((room) => (
            <option key={room.id} value={room.id}>
              {room.code}
              {room.name ? ` · ${room.name}` : ''}
            </option>
          ))}
          <option value={OTHER_PLACE}>Another department's room…</option>
        </SelectField>
        {draft.place === OTHER_PLACE ? (
          <FormField
            label="Where"
            value={draft.location}
            onChange={(event) => set({ location: event.target.value })}
            placeholder="EEE"
            error={errors.location}
          />
        ) : null}
        {offering && offering.teachers.length > 1 ? (
          <fieldset className="sm:col-span-2">
            <legend className="mb-1.5 text-sm font-medium">Taken by</legend>
            <div className="flex flex-wrap gap-2">
              {offering.teachers.map((teacher) => {
                const all = draft.teacherIds.length === 0;
                const checked = all || draft.teacherIds.includes(teacher.teacherId);
                return (
                  <label
                    key={teacher.teacherId}
                    className={cn(
                      'flex min-h-10 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm',
                      checked && 'border-primary bg-primary/10',
                    )}
                  >
                    <input
                      type="checkbox"
                      className="accent-primary size-4"
                      checked={checked}
                      onChange={(event) => {
                        const current = all
                          ? offering.teachers.map((t) => t.teacherId)
                          : draft.teacherIds;
                        const next = event.target.checked
                          ? [...current, teacher.teacherId]
                          : current.filter((id) => id !== teacher.teacherId);
                        // Nobody ticked is not allowed; everyone ticked is stored as "all".
                        if (next.length === 0) return;
                        set({ teacherIds: next.length === offering.teachers.length ? [] : next });
                      }}
                    />
                    {teacher.initials ?? teacher.fullName}
                  </label>
                );
              })}
            </div>
            <p className="text-muted-foreground mt-1.5 text-xs">
              Courses often list two teachers who split the classes. Untick whoever does not take
              this one.
            </p>
            {errors.teacherIds ? (
              <p className="text-destructive mt-1 text-xs font-medium">{errors.teacherIds}</p>
            ) : null}
          </fieldset>
        ) : null}
        <label className="flex items-start gap-2.5 text-sm sm:col-span-2">
          <input
            type="checkbox"
            className="accent-primary mt-0.5 size-4"
            checked={draft.allowsBatchOverlap}
            onChange={(event) => set({ allowsBatchOverlap: event.target.checked })}
          />
          <span>
            Elective
            <span className="text-muted-foreground block text-xs">
              May share its time with other classes of this batch (students take one of them).
            </span>
          </span>
        </label>

        {conflicts.length > 0 ? (
          <Alert variant="error" className="sm:col-span-2">
            <p className="font-medium">This class cannot go here:</p>
            <ul className="mt-1 list-disc pl-4">
              {conflicts.map((c) => (
                <li key={`${c.kind}-${c.entryId ?? c.reservationId}`}>{c.message}</li>
              ))}
            </ul>
          </Alert>
        ) : null}
        {generalError ? (
          <Alert variant="error" className="sm:col-span-2">
            {generalError}
          </Alert>
        ) : null}
        {remove.isError ? (
          <Alert variant="error" className="sm:col-span-2">
            {errorMessage(remove.error)}
          </Alert>
        ) : null}

        <div className="flex flex-col-reverse gap-2 sm:col-span-2 sm:flex-row sm:justify-between">
          {editing ? (
            <Button
              variant="outline"
              onClick={() => remove.mutate()}
              disabled={remove.isPending || save.isPending}
            >
              <Trash2 aria-hidden /> Remove from routine
            </Button>
          ) : (
            <span />
          )}
          <Button type="submit" disabled={save.isPending || remove.isPending}>
            {save.isPending ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
            {editing ? 'Save changes' : 'Add to routine'}
          </Button>
        </div>
      </form>
    </FormDialog>
  );
}

// ───────────────────────────── Weekly grid ─────────────────────────────

function WeeklyGrid({
  data,
  settings,
  onAdd,
  onEdit,
}: {
  data: RoutineSemester;
  settings: RoutineSettings;
  onAdd: (dayOfWeek: number, start: string, end: string) => void;
  onEdit: (entry: RoutineEntry) => void;
}) {
  const periods = settings.periods;
  const days = WEEK_DAYS.map((day, index) => ({ day, index })).filter(({ day }) =>
    settings.workingDays.includes(day),
  );
  const startIndex = (time: string) => periods.findIndex((p) => p.start === time);
  const endIndex = (time: string) => periods.findIndex((p) => p.end === time);
  const offPattern = data.entries.filter(
    (e) => startIndex(e.start) === -1 || endIndex(e.end) === -1,
  );
  const columns = `6.5rem repeat(${periods.length}, minmax(6.5rem, 1fr))`;

  return (
    <div className="flex flex-col gap-3">
      <div className="overflow-x-auto rounded-lg border">
        <div className="min-w-max">
          <div
            className="bg-muted/50 text-muted-foreground grid border-b text-xs"
            style={{ gridTemplateColumns: columns }}
          >
            <div className="px-2 py-2 font-medium">Day</div>
            {periods.map((p) => (
              <div key={p.start} className="border-l px-2 py-2 font-medium">
                {clock(p.start)}
                <span className="block font-normal">
                  {p.isBreak ? 'Break' : `to ${clock(p.end)}`}
                </span>
              </div>
            ))}
          </div>
          {days.map(({ day, index }) => {
            const entries = data.entries
              .filter(
                (e) =>
                  e.dayOfWeek === index && startIndex(e.start) !== -1 && endIndex(e.end) !== -1,
              )
              .sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
            // Overlapping classes (sections, electives) go on separate lines.
            const laneEnds: number[] = [];
            const placed = entries.map((entry) => {
              let lane = laneEnds.findIndex((end) => end <= toMinutes(entry.start));
              if (lane === -1) lane = laneEnds.length;
              laneEnds[lane] = toMinutes(entry.end);
              return { entry, lane };
            });
            const lanes = Math.max(1, laneEnds.length);
            return (
              <div
                key={day}
                className="grid border-b last:border-b-0"
                style={{
                  gridTemplateColumns: columns,
                  gridTemplateRows: `repeat(${lanes}, minmax(4.25rem, auto))`,
                }}
              >
                <div
                  className="bg-muted/30 flex items-center px-2 text-sm font-medium"
                  style={{ gridColumn: 1, gridRow: `1 / span ${lanes}` }}
                >
                  {DAY_NAMES[index]}
                </div>
                {periods.map((p, column) =>
                  p.isBreak ? (
                    <div
                      key={p.start}
                      className="bg-muted/40 border-l"
                      style={{ gridColumn: column + 2, gridRow: `1 / span ${lanes}` }}
                      aria-hidden
                    />
                  ) : (
                    <button
                      key={p.start}
                      type="button"
                      onClick={() => onAdd(index, p.start, p.end)}
                      className="text-muted-foreground/0 hover:text-muted-foreground hover:bg-accent/40 focus-visible:text-muted-foreground focus-visible:ring-ring/50 flex items-center justify-center border-l outline-none focus-visible:ring-[3px] focus-visible:ring-inset"
                      style={{ gridColumn: column + 2, gridRow: `1 / span ${lanes}` }}
                      aria-label={`Add a class on ${DAY_NAMES[index]} at ${clock(p.start)}`}
                    >
                      <Plus className="size-4" aria-hidden />
                    </button>
                  ),
                )}
                {placed.map(({ entry, lane }) => {
                  const first = startIndex(entry.start);
                  const span = endIndex(entry.end) - first + 1;
                  const isLab = entry.course.type === 'LAB';
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => onEdit(entry)}
                      className={cn(
                        'focus-visible:ring-ring/50 relative z-10 m-1 flex flex-col items-start gap-0.5 rounded-md border px-2 py-1.5 text-left text-xs shadow-xs outline-none focus-visible:ring-[3px]',
                        isLab
                          ? 'border-success/40 bg-success/10'
                          : 'border-primary/30 bg-primary/10',
                      )}
                      style={{ gridColumn: `${first + 2} / span ${span}`, gridRow: lane + 1 }}
                    >
                      <span className="font-semibold">
                        {entry.course.code}
                        {entry.section ? ` · ${entry.section}` : ''}
                      </span>
                      <span className="text-muted-foreground">
                        {entry.room ? entry.room.code : (entry.location ?? 'No room')} ·{' '}
                        {entry.teachers.map((t) => t.initials ?? t.fullName).join(', ') ||
                          'No teacher'}
                      </span>
                      {entry.allowsBatchOverlap ? (
                        <span className="text-muted-foreground">Elective</span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
      {offPattern.length > 0 ? (
        <Alert>
          {offPattern.length} class(es) do not match the current periods and are not shown in the
          grid:{' '}
          {offPattern.map((e, i) => (
            <span key={e.id}>
              {i > 0 ? ', ' : ''}
              <button type="button" className="underline" onClick={() => onEdit(e)}>
                {e.course.code} {DAY_NAMES[e.dayOfWeek]} {clock(e.start)}
              </button>
            </span>
          ))}
          .
        </Alert>
      ) : null}
    </div>
  );
}

// ───────────────────────────── Page ─────────────────────────────

function Coverage({ data }: { data: RoutineSemester }) {
  return (
    <ul className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
      {data.offerings.map((o) => {
        const placed = Object.entries(o.placedPeriods);
        const expected = o.course.weeklyPeriods;
        const label =
          placed.length === 0
            ? 'not placed'
            : placed
                .sort(([a], [b]) => a.localeCompare(b))
                .map(
                  ([section, count]) =>
                    `${section ? `${section}: ` : ''}${count}${expected ? `/${expected}` : ''}`,
                )
                .join(' · ');
        const short =
          placed.length === 0 ||
          (expected !== null && placed.some(([, count]) => count < expected));
        return (
          <li key={o.id} className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate">
              <span className="font-medium">{o.course.code}</span>{' '}
              <span className="text-muted-foreground">{o.course.title}</span>
            </span>
            <span
              className={cn(
                'shrink-0 tabular-nums',
                short ? 'text-warning' : 'text-muted-foreground',
              )}
            >
              {label}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function RoutineBuilderPage() {
  const [params, setParams] = useSearchParams();
  const [periodsOpen, setPeriodsOpen] = useState(false);
  const [dialog, setDialog] = useState<{ editing: RoutineEntry | null; initial: Draft } | null>(
    null,
  );

  const settings = useRoutineSettings();
  const semesters = useQuery({
    queryKey: [...ROUTINE_KEY, 'semesters'],
    queryFn: ({ signal }) =>
      apiRequest('/admin/routine/semesters', { schema: routineSemesterListSchema, signal }),
  });
  const selected = params.get('semester') ?? semesters.data?.items[0]?.id ?? '';
  const routine = useQuery({
    queryKey: [...ROUTINE_KEY, 'semester', selected],
    queryFn: ({ signal }) =>
      apiRequest<RoutineSemester>(`/admin/routine/semesters/${selected}`, {
        schema: routineSemesterSchema,
        signal,
      }),
    enabled: Boolean(selected),
  });

  const home = semesters.data?.homeDepartmentCode;
  const grouped = useMemo(() => {
    const items = semesters.data?.items ?? [];
    return [
      {
        label: `${home ?? 'Home'} batches`,
        items: items.filter((s) => s.batch.departmentCode === home),
      },
      {
        label: 'Courses taught to other departments',
        items: items.filter((s) => s.batch.departmentCode !== home),
      },
    ].filter((g) => g.items.length > 0);
  }, [semesters.data, home]);

  const data = routine.data;
  const openAdd = (dayOfWeek: number, start: string, end: string) =>
    setDialog({
      editing: null,
      initial: {
        offeringId: data?.offerings[0]?.id ?? '',
        dayOfWeek,
        start,
        end,
        section: '',
        place: '',
        location: '',
        allowsBatchOverlap: false,
        teacherIds: [],
      },
    });
  const firstDay = WEEK_DAYS.findIndex((d) => settings.data?.workingDays.includes(d));
  const firstPeriod = settings.data?.periods.find((p) => !p.isBreak);

  return (
    <Page
      title="Routine builder"
      description="Build each semester's weekly routine. Rooms, teachers and students can never be double-booked."
      width="wide"
      actions={
        <>
          <Link
            to="/admin/rooms"
            className="border-input hover:bg-accent inline-flex h-10 items-center gap-2 rounded-md border px-4 text-sm font-medium"
          >
            Rooms
          </Link>
          <Button variant="outline" onClick={() => setPeriodsOpen(true)} disabled={!settings.data}>
            <Settings2 aria-hidden /> Periods & days
          </Button>
        </>
      }
    >
      {semesters.isPending || settings.isPending ? <Loading /> : null}
      {semesters.isError ? <Alert variant="error">{errorMessage(semesters.error)}</Alert> : null}
      {semesters.data?.items.length === 0 ? (
        <Card>
          <CardContent className="text-muted-foreground flex flex-col items-center gap-2 py-12 text-center text-sm">
            <CalendarCog className="size-8" aria-hidden />
            <p>There is no upcoming or running semester to build a routine for.</p>
            <Link to="/admin/academics" className="text-primary underline">
              Set up batches and semesters
            </Link>
          </CardContent>
        </Card>
      ) : null}

      {semesters.data && semesters.data.items.length > 0 ? (
        <div className="max-w-md">
          <Select
            aria-label="Semester"
            value={selected}
            onChange={(event) => setParams({ semester: event.target.value }, { replace: true })}
          >
            {grouped.map((group) => (
              <optgroup key={group.label} label={group.label}>
                {group.items.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.batch.name} · {semesterName(s.code)} ({s.academicSession}) · {s.entryCount}{' '}
                    class(es)
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        </div>
      ) : null}

      {routine.isPending && selected ? <Loading /> : null}
      {routine.isError ? <Alert variant="error">{errorMessage(routine.error)}</Alert> : null}

      {data && settings.data ? (
        <>
          <Card>
            <CardHeader className="flex-row flex-wrap items-start justify-between gap-4">
              <div className="flex flex-col gap-1.5">
                <CardTitle className="flex flex-wrap items-center gap-2">
                  {data.semester.batch.name} · {semesterName(data.semester.code)} (
                  {data.semester.academicSession})
                  <SemesterStatusBadge status={data.semester.status} />
                </CardTitle>
                <CardDescription>
                  {data.semester.startDate
                    ? `${formatDay(data.semester.startDate)} – ${formatDay(data.semester.endDate)} · ${data.sessions.upcoming} upcoming dated class(es)${data.sessions.nextDate ? `, next on ${formatDay(data.sessions.nextDate)}` : ''}`
                    : 'No dates yet: the weekly routine is saved, and dated classes are created once the semester has dates.'}{' '}
                  <Link
                    to={`/admin/academics/semesters/${data.semester.id}`}
                    className="text-primary underline"
                  >
                    Semester details
                  </Link>
                </CardDescription>
              </div>
              <Button
                onClick={() =>
                  openAdd(
                    Math.max(firstDay, 0),
                    firstPeriod?.start ?? '09:00',
                    firstPeriod?.end ?? '09:45',
                  )
                }
                disabled={data.offerings.length === 0}
              >
                <Plus aria-hidden /> Add class
              </Button>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {data.offerings.length === 0 ? (
                <Alert>
                  This semester has no courses yet.{' '}
                  <Link to={`/admin/academics/semesters/${data.semester.id}`} className="underline">
                    Add its courses first
                  </Link>
                  .
                </Alert>
              ) : (
                <WeeklyGrid
                  data={data}
                  settings={settings.data}
                  onAdd={openAdd}
                  onEdit={(entry) => setDialog({ editing: entry, initial: draftFrom(entry) })}
                />
              )}
              <p className="text-muted-foreground flex flex-wrap gap-3 text-xs">
                <span className="flex items-center gap-1.5">
                  <span className="border-primary/30 bg-primary/10 size-3 rounded-sm border" />{' '}
                  Theory
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="border-success/40 bg-success/10 size-3 rounded-sm border" /> Lab
                </span>
                <span>Click an empty slot to add a class, or a class to change it.</span>
              </p>
            </CardContent>
          </Card>

          {data.offerings.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle>Periods placed per week</CardTitle>
                <CardDescription>
                  Compared with the course hours (3+0 means 3 periods). Split classes are counted
                  per section.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Coverage data={data} />
              </CardContent>
            </Card>
          ) : null}

          {dialog ? (
            <EntryDialog
              data={data}
              settings={settings.data}
              editing={dialog.editing}
              initial={dialog.initial}
              open={dialog !== null}
              onOpenChange={(open) => {
                if (!open) setDialog(null);
              }}
            />
          ) : null}
        </>
      ) : null}

      {settings.data ? (
        <PeriodsDialog settings={settings.data} open={periodsOpen} onOpenChange={setPeriodsOpen} />
      ) : null}
      {data?.entries.some((e) => e.room === null && !e.location) ? (
        <Badge variant="warning">Some classes have no room yet</Badge>
      ) : null}
    </Page>
  );
}
