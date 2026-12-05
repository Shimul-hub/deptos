import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CalendarX2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import {
  DAY_NAMES,
  WEEK_DAYS,
  addDays,
  dayOfWeek,
  departmentRoutineSchema,
  myRoutineSchema,
  toMinutes,
  weekStart,
  type ClassSession,
  type MyRoutine,
  type RoutineEntry,
} from '@damp/shared';
import { useAuth } from '@/auth/auth-context';
import { Alert } from '@/components/ui/alert';
import { Select } from '@/components/ui/select';
import { Page } from '@/layout/page';
import { apiRequest, errorMessage } from '@/lib/api';
import { Loading } from '../admin/academics/shared';
import {
  DateNav,
  SessionCard,
  Segmented,
  TimeGrid,
  clock,
  dayShort,
  dayTitle,
  isWorkingDate,
  placeOf,
  semesterName,
  teachersOf,
  timingOf,
  useDepartmentNow,
  workingDates,
} from './schedule-ui';

type View = 'today' | 'tomorrow' | 'day' | 'week' | 'department';

function useMyRoutine(from: string, to: string) {
  return useQuery({
    queryKey: ['routine', 'me', from, to],
    queryFn: ({ signal }) =>
      apiRequest<MyRoutine>(`/routine/me?from=${from}&to=${to}`, {
        schema: myRoutineSchema,
        signal,
      }),
    placeholderData: keepPreviousData,
  });
}

function EmptyDay({ children }: { children: ReactNode }) {
  return (
    <div className="text-muted-foreground flex flex-col items-center gap-2 rounded-lg border border-dashed py-10 text-center text-sm">
      <CalendarX2 className="size-6" aria-hidden />
      {children}
    </div>
  );
}

function SectionNote({ data }: { data: MyRoutine }) {
  if (data.viewer !== 'STUDENT' || data.section) return null;
  const hasSections = data.weekly.some((e) => e.section !== '');
  if (!hasSections) return null;
  return (
    <Alert>
      Your section is not on record, so classes of every section are shown. Ask the department
      office to set it.
    </Alert>
  );
}

function UndatedNote({ data }: { data: MyRoutine }) {
  const undated = data.semesters.filter((s) => !s.startDate || !s.endDate);
  if (undated.length === 0) return null;
  return (
    <Alert>
      {undated.map((s) => `${s.batchName} ${semesterName(s.code)}`).join(', ')}{' '}
      {undated.length === 1 ? 'has' : 'have'} no start and end dates yet, so{' '}
      {undated.length === 1 ? 'its' : 'their'} classes do not appear on dates. The weekly routine is
      under “Week”.
    </Alert>
  );
}

// ───────────────────────────── Today / tomorrow ─────────────────────────────

function DayView({
  which,
  date,
  onDate,
}: {
  which: 'today' | 'tomorrow' | 'day';
  /** For "day": the date shown. */
  date?: string;
  onDate?: (date: string) => void;
}) {
  const now = useDepartmentNow();
  const today = now.date;
  const target = which === 'today' ? today : which === 'tomorrow' ? addDays(today, 1) : date!;
  const routine = useMyRoutine(target, addDays(target, 13));
  const when =
    target === today ? 'today' : target === addDays(today, 1) ? 'tomorrow' : 'on this day';

  if (routine.isPending) return <Loading />;
  if (routine.isError) return <Alert variant="error">{errorMessage(routine.error)}</Alert>;
  const data = routine.data;

  const onDay = (date: string) => data.sessions.filter((s) => s.date === date);
  const sessions = onDay(target);
  const timing = target === today ? timingOf(sessions, now.minute) : undefined;
  const nextDate = [...new Set(data.sessions.map((s) => s.date))]
    .sort()
    .find((date) => date > target);
  const isWorkingDay = isWorkingDate(target, data.workingDays);
  const left = timing ? [...timing.values()].filter((t) => t !== 'done').length : 0;

  return (
    <div className="flex flex-col gap-4">
      <SectionNote data={data} />
      <UndatedNote data={data} />
      {which === 'day' && onDate ? (
        <DateNav
          label={dayTitle(target)}
          onPrevious={() => onDate(addDays(target, -1))}
          onNext={() => onDate(addDays(target, 1))}
          onToday={() => onDate(today)}
          previousLabel="Previous day"
          nextLabel="Next day"
        />
      ) : null}
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">{dayTitle(target)}</h2>
        {sessions.length > 0 ? (
          <span className="text-muted-foreground text-sm">
            {sessions.length} class{sessions.length === 1 ? '' : 'es'}
            {timing && left < sessions.length ? `, ${left} still to come` : ''}
          </span>
        ) : null}
      </div>
      {sessions.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {sessions.map((session) => (
            <SessionCard
              key={session.id}
              session={session}
              timing={timing?.get(session.id)}
              showBatch={data.viewer === 'TEACHER'}
            />
          ))}
        </ul>
      ) : (
        <EmptyDay>
          {isWorkingDay
            ? `No classes ${when}.`
            : `No classes ${when}: ${DAY_NAMES[dayOfWeek(target)]} is not a working day.`}
        </EmptyDay>
      )}
      {sessions.length === 0 && nextDate ? (
        <section className="flex flex-col gap-2">
          <h3 className="font-medium">Next classes: {dayTitle(nextDate)}</h3>
          <ul className="flex flex-col gap-2">
            {onDay(nextDate).map((session) => (
              <SessionCard
                key={session.id}
                session={session}
                showBatch={data.viewer === 'TEACHER'}
              />
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

// ───────────────────────────── Week ─────────────────────────────

function cellOf(showBatch: boolean) {
  return function Cell(s: ClassSession) {
    return (
      <>
        <span className="font-semibold">
          {s.course.code}
          {s.section ? ` · ${s.section}` : ''}
        </span>
        <span className="text-muted-foreground">
          {placeOf(s)}
          {showBatch ? ` · ${s.semester.batchName}` : teachersOf(s) ? ` · ${teachersOf(s)}` : ''}
        </span>
      </>
    );
  };
}

/** The standing weekly routine, shown when there are no dated classes. */
function WeeklyPattern({
  entries,
  workingDays,
}: {
  entries: RoutineEntry[];
  workingDays: string[];
}) {
  const days = WEEK_DAYS.flatMap((name, index) => (workingDays.includes(name) ? [index] : []));
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {days.map((day) => {
        const list = entries
          .filter((e) => e.dayOfWeek === day)
          .sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
        return (
          <section key={day} className="flex flex-col gap-2">
            <h3 className="font-medium">{DAY_NAMES[day]}</h3>
            {list.length === 0 ? (
              <p className="text-muted-foreground text-sm">No classes.</p>
            ) : (
              <ul className="flex flex-col gap-1.5 text-sm">
                {list.map((e) => (
                  <li key={e.id} className="rounded-md border px-2.5 py-1.5">
                    <span className="tabular-nums">
                      {clock(e.start)}–{clock(e.end)}
                    </span>{' '}
                    <span className="font-medium">{e.course.code}</span>
                    {e.section ? ` · ${e.section}` : ''}
                    <span className="text-muted-foreground">
                      {' '}
                      · {e.room?.code ?? e.location ?? 'No room'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

function WeekView({ week, onWeek }: { week: string; onWeek: (week: string) => void }) {
  const now = useDepartmentNow();
  const routine = useMyRoutine(week, addDays(week, 6));

  const nav = (
    <DateNav
      label={`${dayShort(week)} – ${dayShort(addDays(week, 6))}`}
      onPrevious={() => onWeek(addDays(week, -7))}
      onNext={() => onWeek(addDays(week, 7))}
      onToday={() => onWeek(weekStart(now.date))}
      previousLabel="Previous week"
      nextLabel="Next week"
    />
  );
  if (routine.isPending) return <Loading />;
  if (routine.isError) return <Alert variant="error">{errorMessage(routine.error)}</Alert>;
  const data = routine.data;
  const dates = workingDates(week, data.workingDays);
  const showBatch = data.viewer === 'TEACHER';
  // Dated classes are made from the day a routine is entered onwards, never backwards.
  const unrecorded = dates.filter(
    (date) =>
      date < now.date &&
      !data.sessions.some((s) => s.date === date) &&
      data.weekly.some((e) => e.dayOfWeek === dayOfWeek(date)),
  );

  return (
    <div className="flex flex-col gap-4">
      {nav}
      <SectionNote data={data} />
      {unrecorded.length > 0 && data.sessions.length > 0 ? (
        <p className="text-muted-foreground text-sm">
          {unrecorded.map((date) => DAY_NAMES[dayOfWeek(date)]).join(', ')}{' '}
          {unrecorded.length === 1 ? 'has' : 'have'} no recorded classes: the routine was entered
          after {unrecorded.length === 1 ? 'that day' : 'those days'}.
        </p>
      ) : null}
      {data.sessions.length === 0 && data.weekly.length > 0 ? (
        <>
          <Alert>No classes are dated in this week. This is the weekly routine.</Alert>
          <WeeklyPattern entries={data.weekly} workingDays={data.workingDays} />
        </>
      ) : (
        <>
          <div className="hidden md:block">
            <TimeGrid
              periods={data.periods}
              rowHeader="Day"
              rows={dates.map((date) => ({
                key: date,
                label: (
                  <>
                    {DAY_NAMES[dayOfWeek(date)]}
                    <span className="text-muted-foreground text-xs font-normal">
                      {dayShort(date).replace(/^\w+,? /, '')}
                    </span>
                  </>
                ),
                highlight: date === now.date,
                sessions: data.sessions.filter((s) => s.date === date),
              }))}
              cellLabel={cellOf(showBatch)}
              markMinute={null}
            />
          </div>
          <div className="flex flex-col gap-5 md:hidden">
            {dates.map((date) => {
              const sessions = data.sessions.filter((s) => s.date === date);
              return (
                <section key={date} className="flex flex-col gap-2">
                  <h3 className="font-medium">
                    {dayTitle(date)}
                    {date === now.date ? ' (today)' : ''}
                  </h3>
                  {sessions.length === 0 ? (
                    <p className="text-muted-foreground text-sm">No classes.</p>
                  ) : (
                    <ul className="flex flex-col gap-2">
                      {sessions.map((s) => (
                        <SessionCard key={s.id} session={s} showBatch={showBatch} />
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

// ───────────────────────────── Department ─────────────────────────────

function DepartmentView({
  date,
  batchId,
  onChange,
}: {
  date: string;
  batchId: string | null;
  onChange: (next: { date?: string; batch?: string | null }) => void;
}) {
  const now = useDepartmentNow();
  const from = batchId ? weekStart(date) : date;
  const to = batchId ? addDays(from, 6) : date;
  const routine = useQuery({
    queryKey: ['routine', 'department', from, to, batchId],
    queryFn: ({ signal }) =>
      apiRequest(
        `/routine/department?from=${from}&to=${to}${batchId ? `&batchId=${batchId}` : ''}`,
        { schema: departmentRoutineSchema, signal },
      ),
    placeholderData: keepPreviousData,
  });
  // The batch list comes from the whole-department view of the day.
  const all = useQuery({
    queryKey: ['routine', 'department', date, date, null],
    queryFn: ({ signal }) =>
      apiRequest(`/routine/department?from=${date}&to=${date}`, {
        schema: departmentRoutineSchema,
        signal,
      }),
    enabled: batchId !== null,
    placeholderData: keepPreviousData,
  });
  const batchList = (batchId ? all.data : routine.data)?.semesters ?? [];
  const home = routine.data?.homeDepartmentCode;

  const picker = (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-muted-foreground">Show</span>
      <Select
        value={batchId ?? ''}
        onChange={(event) => onChange({ batch: event.target.value || null })}
        className="h-10 w-56"
      >
        <option value="">All batches, one day</option>
        {batchList.map((s) => (
          <option key={s.id} value={s.batchId}>
            {s.batchName} {semesterName(s.code)}, week
          </option>
        ))}
      </Select>
    </label>
  );

  const nav = batchId ? (
    <DateNav
      label={`${dayShort(from)} – ${dayShort(to)}`}
      onPrevious={() => onChange({ date: addDays(date, -7) })}
      onNext={() => onChange({ date: addDays(date, 7) })}
      onToday={() => onChange({ date: now.date })}
      previousLabel="Previous week"
      nextLabel="Next week"
    />
  ) : (
    <DateNav
      label={dayTitle(date)}
      onPrevious={() => onChange({ date: addDays(date, -1) })}
      onNext={() => onChange({ date: addDays(date, 1) })}
      onToday={() => onChange({ date: now.date })}
      previousLabel="Previous day"
      nextLabel="Next day"
    />
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {nav}
        {picker}
      </div>
      {routine.isPending ? <Loading /> : null}
      {routine.isError ? <Alert variant="error">{errorMessage(routine.error)}</Alert> : null}
      {routine.data ? (
        batchId ? (
          <TimeGrid
            periods={routine.data.periods}
            rowHeader="Day"
            rows={workingDates(from, routine.data.workingDays).map((day) => ({
              key: day,
              label: (
                <>
                  {DAY_NAMES[dayOfWeek(day)]}
                  <span className="text-muted-foreground text-xs font-normal">
                    {dayShort(day).replace(/^\w+,? /, '')}
                  </span>
                </>
              ),
              highlight: day === now.date,
              sessions: routine.data.sessions.filter((s) => s.date === day),
            }))}
            cellLabel={cellOf(false)}
          />
        ) : (
          (() => {
            const rows = routine.data.semesters
              .map((s) => ({
                key: s.id,
                semester: s,
                sessions: routine.data.sessions.filter((x) => x.semester.id === s.id),
              }))
              // Other departments' batches only when they have a class that day.
              .filter((row) => row.semester.departmentCode === home || row.sessions.length > 0);
            if (routine.data.sessions.length === 0) {
              const working = isWorkingDate(date, routine.data.workingDays);
              return (
                <EmptyDay>
                  {working
                    ? 'No classes on this day.'
                    : `${DAY_NAMES[dayOfWeek(date)]} is not a working day.`}
                </EmptyDay>
              );
            }
            return (
              <TimeGrid
                periods={routine.data.periods}
                rowHeader="Batch"
                markMinute={date === now.date ? now.minute : null}
                rows={rows.map(({ key, semester, sessions }) => ({
                  key,
                  label: (
                    <>
                      {semester.batchName}
                      <span className="text-muted-foreground text-xs font-normal">
                        {semesterName(semester.code)}
                      </span>
                    </>
                  ),
                  sessions,
                }))}
                cellLabel={(s) => (
                  <>
                    <span className="font-semibold">
                      {s.course.code}
                      {s.section ? ` · ${s.section}` : ''}
                    </span>
                    <span className="text-muted-foreground">
                      {placeOf(s)}
                      {teachersOf(s) ? ` · ${teachersOf(s)}` : ''}
                    </span>
                  </>
                )}
              />
            );
          })()
        )
      ) : null}
    </div>
  );
}

// ───────────────────────────── Page ─────────────────────────────

export function RoutinePage() {
  const { user } = useAuth();
  const now = useDepartmentNow();
  const [params, setParams] = useSearchParams();
  const hasOwn = user !== null && (user.student !== null || user.teacher !== null);
  const seesDepartment = user !== null && (user.roles.includes('ADMIN') || user.teacher !== null);

  const options: { value: View; label: string }[] = [
    ...(hasOwn
      ? ([
          { value: 'today', label: 'Today' },
          { value: 'tomorrow', label: 'Tomorrow' },
          { value: 'week', label: 'Week' },
        ] as const)
      : []),
    ...(seesDepartment ? ([{ value: 'department', label: 'Department' }] as const) : []),
  ];
  const requested = params.get('view') as View | null;
  // "day" (one dated day, e.g. from the 11 PM message) is reached by link, not a tab.
  const view: View =
    requested === 'day' && params.get('date') && options.some((o) => o.value === 'today')
      ? 'day'
      : requested && options.some((o) => o.value === requested)
        ? requested
        : (options[0]?.value ?? 'today');
  const date = params.get('date') ?? now.date;

  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    setParams(next, { replace: true });
  };

  return (
    <Page
      title="Routine"
      width="wide"
      description={
        user?.teacher
          ? 'The classes you take, with rooms and batches.'
          : user?.student
            ? 'Your classes, with rooms and teachers.'
            : 'Classes of every batch in the department.'
      }
    >
      {options.length > 1 ? (
        <Segmented
          label="Routine view"
          value={
            (view === 'day'
              ? date === now.date
                ? 'today'
                : date === addDays(now.date, 1)
                  ? 'tomorrow'
                  : 'day'
              : view) as (typeof options)[number]['value']
          }
          options={options}
          onChange={(value) => update({ view: value, date: null, batch: null })}
        />
      ) : null}
      {view === 'today' || view === 'tomorrow' ? <DayView which={view} /> : null}
      {view === 'day' ? (
        <DayView which="day" date={date} onDate={(day) => update({ view: 'day', date: day })} />
      ) : null}
      {view === 'week' ? (
        <WeekView week={weekStart(date)} onWeek={(week) => update({ date: week })} />
      ) : null}
      {view === 'department' ? (
        <DepartmentView
          date={date}
          batchId={params.get('batch')}
          onChange={(changes) =>
            update({
              ...(changes.date !== undefined ? { date: changes.date } : {}),
              ...(changes.batch !== undefined ? { batch: changes.batch } : {}),
            })
          }
        />
      ) : null}
    </Page>
  );
}
