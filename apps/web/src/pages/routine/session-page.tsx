// One dated class: where and when it is, its history of changes, and for
// those allowed (the course's teachers, the batch's CRs, administrators) the
// forms to move, cancel or restore it (PRD section 8). The availability is
// checked before confirming and again by the server at confirmation.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, CalendarX2, CircleCheck, History, MoveRight, Undo2 } from 'lucide-react';
import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useParams } from 'react-router';
import {
  classSessionSchema,
  roomAvailabilitySchema,
  scheduleCheckSchema,
  sessionDetailSchema,
  toMinutes,
  type MoveSessionRequest,
  type ScheduleChange,
  type ScheduleClash,
  type SessionDetail,
  type SessionPlace,
} from '@damp/shared';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Page } from '@/layout/page';
import { ApiError, apiRequest, errorMessage } from '@/lib/api';
import { BackLink, Loading } from '../admin/academics/shared';
import { ChangeNote, batchSemester, clock, dayTitle, roomLabel, teachersOf } from './schedule-ui';

const placeText = (p: SessionPlace) =>
  `${dayTitle(p.date)}, ${clock(p.start)}–${clock(p.end)}, ${
    p.room ? roomLabel(p.room) : (p.location ?? 'no room')
  }`;

const KIND_LABELS: Record<ScheduleChange['kind'], string> = {
  MOVED: 'Moved',
  CANCELLED: 'Cancelled',
  RESTORED: 'Restored',
};

export function HistoryItem({
  change,
  showCourse = false,
}: {
  change: ScheduleChange;
  showCourse?: boolean;
}) {
  return (
    <li className="flex flex-col gap-1 rounded-md border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge
          variant={
            change.kind === 'CANCELLED'
              ? 'destructive'
              : change.kind === 'MOVED'
                ? 'warning'
                : 'success'
          }
        >
          {KIND_LABELS[change.kind]}
        </Badge>
        {showCourse ? (
          <span className="font-semibold">
            {change.course.code}
            {change.section ? ` · section ${change.section}` : ''}
          </span>
        ) : null}
        <span className="text-muted-foreground">
          by {change.changedBy.fullName}, {new Date(change.createdAt).toLocaleString()}
        </span>
      </div>
      {change.kind === 'MOVED' ? (
        <p className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted-foreground line-through">{placeText(change.from)}</span>
          <ArrowRight className="size-3.5" aria-hidden />
          <span>{placeText(change.to)}</span>
        </p>
      ) : (
        <p>{placeText(change.from)}</p>
      )}
      {change.reason ? <p className="text-muted-foreground">“{change.reason}”</p> : null}
    </li>
  );
}

function Field({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm font-medium">
      {label}
      {children}
      {error ? <span className="text-destructive text-xs font-normal">{error}</span> : null}
    </label>
  );
}

const overlaps = (aStart: string, aEnd: string, bStart: string, bEnd: string) =>
  toMinutes(aStart) < toMinutes(bEnd) && toMinutes(bStart) < toMinutes(aEnd);

function Clashes({ clashes }: { clashes: ScheduleClash[] }) {
  return (
    <Alert variant="error">
      <p className="font-medium">The class cannot go there</p>
      <ul className="mt-1 list-disc pl-5">
        {clashes.map((c) => (
          <li key={c.message}>{c.message}</li>
        ))}
      </ul>
    </Alert>
  );
}

// ───────────────────────────── Move ─────────────────────────────

function MoveForm({
  detail,
  onDone,
}: {
  detail: SessionDetail;
  onDone: (message: string) => void;
}) {
  const s = detail.session;
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    date: s.date,
    start: s.start,
    end: s.end,
    roomId: s.room?.id ?? '',
    location: s.room ? '' : (s.location ?? ''),
    reason: '',
  });
  const [checked, setChecked] = useState<{ ok: boolean; clashes: ScheduleClash[] } | null>(null);
  const edit = (patch: Partial<typeof form>) => {
    setForm({ ...form, ...patch });
    setChecked(null);
  };
  const body = (): MoveSessionRequest => ({
    date: form.date,
    start: form.start,
    end: form.end,
    roomId: form.roomId || null,
    location: form.roomId ? null : form.location || null,
    reason: form.reason || null,
  });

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
      if (!timesValid) continue;
      const cls = r.busy.find(
        (x) => x.id !== s.id && overlaps(x.start, x.end, form.start, form.end),
      );
      const held = r.reserved.find((x) => overlaps(x.start, x.end, form.start, form.end));
      states.set(
        r.room.id,
        cls
          ? `${cls.course.code} ${clock(cls.start)}–${clock(cls.end)}`
          : held
            ? `reserved ${clock(held.start)}–${clock(held.end)}`
            : null,
      );
    }
    return states;
  }, [availability.data, form.start, form.end, timesValid, s.id]);

  const check = useMutation({
    mutationFn: () =>
      apiRequest(`/routine/sessions/${s.id}/check`, {
        method: 'POST',
        body: body(),
        schema: scheduleCheckSchema,
      }),
    onSuccess: (result) => setChecked(result),
  });
  const move = useMutation({
    mutationFn: () =>
      apiRequest(`/routine/sessions/${s.id}/move`, {
        method: 'POST',
        body: body(),
        schema: classSessionSchema,
      }),
    onSuccess: async (moved) => {
      await queryClient.invalidateQueries({ queryKey: ['routine'] });
      await queryClient.invalidateQueries({ queryKey: ['rooms'] });
      onDone(
        `Moved to ${dayTitle(moved.date)}, ${clock(moved.start)}–${clock(moved.end)}${moved.room ? `, ${roomLabel(moved.room)}` : ''}.`,
      );
    },
    onError: (error) => {
      if (
        error instanceof ApiError &&
        error.code === 'SCHEDULE_CONFLICT' &&
        Array.isArray(error.details)
      ) {
        setChecked({ ok: false, clashes: error.details as ScheduleClash[] });
      }
    },
  });
  const failed = check.error ?? move.error;
  const fieldError = (path: string) =>
    failed instanceof ApiError
      ? failed.fieldErrors.find((e) => e.path === path)?.message
      : undefined;

  function submit(event: FormEvent) {
    event.preventDefault();
    check.mutate();
  }

  const elsewhere = form.roomId === '';
  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Date" error={fieldError('date')}>
          <Input
            type="date"
            value={form.date}
            min={detail.today}
            max={detail.semester.endDate ?? undefined}
            onChange={(e) => edit({ date: e.target.value })}
            required
          />
        </Field>
        <Field label="From" error={fieldError('start')}>
          <Input
            type="time"
            step={300}
            value={form.start}
            onChange={(e) => edit({ start: e.target.value })}
            required
          />
        </Field>
        <Field label="To" error={fieldError('end')}>
          <Input
            type="time"
            step={300}
            value={form.end}
            onChange={(e) => edit({ end: e.target.value })}
            required
          />
        </Field>
      </div>
      {!detail.official ? (
        <p className="text-muted-foreground -mt-2 text-xs">
          On a working day, within class hours ({clock(detail.periods[0]!.start)}–
          {clock(detail.periods.at(-1)!.end)}).
        </p>
      ) : null}
      <Field label="Room" error={fieldError('roomId')}>
        <Select value={form.roomId} onChange={(e) => edit({ roomId: e.target.value })}>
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
          <option value="">Somewhere else (not one of our rooms)</option>
        </Select>
      </Field>
      {elsewhere ? (
        <Field label="Where" error={fieldError('location')}>
          <Input
            value={form.location}
            maxLength={60}
            placeholder="EEE building, Room 210"
            onChange={(e) => edit({ location: e.target.value })}
          />
        </Field>
      ) : null}
      <Field label="Reason (shown to the students and teachers)" error={fieldError('reason')}>
        <Input
          value={form.reason}
          maxLength={300}
          placeholder="Agreed with the teacher: they have a meeting at the usual time"
          onChange={(e) => edit({ reason: e.target.value })}
        />
      </Field>

      {checked && !checked.ok ? <Clashes clashes={checked.clashes} /> : null}
      {checked?.ok ? (
        <Alert variant="success">
          <p className="font-medium">Available.</p>
          <p>
            {placeText({
              date: form.date,
              start: form.start,
              end: form.end,
              room: availability.data?.rooms.find((r) => r.room.id === form.roomId)?.room ?? null,
              location: form.roomId ? null : form.location,
            })}{' '}
            is free for this class, its teachers and its students. Confirm to move it; it is checked
            once more at that moment.
          </p>
        </Alert>
      ) : null}
      {failed &&
      !(
        failed instanceof ApiError &&
        (failed.fieldErrors.length > 0 || failed.code === 'SCHEDULE_CONFLICT')
      ) ? (
        <Alert variant="error">{errorMessage(failed)}</Alert>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {checked?.ok ? (
          <Button onClick={() => move.mutate()} disabled={move.isPending}>
            <MoveRight aria-hidden /> {move.isPending ? 'Moving…' : 'Confirm the move'}
          </Button>
        ) : (
          <Button type="submit" disabled={check.isPending}>
            <CircleCheck aria-hidden /> {check.isPending ? 'Checking…' : 'Check availability'}
          </Button>
        )}
      </div>
    </form>
  );
}

// ───────────────────────────── Cancel / restore ─────────────────────────────

function CancelForm({
  detail,
  onDone,
}: {
  detail: SessionDetail;
  onDone: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const cancel = useMutation({
    mutationFn: () =>
      apiRequest(`/routine/sessions/${detail.session.id}/cancel`, {
        method: 'POST',
        body: { reason },
        schema: classSessionSchema,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['routine'] });
      await queryClient.invalidateQueries({ queryKey: ['rooms'] });
      onDone('The class is cancelled and its room is free.');
    },
  });
  const fieldError =
    cancel.error instanceof ApiError
      ? cancel.error.fieldErrors.find((e) => e.path === 'reason')?.message
      : undefined;
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        cancel.mutate();
      }}
      noValidate
    >
      <Field label="Why is it cancelled? (students see this)" error={fieldError}>
        <Input
          value={reason}
          maxLength={300}
          placeholder="The teacher is at a conference"
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
      {cancel.isError && !fieldError ? (
        <Alert variant="error">{errorMessage(cancel.error)}</Alert>
      ) : null}
      <div>
        <Button type="submit" variant="destructive" disabled={cancel.isPending}>
          <CalendarX2 aria-hidden /> {cancel.isPending ? 'Cancelling…' : 'Cancel this class'}
        </Button>
      </div>
    </form>
  );
}

function RestoreButton({
  detail,
  onDone,
}: {
  detail: SessionDetail;
  onDone: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const restore = useMutation({
    mutationFn: () =>
      apiRequest(`/routine/sessions/${detail.session.id}/restore`, {
        method: 'POST',
        body: {},
        schema: classSessionSchema,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['routine'] });
      await queryClient.invalidateQueries({ queryKey: ['rooms'] });
      onDone('The class is back on.');
    },
  });
  const clashes =
    restore.error instanceof ApiError && Array.isArray(restore.error.details)
      ? (restore.error.details as ScheduleClash[])
      : null;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm">
        The class is cancelled. If it is on after all, restore it at its time and room.
      </p>
      {clashes ? (
        <Clashes clashes={clashes} />
      ) : restore.isError ? (
        <Alert variant="error">{errorMessage(restore.error)}</Alert>
      ) : null}
      <div>
        <Button onClick={() => restore.mutate()} disabled={restore.isPending}>
          <Undo2 aria-hidden /> {restore.isPending ? 'Restoring…' : 'Restore the class'}
        </Button>
      </div>
    </div>
  );
}

// ───────────────────────────── Page ─────────────────────────────

export function SessionPage() {
  const { sessionId = '' } = useParams();
  const [mode, setMode] = useState<'move' | 'cancel' | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const detail = useQuery({
    queryKey: ['routine', 'session', sessionId],
    queryFn: ({ signal }) =>
      apiRequest(`/routine/sessions/${sessionId}`, { schema: sessionDetailSchema, signal }),
  });
  const data = detail.data;
  const finish = (message: string) => {
    setMode(null);
    setDone(message);
  };

  if (detail.isPending)
    return (
      <Page title="Class">
        <Loading />
      </Page>
    );
  if (detail.isError || !data) {
    return (
      <Page title="Class">
        <BackLink to="/routine">Routine</BackLink>
        <Alert variant="error">{errorMessage(detail.error)}</Alert>
      </Page>
    );
  }
  const s = data.session;
  const cancelled = s.status === 'CANCELLED';

  return (
    <Page
      title={`${s.course.code}${s.section ? ` · section ${s.section}` : ''}`}
      description={s.course.title}
    >
      <BackLink to="/routine">Routine</BackLink>
      {done ? <Alert variant="success">{done}</Alert> : null}
      <Card className="flex flex-col gap-2 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-lg font-semibold">
            {placeText({
              date: s.date,
              start: s.start,
              end: s.end,
              room: s.room,
              location: s.location,
            })}
          </p>
          {cancelled ? <Badge variant="destructive">Cancelled</Badge> : null}
          {s.isModified && !cancelled ? <Badge variant="warning">Changed</Badge> : null}
        </div>
        <ChangeNote session={s} />
        <p className="text-muted-foreground text-sm">
          {batchSemester(s.semester)}
          {s.teachers.length > 0 ? ` · ${teachersOf(s)}` : ''}
        </p>
      </Card>

      {s.canChange ? (
        <section className="flex flex-col gap-3">
          <h2 className="font-semibold">Change this class</h2>
          {cancelled ? (
            <RestoreButton detail={data} onDone={finish} />
          ) : (
            <>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant={mode === 'move' ? 'default' : 'outline'}
                  onClick={() => setMode(mode === 'move' ? null : 'move')}
                >
                  <MoveRight aria-hidden /> Move to another time or room
                </Button>
                <Button
                  variant={mode === 'cancel' ? 'destructive' : 'outline'}
                  onClick={() => setMode(mode === 'cancel' ? null : 'cancel')}
                >
                  <CalendarX2 aria-hidden /> Cancel
                </Button>
              </div>
              {mode === 'move' ? (
                <Card className="p-4">
                  <MoveForm
                    key={`${s.date}${s.start}${s.room?.id}`}
                    detail={data}
                    onDone={finish}
                  />
                </Card>
              ) : null}
              {mode === 'cancel' ? (
                <Card className="p-4">
                  <CancelForm detail={data} onDone={finish} />
                </Card>
              ) : null}
              <p className="text-muted-foreground text-xs">
                Agree the change with the teacher first. Only this one class changes; the weekly
                routine stays as it is.
              </p>
            </>
          )}
        </section>
      ) : null}

      <section className="flex flex-col gap-2">
        <h2 className="flex items-center gap-2 font-semibold">
          <History className="size-4" aria-hidden /> History
        </h2>
        {data.history.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            Not changed; the class is as the weekly routine has it.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {data.history.map((c) => (
              <HistoryItem key={c.id} change={c} />
            ))}
          </ul>
        )}
      </section>
    </Page>
  );
}
