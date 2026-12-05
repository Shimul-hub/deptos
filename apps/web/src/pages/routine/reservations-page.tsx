// Room reservations (PRD sections 10 and 11): the list of upcoming and past
// reservations, releasing one, and the form to reserve a room. Administrators
// make official reservations; a Class Representative reserves free rooms for
// extra classes of their batch. The API decides; this page only helps.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, CircleCheck, DoorOpen, ShieldCheck } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import {
  RESERVATION_PURPOSES,
  RESERVATION_PURPOSE_LABELS,
  RESERVATION_RULES,
  addDays,
  reservationListSchema,
  reservationOptionsSchema,
  reservationSchema,
  roomAvailabilitySchema,
  toMinutes,
  type CreateReservationRequest,
  type Reservation,
  type ReservationClash,
  type ReservationPurpose,
} from '@damp/shared';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useAuth } from '@/auth/auth-context';
import { Page } from '@/layout/page';
import { ApiError, apiRequest, errorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';
import { BackLink, Loading } from '../admin/academics/shared';
import {
  Segmented,
  clock,
  dayTitle,
  roomLabel,
  semesterName,
  useDepartmentNow,
} from './schedule-ui';

export const RESERVATIONS_KEY = ['rooms', 'reservations'] as const;

const textareaClass =
  'border-input bg-background focus-visible:border-ring focus-visible:ring-ring/50 rounded-md border px-3 py-2 text-base shadow-xs outline-none focus-visible:ring-[3px] sm:text-sm';

/** Whether the signed-in person can reserve rooms at all (the API checks each request). */
export function useCanReserve() {
  const { user } = useAuth();
  return Boolean(
    user && (user.roles.includes('ADMIN') || user.student?.isClassRepresentative === true),
  );
}

export function reserveLink(params: { room?: string; date?: string; start?: string }) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
  return `/reservations/new${query.size > 0 ? `?${query}` : ''}`;
}

const forWhom = (r: Reservation) =>
  r.batch
    ? `${r.batch.name}${r.batch.semesterCode ? ` ${semesterName(r.batch.semesterCode)}` : ''}${r.section ? `, section ${r.section}` : ''}`
    : null;

// ───────────────────────────── One reservation ─────────────────────────────

export function ReservationCard({
  reservation: r,
  showRoom = true,
}: {
  reservation: Reservation;
  showRoom?: boolean;
}) {
  const queryClient = useQueryClient();
  const [releasing, setReleasing] = useState(false);
  const [reason, setReason] = useState('');
  const release = useMutation({
    mutationFn: () =>
      apiRequest(`/rooms/reservations/${r.id}/release`, {
        method: 'POST',
        body: { reason: reason || null },
        schema: reservationSchema,
      }),
    onSuccess: async () => {
      setReleasing(false);
      await queryClient.invalidateQueries({ queryKey: ['rooms'] });
    },
  });
  const who = forWhom(r);

  return (
    <Card
      className={cn(
        'flex flex-col gap-2 p-4',
        r.status === 'RELEASED' && 'opacity-70',
        r.isOfficial && r.status === 'ACTIVE' && 'border-warning/40',
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <p className="font-semibold">{r.title}</p>
          <p className="text-muted-foreground text-sm">
            {dayTitle(r.date)}, {clock(r.start)}–{clock(r.end)}
            {showRoom ? (
              <>
                {' · '}
                <Link
                  to={`/rooms/${r.room.id}?date=${r.date}`}
                  className="text-foreground font-medium underline-offset-4 hover:underline"
                >
                  {roomLabel(r.room)}
                </Link>
              </>
            ) : null}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Badge variant={r.purpose === 'CLASS' ? 'secondary' : 'warning'}>
            {RESERVATION_PURPOSE_LABELS[r.purpose]}
          </Badge>
          {r.isOfficial ? (
            <Badge variant="outline">
              <ShieldCheck aria-hidden /> Official
            </Badge>
          ) : null}
          {r.status === 'RELEASED' ? <Badge variant="destructive">Released</Badge> : null}
        </div>
      </div>
      {r.details ? <p className="text-sm whitespace-pre-line">{r.details}</p> : null}
      <p className="text-muted-foreground text-xs">
        {[who, r.course ? r.course.code : null, `Reserved by ${r.reservedBy.fullName}`]
          .filter(Boolean)
          .join(' · ')}
        {r.status === 'RELEASED' && r.releasedBy
          ? ` · Released by ${r.releasedBy.fullName}${r.releaseReason ? `: ${r.releaseReason}` : ''}`
          : ''}
      </p>
      {r.canRelease && !releasing ? (
        <div>
          <Button size="sm" variant="outline" onClick={() => setReleasing(true)}>
            Release
          </Button>
        </div>
      ) : null}
      {releasing ? (
        <div className="flex flex-col gap-2 rounded-md border p-3">
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Reason (optional)
            <Input
              value={reason}
              maxLength={300}
              onChange={(event) => setReason(event.target.value)}
              placeholder="The teacher is away"
            />
          </label>
          {release.isError ? <Alert variant="error">{errorMessage(release.error)}</Alert> : null}
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="destructive"
              disabled={release.isPending}
              onClick={() => release.mutate()}
            >
              {release.isPending ? 'Releasing…' : 'Release the room'}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setReleasing(false)}>
              Keep it
            </Button>
          </div>
        </div>
      ) : null}
    </Card>
  );
}

// ───────────────────────────── The list ─────────────────────────────

export function ReservationsPage() {
  const { user } = useAuth();
  const isAdmin = user?.roles.includes('ADMIN') ?? false;
  const canReserve = useCanReserve();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'past' ? 'past' : 'upcoming';
  const mine = (params.get('who') ?? (isAdmin ? 'all' : 'mine')) === 'mine';
  const created = (location.state as { created?: string } | null)?.created;

  const list = useQuery({
    queryKey: [...RESERVATIONS_KEY, view, mine],
    queryFn: ({ signal }) =>
      apiRequest(`/rooms/reservations?view=${view}&mine=${mine}`, {
        schema: reservationListSchema,
        signal,
      }),
    placeholderData: keepPreviousData,
  });
  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    next.set(key, value);
    setParams(next, { replace: true });
  };

  return (
    <Page
      title="Room reservations"
      description="Rooms held for exams, events, meetings and extra classes. Classes in the routine are on the Rooms page."
      actions={
        canReserve ? (
          <Link to="/reservations/new" className={buttonVariants()}>
            <CalendarPlus aria-hidden /> Reserve a room
          </Link>
        ) : null
      }
    >
      {created ? (
        <Alert variant="success">Reserved: {created}. It is now on the room's timetable.</Alert>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Segmented
          label="Which reservations"
          value={view}
          options={[
            { value: 'upcoming', label: 'Upcoming' },
            { value: 'past', label: 'Past and released' },
          ]}
          onChange={(value) => set('view', value)}
        />
        <Segmented
          label="Whose"
          value={mine ? 'mine' : 'all'}
          options={[
            { value: 'mine', label: user?.student ? 'Mine and my batch' : 'Mine' },
            { value: 'all', label: 'Everyone' },
          ]}
          onChange={(value) => set('who', value)}
        />
      </div>
      {list.isPending ? <Loading /> : null}
      {list.isError ? <Alert variant="error">{errorMessage(list.error)}</Alert> : null}
      {list.data ? (
        list.data.items.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            {view === 'upcoming' ? 'No upcoming reservations.' : 'Nothing here yet.'}
          </p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {list.data.items.map((r) => (
              <ReservationCard key={r.id} reservation={r} />
            ))}
          </div>
        )
      ) : null}
    </Page>
  );
}

// ───────────────────────────── The form ─────────────────────────────

function Field({
  label,
  error,
  hint,
  children,
}: {
  label: string;
  error?: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5 text-sm font-medium">
      {label}
      {children}
      {hint && !error ? (
        <span className="text-muted-foreground text-xs font-normal">{hint}</span>
      ) : null}
      {error ? <span className="text-destructive text-xs font-normal">{error}</span> : null}
    </label>
  );
}

const overlaps = (aStart: string, aEnd: string, bStart: string, bEnd: string) =>
  toMinutes(aStart) < toMinutes(bEnd) && toMinutes(bStart) < toMinutes(aEnd);

export function NewReservationPage() {
  const now = useDepartmentNow();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();

  const options = useQuery({
    queryKey: [...RESERVATIONS_KEY, 'options'],
    queryFn: ({ signal }) =>
      apiRequest('/rooms/reservations/options', { schema: reservationOptionsSchema, signal }),
  });
  const data = options.data;

  const initialStart = params.get('start') ?? '';
  const [form, setForm] = useState({
    roomId: params.get('room') ?? '',
    date: params.get('date') ?? now.date,
    start: initialStart,
    end: initialStart ? fromMinutesSafe(toMinutes(initialStart) + 60) : '',
    purpose: 'CLASS' as ReservationPurpose,
    title: '',
    details: '',
    batchId: '',
    section: '',
    offeringId: '',
  });
  const [titleTouched, setTitleTouched] = useState(false);
  const [clashes, setClashes] = useState<ReservationClash[] | null>(null);

  // Defaults once we know what the person may reserve.
  useEffect(() => {
    if (!data) return;
    setForm((f) => ({
      ...f,
      // Administrators mostly reserve for official activities; CRs only for extra classes.
      purpose: data.official ? 'EXAM' : 'CLASS',
      batchId: f.batchId || (!data.official && data.batches[0] ? data.batches[0].id : ''),
    }));
  }, [data]);

  const batch = data?.batches.find((b) => b.id === form.batchId);
  const course = batch?.offerings.find((o) => o.id === form.offeringId);
  // A suggested title for an extra class, until the person writes their own.
  useEffect(() => {
    if (titleTouched || form.purpose !== 'CLASS') return;
    setForm((f) => ({
      ...f,
      title: course ? `Extra class: ${course.code}` : batch ? `Extra class, ${batch.name}` : '',
    }));
  }, [course, batch, form.purpose, titleTouched]);

  const availability = useQuery({
    queryKey: ['rooms', 'availability', form.date, null],
    queryFn: ({ signal }) =>
      apiRequest(`/rooms/availability?date=${form.date}`, {
        schema: roomAvailabilitySchema,
        signal,
      }),
    enabled: /^\d{4}-\d{2}-\d{2}$/.test(form.date),
    placeholderData: keepPreviousData,
  });
  const timesValid =
    /^\d{2}:\d{2}$/.test(form.start) &&
    /^\d{2}:\d{2}$/.test(form.end) &&
    toMinutes(form.start) < toMinutes(form.end);
  const roomState = useMemo(() => {
    const states = new Map<string, string | null>();
    for (const r of availability.data?.rooms ?? []) {
      if (!timesValid) {
        states.set(r.room.id, null);
        continue;
      }
      const cls = r.busy.find((s) => overlaps(s.start, s.end, form.start, form.end));
      const held = r.reserved.find((s) => overlaps(s.start, s.end, form.start, form.end));
      states.set(
        r.room.id,
        cls
          ? `class ${cls.course.code} ${clock(cls.start)}–${clock(cls.end)}`
          : held
            ? `reserved ${clock(held.start)}–${clock(held.end)}`
            : null,
      );
    }
    return states;
  }, [availability.data, form.start, form.end, timesValid]);

  const save = useMutation({
    mutationFn: (override: boolean) => {
      const body: CreateReservationRequest = {
        roomId: form.roomId,
        date: form.date,
        start: form.start,
        end: form.end,
        purpose: form.purpose,
        title: form.title,
        details: form.details || null,
        batchId: form.batchId || null,
        section: form.section,
        offeringId: form.offeringId || null,
        override,
      };
      return apiRequest('/rooms/reservations', { method: 'POST', body, schema: reservationSchema });
    },
    onMutate: () => setClashes(null),
    onSuccess: async (r) => {
      await queryClient.invalidateQueries({ queryKey: ['rooms'] });
      navigate('/reservations', {
        state: {
          created: `${roomLabel(r.room)}, ${dayTitle(r.date)}, ${clock(r.start)}–${clock(r.end)}`,
        },
      });
    },
    onError: (error) => {
      if (
        error instanceof ApiError &&
        error.code === 'ROOM_UNAVAILABLE' &&
        Array.isArray(error.details)
      ) {
        setClashes(error.details as ReservationClash[]);
      }
    },
  });
  const fieldError = (path: string) =>
    save.error instanceof ApiError
      ? save.error.fieldErrors.find((e) => e.path === path)?.message
      : undefined;

  function submit(event: FormEvent) {
    event.preventDefault();
    save.mutate(false);
  }

  if (options.isPending)
    return (
      <Page title="Reserve a room">
        <Loading />
      </Page>
    );
  if (options.isError || !data) {
    return (
      <Page title="Reserve a room">
        <Alert variant="error">{errorMessage(options.error)}</Alert>
      </Page>
    );
  }
  if (!data.official && data.batches.length === 0) {
    return (
      <Page title="Reserve a room">
        <BackLink to="/reservations">Reservations</BackLink>
        <Alert>
          Rooms are reserved by administrators, and by Class Representatives for extra classes of
          their batch. Ask your CR or the department office.
        </Alert>
      </Page>
    );
  }

  const isClass = form.purpose === 'CLASS';
  const purposes = data.official
    ? RESERVATION_PURPOSES.filter((p) => p !== 'CLASS' || data.batches.length > 0)
    : (['CLASS'] as const);
  const overridable = clashes?.some((c) => c.overridable) && clashes.every((c) => c.overridable);
  const dayStart = data.periods[0]?.start;
  const dayEnd = data.periods.at(-1)?.end;

  return (
    <Page
      title="Reserve a room"
      description={
        data.official
          ? 'An official reservation outranks extra classes and class changes. Classes in the routine keep their rooms.'
          : `A free room for an extra class of your batch: on a working day, within class hours, up to ${RESERVATION_RULES.classMaxDaysAhead} days ahead and at most ${RESERVATION_RULES.classMaxMinutes / 60} hours.`
      }
    >
      <BackLink to="/reservations">Reservations</BackLink>
      <form onSubmit={submit} className="flex max-w-2xl flex-col gap-4" noValidate>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Date" error={fieldError('date')}>
            <Input
              type="date"
              value={form.date}
              min={now.date}
              max={addDays(
                now.date,
                data.official
                  ? RESERVATION_RULES.officialMaxDaysAhead
                  : RESERVATION_RULES.classMaxDaysAhead,
              )}
              onChange={(event) => setForm({ ...form, date: event.target.value })}
              required
            />
          </Field>
          <Field label="From" error={fieldError('start')}>
            <Input
              type="time"
              step={300}
              value={form.start}
              onChange={(event) => setForm({ ...form, start: event.target.value })}
              required
            />
          </Field>
          <Field label="To" error={fieldError('end')}>
            <Input
              type="time"
              step={300}
              value={form.end}
              onChange={(event) => setForm({ ...form, end: event.target.value })}
              required
            />
          </Field>
        </div>
        {!data.official && dayStart && dayEnd ? (
          <p className="text-muted-foreground -mt-2 text-xs">
            Class hours are {clock(dayStart)}–{clock(dayEnd)}.
          </p>
        ) : null}

        <Field
          label="Room"
          error={fieldError('roomId')}
          hint={
            timesValid
              ? 'Rooms in use at that time are marked.'
              : 'Choose the times to see which rooms are free.'
          }
        >
          <Select
            value={form.roomId}
            onChange={(event) => setForm({ ...form, roomId: event.target.value })}
            required
          >
            <option value="">Choose a room</option>
            {availability.data?.rooms.map((r) => {
              const state = roomState.get(r.room.id);
              return (
                <option key={r.room.id} value={r.room.id}>
                  {roomLabel(r.room)}
                  {r.room.capacity ? ` (${r.room.capacity} seats)` : ''}
                  {timesValid ? (state ? ` — in use: ${state}` : ' — free') : ''}
                </option>
              );
            })}
          </Select>
        </Field>

        <Field label="For" error={fieldError('purpose')}>
          <Select
            value={form.purpose}
            disabled={purposes.length === 1}
            onChange={(event) =>
              setForm({ ...form, purpose: event.target.value as ReservationPurpose })
            }
          >
            {purposes.map((p) => (
              <option key={p} value={p}>
                {RESERVATION_PURPOSE_LABELS[p]}
              </option>
            ))}
          </Select>
        </Field>

        {isClass ? (
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Batch" error={fieldError('batchId')}>
              <Select
                value={form.batchId}
                onChange={(event) =>
                  setForm({ ...form, batchId: event.target.value, offeringId: '', section: '' })
                }
                required
              >
                {data.official ? <option value="">Choose a batch</option> : null}
                {data.batches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                    {b.semesterCode ? ` ${semesterName(b.semesterCode)}` : ''}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Section" error={fieldError('section')}>
              <Select
                value={form.section}
                onChange={(event) => setForm({ ...form, section: event.target.value })}
              >
                <option value="">Whole batch</option>
                {batch?.sections.map((s) => (
                  <option key={s} value={s}>
                    Section {s}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Course (optional)" error={fieldError('offeringId')}>
              <Select
                value={form.offeringId}
                onChange={(event) => setForm({ ...form, offeringId: event.target.value })}
              >
                <option value="">—</option>
                {batch?.offerings.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.code} {o.title}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        ) : null}

        <Field
          label="Title"
          error={fieldError('title')}
          hint="Shown to everyone on the room's timetable."
        >
          <Input
            value={form.title}
            maxLength={120}
            placeholder={isClass ? 'Extra class: CSE 0613 2133' : 'Midterm examination, CSE 3/2'}
            onChange={(event) => {
              setTitleTouched(true);
              setForm({ ...form, title: event.target.value });
            }}
            required
          />
        </Field>
        <Field label="Details (optional)" error={fieldError('details')}>
          <textarea
            rows={3}
            maxLength={1000}
            value={form.details}
            onChange={(event) => setForm({ ...form, details: event.target.value })}
            className={textareaClass}
          />
        </Field>

        {clashes ? (
          <Alert variant="error">
            <p className="font-medium">Room unavailable</p>
            <ul className="mt-1 list-disc pl-5">
              {clashes.map((c) => (
                <li key={c.message}>{c.message}</li>
              ))}
            </ul>
            {overridable ? (
              <div className="mt-3 flex flex-col gap-2">
                <p>
                  As an administrator you can release{' '}
                  {clashes.length === 1 ? 'that class reservation' : 'those class reservations'} and
                  take the room. The reservation is kept in history with the reason.
                </p>
                <div>
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={save.isPending}
                    onClick={() => save.mutate(true)}
                  >
                    Release and reserve
                  </Button>
                </div>
              </div>
            ) : null}
          </Alert>
        ) : save.isError &&
          !(save.error instanceof ApiError && save.error.fieldErrors.length > 0) ? (
          <Alert variant="error">{errorMessage(save.error)}</Alert>
        ) : null}

        <div className="flex gap-2">
          <Button type="submit" disabled={save.isPending}>
            <DoorOpen aria-hidden /> {save.isPending ? 'Reserving…' : 'Reserve'}
          </Button>
          <Link to="/reservations" className={buttonVariants({ variant: 'ghost' })}>
            Cancel
          </Link>
        </div>
        <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
          <CircleCheck className="size-3.5" aria-hidden /> The room is checked again at the moment
          you reserve, so two people can never get the same room.
        </p>
      </form>
    </Page>
  );
}

function fromMinutesSafe(total: number) {
  const capped = Math.min(total, 23 * 60 + 55);
  return `${String(Math.floor(capped / 60)).padStart(2, '0')}:${String(capped % 60).padStart(2, '0')}`;
}
