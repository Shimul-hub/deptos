import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CircleCheck, CircleX, DoorOpen } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import {
  DAY_NAMES,
  RESERVATION_PURPOSE_LABELS,
  addDays,
  dayOfWeek,
  fromMinutes,
  roomAvailabilitySchema,
  roomTimetableSchema,
  weekStart,
  type ClassSession,
  type RoomAvailability,
} from '@damp/shared';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Page } from '@/layout/page';
import { apiRequest, errorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';
import { BackLink, Loading } from '../admin/academics/shared';
import { ReservationCard, reserveLink, useCanReserve } from './reservations-page';
import {
  DateNav,
  TimeGrid,
  batchSemester,
  clock,
  dayShort,
  dayTitle,
  roomLabel,
  teachersOf,
  useDepartmentNow,
  workingDates,
} from './schedule-ui';

const describe = (s: ClassSession) =>
  `${s.course.code}${s.section ? ` (section ${s.section})` : ''}, ${batchSemester(s.semester)}`;

function RoomCell(s: ClassSession) {
  return (
    <>
      <span className="font-semibold">
        {s.course.code}
        {s.section ? ` · ${s.section}` : ''}
      </span>
      <span className="text-muted-foreground">{s.semester.batchName}</span>
    </>
  );
}

// ───────────────────────────── The answer ─────────────────────────────

type RoomRow = RoomAvailability['rooms'][number];

/** What holds a room at the time asked about, in words. */
function holder(row: RoomRow) {
  const at = row.atTime!;
  const session = row.busy.find((s) => s.id === at.sessionId);
  if (session) return `${describe(session)}, ${clock(session.start)}–${clock(session.end)}`;
  const r = row.reserved.find((x) => x.id === at.reservationId);
  if (r) {
    return `Reserved for ${r.title} (${RESERVATION_PURPOSE_LABELS[r.purpose]}), ${clock(r.start)}–${clock(r.end)}`;
  }
  return null;
}

function Answer({ row, at, date }: { row: RoomRow; at: string; date: string }) {
  const answer = row.atTime!;
  const what = holder(row);
  const canReserve = useCanReserve();
  return (
    <Card
      className={cn(
        'flex items-start gap-3 p-4',
        answer.free ? 'border-success/40 bg-success/5' : 'border-destructive/30 bg-destructive/5',
      )}
      role="status"
    >
      {answer.free ? (
        <CircleCheck className="text-success mt-0.5 size-6 shrink-0" aria-hidden />
      ) : (
        <CircleX className="text-destructive mt-0.5 size-6 shrink-0" aria-hidden />
      )}
      <div className="flex flex-col gap-1">
        <p className="text-lg font-semibold">
          {roomLabel(row.room)} is {answer.free ? 'free' : 'in use'} at {clock(at)}.
        </p>
        {answer.free ? (
          <>
            <p className="text-muted-foreground text-sm">
              Free from {clock(answer.from)} until {clock(answer.until)}.
            </p>
            {canReserve ? (
              <div className="pt-1">
                <Link
                  to={reserveLink({ room: row.room.id, date, start: at })}
                  className={buttonVariants({ size: 'sm' })}
                >
                  Reserve this room
                </Link>
              </div>
            ) : null}
          </>
        ) : (
          <p className="text-muted-foreground text-sm">
            {what ? `${what}. ` : ''}
            Busy until {clock(answer.until)}.
          </p>
        )}
      </div>
    </Card>
  );
}

function FreeAndBusy({ data }: { data: RoomAvailability }) {
  const canReserve = useCanReserve();
  const free = data.rooms.filter((r) => r.atTime?.free);
  const busy = data.rooms.filter((r) => r.atTime && !r.atTime.free);
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <section className="flex flex-col gap-2">
        <h2 className="flex items-center gap-2 font-semibold">
          <CircleCheck className="text-success size-4" aria-hidden /> Free at {clock(data.at!)}
          <Badge variant="success">{free.length}</Badge>
        </h2>
        {free.length === 0 ? (
          <p className="text-muted-foreground text-sm">No room is free then.</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {free.map((r) => (
              <li
                key={r.room.id}
                className="flex items-baseline justify-between gap-2 rounded-md border px-3 py-2 text-sm"
              >
                <Link
                  to={`/rooms/${r.room.id}`}
                  className="font-medium underline-offset-4 hover:underline"
                >
                  {roomLabel(r.room)}
                </Link>
                <span className="text-muted-foreground flex items-baseline gap-3">
                  until {clock(r.atTime!.until)}
                  {canReserve ? (
                    <Link
                      to={reserveLink({ room: r.room.id, date: data.date, start: data.at! })}
                      className="text-primary text-xs font-medium underline-offset-4 hover:underline"
                    >
                      Reserve
                    </Link>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="flex items-center gap-2 font-semibold">
          <CircleX className="text-destructive size-4" aria-hidden /> In use
          <Badge variant="outline">{busy.length}</Badge>
        </h2>
        {busy.length === 0 ? (
          <p className="text-muted-foreground text-sm">Every room is free then.</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {busy.map((r) => {
              const what = holder(r);
              return (
                <li key={r.room.id} className="flex flex-col rounded-md border px-3 py-2 text-sm">
                  <span className="flex items-baseline justify-between gap-2">
                    <Link
                      to={`/rooms/${r.room.id}`}
                      className="font-medium underline-offset-4 hover:underline"
                    >
                      {roomLabel(r.room)}
                    </Link>
                    <span className="text-muted-foreground">until {clock(r.atTime!.until)}</span>
                  </span>
                  {what ? <span className="text-muted-foreground">{what}</span> : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

// ───────────────────────────── Finder page ─────────────────────────────

export function RoomFinderPage() {
  const now = useDepartmentNow();
  const [params, setParams] = useSearchParams();
  const date = params.get('date') ?? now.date;
  const at = params.get('at') ?? fromMinutes(now.minute);
  const roomId = params.get('room') ?? '';
  // The form edits a draft; the answer follows the address bar.
  const [draft, setDraft] = useState({ date, at, room: roomId });

  const availability = useQuery({
    queryKey: ['rooms', 'availability', date, at],
    queryFn: ({ signal }) =>
      apiRequest(`/rooms/availability?date=${date}&at=${at}`, {
        schema: roomAvailabilitySchema,
        signal,
      }),
    placeholderData: keepPreviousData,
  });
  const data = availability.data;

  function submit(event: FormEvent) {
    event.preventDefault();
    const next = new URLSearchParams();
    if (draft.date) next.set('date', draft.date);
    if (draft.at) next.set('at', draft.at);
    if (draft.room) next.set('room', draft.room);
    setParams(next, { replace: true });
  }
  const chosen = data?.rooms.find((r) => r.room.id === roomId);

  return (
    <Page
      title="Rooms"
      width="wide"
      description="Which rooms are free, and when. Pick a time to see every room, or a room to ask about just that one."
    >
      <form
        onSubmit={submit}
        className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.3fr)_auto]"
      >
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Date
          <Input
            type="date"
            value={draft.date}
            onChange={(event) => setDraft({ ...draft, date: event.target.value })}
            required
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Time
          <Input
            type="time"
            value={draft.at}
            onChange={(event) => setDraft({ ...draft, at: event.target.value })}
            required
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Room
          <Select
            value={draft.room}
            onChange={(event) => setDraft({ ...draft, room: event.target.value })}
          >
            <option value="">Every room</option>
            {data?.rooms.map((r) => (
              <option key={r.room.id} value={r.room.id}>
                {roomLabel(r.room)}
                {r.room.name ? ` (${r.room.name})` : ''}
              </option>
            ))}
          </Select>
        </label>
        <Button type="submit" className="h-11">
          <DoorOpen aria-hidden /> Check
        </Button>
      </form>

      {availability.isPending ? <Loading /> : null}
      {availability.isError ? (
        <Alert variant="error">{errorMessage(availability.error)}</Alert>
      ) : null}
      {data ? (
        <>
          {!data.isWorkingDay ? (
            <Alert>
              {DAY_NAMES[dayOfWeek(data.date)]} is not a working day; no classes are scheduled.
            </Alert>
          ) : null}
          {chosen && data.at ? <Answer row={chosen} at={data.at} date={data.date} /> : null}
          {!chosen && data.at ? <FreeAndBusy data={data} /> : null}
          <section className="flex flex-col gap-2">
            <h2 className="font-semibold">
              {dayTitle(data.date)}, {chosen ? roomLabel(chosen.room) : 'every room'}
            </h2>
            <TimeGrid
              periods={data.periods}
              rowHeader="Room"
              showFree
              markMinute={
                data.at ? Number(data.at.slice(0, 2)) * 60 + Number(data.at.slice(3)) : null
              }
              rows={(chosen ? [chosen] : data.rooms).map((r) => ({
                key: r.room.id,
                label: (
                  <Link to={`/rooms/${r.room.id}`} className="underline-offset-4 hover:underline">
                    {roomLabel(r.room)}
                    {r.room.capacity ? (
                      <span className="text-muted-foreground block text-xs font-normal">
                        {r.room.capacity} seats
                      </span>
                    ) : null}
                  </Link>
                ),
                sessions: r.busy,
                reservations: r.reserved,
              }))}
              cellLabel={RoomCell}
            />
            <p className="text-muted-foreground text-xs">
              Solid blocks are classes; dashed amber blocks are reservations (exams, events, extra
              classes).{' '}
              <Link to="/reservations" className="underline underline-offset-4">
                All reservations
              </Link>
            </p>
          </section>
        </>
      ) : null}
    </Page>
  );
}

// ───────────────────────────── One room's week ─────────────────────────────

export function RoomTimetablePage() {
  const { roomId = '' } = useParams();
  const now = useDepartmentNow();
  const [params, setParams] = useSearchParams();
  const week = weekStart(params.get('date') ?? now.date);
  const timetable = useQuery({
    queryKey: ['rooms', roomId, 'timetable', week],
    queryFn: ({ signal }) =>
      apiRequest(`/rooms/${roomId}/timetable?from=${week}&to=${addDays(week, 6)}`, {
        schema: roomTimetableSchema,
        signal,
      }),
    placeholderData: keepPreviousData,
  });
  const data = timetable.data;
  const go = (date: string) => setParams({ date }, { replace: true });

  return (
    <Page
      title={data ? roomLabel(data.room) : 'Room'}
      width="wide"
      description={
        data
          ? [
              data.room.name,
              data.room.capacity ? `${data.room.capacity} seats` : null,
              data.room.building,
            ]
              .filter(Boolean)
              .join(' · ') || 'Classes held in this room each day of the week.'
          : undefined
      }
    >
      <BackLink to="/rooms">All rooms</BackLink>
      <DateNav
        label={`${dayShort(week)} – ${dayShort(addDays(week, 6))}`}
        onPrevious={() => go(addDays(week, -7))}
        onNext={() => go(addDays(week, 7))}
        onToday={() => go(now.date)}
        previousLabel="Previous week"
        nextLabel="Next week"
      />
      {timetable.isPending ? <Loading /> : null}
      {timetable.isError ? <Alert variant="error">{errorMessage(timetable.error)}</Alert> : null}
      {data ? (
        <>
          <TimeGrid
            periods={data.periods}
            rowHeader="Day"
            showFree
            rows={workingDates(week, data.workingDays).map((date) => ({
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
              reservations: data.reservations.filter((r) => r.date === date),
            }))}
            cellLabel={(s) => (
              <>
                {RoomCell(s)}
                {teachersOf(s) ? (
                  <span className="text-muted-foreground">{teachersOf(s)}</span>
                ) : null}
              </>
            )}
            markMinute={null}
          />
          {data.sessions.length === 0 && data.reservations.length === 0 ? (
            <p className="text-muted-foreground text-sm">Nothing in this room this week.</p>
          ) : null}
          {data.reservations.length > 0 ? (
            <section className="flex flex-col gap-2">
              <h2 className="font-semibold">Reservations this week</h2>
              <div className="grid gap-3 md:grid-cols-2">
                {data.reservations.map((r) => (
                  <ReservationCard key={r.id} reservation={r} showRoom={false} />
                ))}
              </div>
            </section>
          ) : null}
        </>
      ) : null}
    </Page>
  );
}
