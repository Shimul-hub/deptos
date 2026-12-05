// Pieces shared by the routine and room pages: times, days, class cards and
// a read-only grid of rows (days, batches or rooms) against the day's periods.
import { ChevronLeft, ChevronRight, MapPin } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import {
  RESERVATION_PURPOSE_LABELS,
  WEEK_DAYS,
  addDays,
  dayOfWeek,
  departmentNow,
  formatClock,
  toMinutes,
  type ClassSession,
  type Reservation,
  type RoutinePeriod,
} from '@damp/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** "13:45" → "1:45 PM". */
export const clock = (time: string) => formatClock(toMinutes(time));

const longDay = new Intl.DateTimeFormat(undefined, {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});
const shortDay = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

/** "2026-11-12" → "Thursday, 12 November" (a calendar day, no time-zone shift). */
export const dayTitle = (date: string) => longDay.format(new Date(`${date}T00:00:00Z`));
/** "2026-11-12" → "Thu, 12 Nov". */
export const dayShort = (date: string) => shortDay.format(new Date(`${date}T00:00:00Z`));

/** "3-2" → "3/2", the way the department writes semesters. */
export const semesterName = (code: string) => code.replace('-', '/');

/** "CSE 2022 3/2" */
export const batchSemester = (s: ClassSession['semester']) =>
  `${s.batchName} ${semesterName(s.code)}`;

/** "303" → "Room 303"; "Gallery 2" stays as it is. */
export const roomLabel = (room: { code: string }) =>
  /^\d/.test(room.code) ? `Room ${room.code}` : room.code;

export const placeOf = (s: Pick<ClassSession, 'room' | 'location'>) =>
  s.room ? s.room.code : (s.location ?? 'No room');

export const teachersOf = (s: Pick<ClassSession, 'teachers'>) =>
  s.teachers.map((t) => t.initials ?? t.fullName).join(', ');

/** The department's date and minute, refreshed every 30 seconds. */
export function useDepartmentNow() {
  const [now, setNow] = useState(() => departmentNow());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(departmentNow()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

export type SessionTiming = 'done' | 'now' | 'next' | 'later';

/** Where each class of a day stands against the clock (only meaningful for today). */
export function timingOf(sessions: ClassSession[], minute: number): Map<string, SessionTiming> {
  const timing = new Map<string, SessionTiming>();
  let nextGiven = false;
  for (const s of [...sessions].sort((a, b) => toMinutes(a.start) - toMinutes(b.start))) {
    if (s.status === 'CANCELLED') continue;
    if (toMinutes(s.end) <= minute) timing.set(s.id, 'done');
    else if (toMinutes(s.start) <= minute) timing.set(s.id, 'now');
    else if (!nextGiven) {
      timing.set(s.id, 'next');
      nextGiven = true;
    } else timing.set(s.id, 'later');
  }
  return timing;
}

const isLab = (s: Pick<ClassSession, 'course'>) => s.course.type === 'LAB';

/** "Moved from Sunday 9:00 AM, Room 603" / "Cancelled: reason", when a class was changed. */
export function ChangeNote({ session }: { session: ClassSession }) {
  const change = session.lastChange;
  if (session.status === 'CANCELLED') {
    return (
      <p className="text-destructive text-sm">
        Cancelled{change?.reason ? `: ${change.reason}` : '.'}
      </p>
    );
  }
  if (!session.original) return null;
  const o = session.original;
  const sameDay = o.date === session.date;
  return (
    <p className="text-warning text-sm">
      Moved from {sameDay ? '' : `${dayShort(o.date)}, `}
      {clock(o.start)}
      {o.room ? `, ${roomLabel(o.room)}` : o.location ? `, ${o.location}` : ''}
      {change?.kind === 'MOVED' && change.reason ? ` — ${change.reason}` : ''}
    </p>
  );
}

/** One class in a day list. */
export function SessionCard({
  session,
  timing,
  showBatch = false,
}: {
  session: ClassSession;
  timing?: SessionTiming;
  showBatch?: boolean;
}) {
  const cancelled = session.status === 'CANCELLED';
  return (
    <li
      className={cn(
        'flex gap-3 rounded-lg border p-3',
        timing === 'now' && 'border-primary ring-primary/30 ring-2',
        (timing === 'done' || cancelled) && 'opacity-60',
      )}
    >
      <div className="w-20 shrink-0 text-sm tabular-nums">
        <div className="font-semibold">{clock(session.start)}</div>
        <div className="text-muted-foreground">{clock(session.end)}</div>
      </div>
      <div
        className={cn('w-1 shrink-0 rounded-full', isLab(session) ? 'bg-success' : 'bg-primary')}
        aria-hidden
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={cn('font-semibold', cancelled && 'line-through')}>
            {session.course.code}
          </span>
          {session.section ? <Badge variant="outline">Section {session.section}</Badge> : null}
          {isLab(session) ? <Badge variant="success">Lab</Badge> : null}
          {timing === 'now' ? <Badge>Now</Badge> : null}
          {timing === 'next' ? <Badge variant="secondary">Next</Badge> : null}
          {cancelled ? <Badge variant="destructive">Cancelled</Badge> : null}
          {session.isModified && !cancelled ? <Badge variant="warning">Changed</Badge> : null}
        </div>
        <div className="text-muted-foreground truncate text-sm">{session.course.title}</div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span className="flex items-center gap-1">
            <MapPin className="text-muted-foreground size-3.5" aria-hidden />
            {session.room ? roomLabel(session.room) : (session.location ?? 'No room')}
          </span>
          {session.teachers.length > 0 ? (
            <span className="text-muted-foreground">{teachersOf(session)}</span>
          ) : null}
          {showBatch ? (
            <span className="text-muted-foreground">{batchSemester(session.semester)}</span>
          ) : null}
        </div>
        <ChangeNote session={session} />
        <div>
          <Link
            to={`/routine/sessions/${session.id}`}
            className="text-primary text-xs font-medium underline-offset-4 hover:underline"
          >
            {session.canChange
              ? cancelled
                ? 'Details · restore'
                : 'Details · move or cancel'
              : 'Details'}
          </Link>
        </div>
      </div>
    </li>
  );
}

/** Previous / today / next buttons around a label. */
export function DateNav({
  label,
  onPrevious,
  onNext,
  onToday,
  previousLabel,
  nextLabel,
}: {
  label: ReactNode;
  onPrevious: () => void;
  onNext: () => void;
  onToday?: () => void;
  previousLabel: string;
  nextLabel: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="outline" size="icon" onClick={onPrevious} aria-label={previousLabel}>
        <ChevronLeft aria-hidden />
      </Button>
      <Button variant="outline" size="icon" onClick={onNext} aria-label={nextLabel}>
        <ChevronRight aria-hidden />
      </Button>
      {onToday ? (
        <Button variant="outline" onClick={onToday}>
          Today
        </Button>
      ) : null}
      <span className="font-medium">{label}</span>
    </div>
  );
}

/** A row of mutually exclusive choices (Today / Tomorrow / Week). */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="bg-muted inline-flex rounded-lg p-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="tab"
          aria-selected={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            'focus-visible:ring-ring/50 rounded-md px-3 py-1.5 text-sm font-medium outline-none focus-visible:ring-[3px]',
            value === option.value
              ? 'bg-background shadow-xs'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Whether classes are held on a date. */
export const isWorkingDate = (date: string, workingDays: readonly string[]) =>
  workingDays.includes(WEEK_DAYS[dayOfWeek(date)]!);

/** The dates of a week that are working days. */
export function workingDates(from: string, workingDays: readonly string[]) {
  return Array.from({ length: 7 }, (_, i) => addDays(from, i)).filter((date) =>
    isWorkingDate(date, workingDays),
  );
}

// ───────────────────────────── Time grid ─────────────────────────────

export interface GridRow {
  key: string;
  label: ReactNode;
  sessions: ClassSession[];
  /** Rooms held for exams, events or extra classes. */
  reservations?: Reservation[];
  /** Shade the row (e.g. today). */
  highlight?: boolean;
}

/** Columns a class covers: from the period it starts in to the period it ends in. */
function columnsOf(periods: RoutinePeriod[], start: string, end: string) {
  const startMinute = toMinutes(start);
  const endMinute = toMinutes(end);
  const first = periods.findIndex((p) => toMinutes(p.end) > startMinute);
  let last = -1;
  periods.forEach((p, index) => {
    if (toMinutes(p.start) < endMinute) last = index;
  });
  if (first === -1 || last < first) return null;
  return { first, span: last - first + 1 };
}

/**
 * Rows against the day's periods. Overlapping classes in one row (two
 * sections at once) go on separate lines. With `showFree`, empty periods are
 * marked free (room views).
 */
export function TimeGrid({
  periods,
  rows,
  rowHeader,
  cellLabel,
  showFree = false,
  markMinute,
}: {
  periods: RoutinePeriod[];
  rows: GridRow[];
  rowHeader: string;
  /** What a class shows in its cell. */
  cellLabel: (session: ClassSession) => ReactNode;
  showFree?: boolean;
  /** Draw attention to the period containing this minute (e.g. "now"). */
  markMinute?: number | null;
}) {
  const columns = `7.5rem repeat(${periods.length}, minmax(6rem, 1fr))`;
  const marked =
    markMinute === null || markMinute === undefined
      ? -1
      : periods.findIndex((p) => toMinutes(p.start) <= markMinute && markMinute < toMinutes(p.end));

  return (
    <div className="overflow-x-auto rounded-lg border">
      <div className="min-w-max" role="table" aria-label={`${rowHeader} by period`}>
        <div
          role="row"
          className="bg-muted/50 text-muted-foreground grid border-b text-xs"
          style={{ gridTemplateColumns: columns }}
        >
          <div role="columnheader" className="px-2 py-2 font-medium">
            {rowHeader}
          </div>
          {periods.map((p, index) => (
            <div
              role="columnheader"
              key={p.start}
              className={cn('border-l px-2 py-2 font-medium', index === marked && 'text-primary')}
            >
              {clock(p.start)}
              <span className="block font-normal">
                {p.isBreak ? 'Break' : `to ${clock(p.end)}`}
              </span>
            </div>
          ))}
        </div>
        {rows.map((row) => {
          type Item =
            | { kind: 'class'; session: ClassSession; start: string; end: string }
            | { kind: 'reservation'; reservation: Reservation; start: string; end: string };
          const items: Item[] = [
            ...row.sessions.map((session) => ({
              kind: 'class' as const,
              session,
              start: session.start,
              end: session.end,
            })),
            ...(row.reservations ?? []).map((reservation) => ({
              kind: 'reservation' as const,
              reservation,
              start: reservation.start,
              end: reservation.end,
            })),
          ].sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
          const placed: { item: Item; first: number; span: number; lane: number }[] = [];
          const laneEnds: number[] = [];
          for (const item of items) {
            const cols = columnsOf(periods, item.start, item.end);
            if (!cols) continue;
            let lane = laneEnds.findIndex((end) => end <= cols.first);
            if (lane === -1) lane = laneEnds.length;
            laneEnds[lane] = cols.first + cols.span;
            placed.push({ item, ...cols, lane });
          }
          const lanes = Math.max(1, laneEnds.length);
          const busy = new Set(
            placed
              .filter((p) => p.item.kind === 'reservation' || p.item.session.status === 'SCHEDULED')
              .flatMap((p) => Array.from({ length: p.span }, (_, i) => p.first + i)),
          );
          return (
            <div
              role="row"
              key={row.key}
              className={cn('grid border-b last:border-b-0', row.highlight && 'bg-primary/5')}
              style={{
                gridTemplateColumns: columns,
                gridTemplateRows: `repeat(${lanes}, minmax(3.5rem, auto))`,
              }}
            >
              <div
                role="rowheader"
                className="bg-muted/30 flex flex-col justify-center px-2 py-1 text-sm font-medium"
                style={{ gridColumn: 1, gridRow: `1 / span ${lanes}` }}
              >
                {row.label}
              </div>
              {periods.map((p, column) => (
                <div
                  key={p.start}
                  role="cell"
                  className={cn(
                    'border-l',
                    p.isBreak && 'bg-muted/40',
                    showFree &&
                      !p.isBreak &&
                      !busy.has(column) &&
                      'bg-success/5 text-success flex items-center justify-center text-xs',
                    column === marked && 'ring-primary/40 ring-1 ring-inset',
                  )}
                  style={{ gridColumn: column + 2, gridRow: `1 / span ${lanes}` }}
                >
                  {showFree && !p.isBreak && !busy.has(column) ? 'Free' : null}
                </div>
              ))}
              {placed.map(({ item, first, span, lane }) =>
                item.kind === 'class' ? (
                  <div
                    key={item.session.id}
                    role="cell"
                    title={`${item.session.course.code} · ${clock(item.session.start)}–${clock(item.session.end)} · ${placeOf(item.session)}`}
                    className={cn(
                      'relative z-10 m-1 flex flex-col gap-0.5 rounded-md border px-2 py-1 text-xs',
                      isLab(item.session)
                        ? 'border-success/40 bg-success/10'
                        : 'border-primary/30 bg-primary/10',
                      item.session.status === 'CANCELLED' && 'line-through opacity-60',
                    )}
                    style={{ gridColumn: `${first + 2} / span ${span}`, gridRow: lane + 1 }}
                  >
                    <Link
                      to={`/routine/sessions/${item.session.id}`}
                      className="flex flex-col gap-0.5 after:absolute after:inset-0"
                      aria-label={`${item.session.course.code}, ${clock(item.session.start)}–${clock(item.session.end)}: details`}
                    >
                      {cellLabel(item.session)}
                    </Link>
                    {item.session.isModified && item.session.status === 'SCHEDULED' ? (
                      <span className="text-warning text-[0.7rem] font-medium">Changed</span>
                    ) : null}
                  </div>
                ) : (
                  <div
                    key={item.reservation.id}
                    role="cell"
                    title={`Reserved ${clock(item.reservation.start)}–${clock(item.reservation.end)}: ${item.reservation.title}`}
                    className="border-warning/50 bg-warning/15 relative z-10 m-1 flex flex-col gap-0.5 rounded-md border border-dashed px-2 py-1 text-xs"
                    style={{ gridColumn: `${first + 2} / span ${span}`, gridRow: lane + 1 }}
                  >
                    <span className="font-semibold">
                      {RESERVATION_PURPOSE_LABELS[item.reservation.purpose]}
                    </span>
                    <span className="text-muted-foreground line-clamp-2">
                      {item.reservation.title}
                    </span>
                  </div>
                ),
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
