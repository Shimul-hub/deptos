import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle, Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import {
  ROOM_TYPES,
  createRoomRequestSchema,
  roomListSchema,
  roomSchema,
  updateRoomRequestSchema,
  type Room,
  type RoomType,
} from '@damp/shared';
import { FormDialog } from '@/components/form-dialog';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SelectField } from '@/components/ui/select';
import { Page } from '@/layout/page';
import { apiRequest, errorMessage } from '@/lib/api';
import { formValues, issuesToErrors, serverFieldErrors, type FieldErrors } from '@/lib/form-errors';
import { Loading, tableHeadClass, tdClass, thClass } from '../academics/shared';

export const ROOMS_KEY = ['admin', 'rooms'] as const;

export const roomTypeLabels: Record<RoomType, string> = {
  CLASSROOM: 'Classroom',
  GALLERY: 'Gallery',
  LAB: 'Lab',
  SEMINAR_ROOM: 'Seminar room',
  OTHER: 'Other',
};

function RoomDialog({
  room,
  open,
  onOpenChange,
}: {
  room: Room | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [errors, setErrors] = useState<FieldErrors>({});
  const save = useMutation({
    mutationFn: (body: unknown) =>
      apiRequest<Room>(room ? `/admin/rooms/${room.id}` : '/admin/rooms', {
        method: room ? 'PATCH' : 'POST',
        body,
        schema: roomSchema,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ROOMS_KEY });
      onOpenChange(false);
    },
    onError: (error) => setErrors(serverFieldErrors(error)),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values: Record<string, unknown> = formValues(event.currentTarget);
    if (room) values.isActive = values.isActive === 'on';
    const parsed = room
      ? updateRoomRequestSchema.safeParse(values)
      : createRoomRequestSchema.safeParse(values);
    if (!parsed.success) return setErrors(issuesToErrors(parsed.error));
    setErrors({});
    save.mutate(parsed.data);
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={(value) => {
        if (!value) {
          setErrors({});
          save.reset();
        }
        onOpenChange(value);
      }}
      title={room ? `Edit room ${room.code}` : 'Add room'}
      description='Write the room the way people say it: "603" (from "Room 603"), "Gallery 2", "Lab A107".'
    >
      <form
        key={room?.id ?? 'new'}
        noValidate
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={submit}
      >
        {save.isError && Object.keys(errors).length === 0 ? (
          <Alert variant="error" className="sm:col-span-2">
            {errorMessage(save.error)}
          </Alert>
        ) : null}
        <FormField label="Room" name="code" defaultValue={room?.code} error={errors.code} />
        <SelectField
          label="Type"
          name="type"
          defaultValue={room?.type ?? 'CLASSROOM'}
          error={errors.type}
        >
          {ROOM_TYPES.map((type) => (
            <option key={type} value={type}>
              {roomTypeLabels[type]}
            </option>
          ))}
        </SelectField>
        <FormField
          label="Capacity (optional)"
          name="capacity"
          inputMode="numeric"
          defaultValue={room?.capacity ?? ''}
          error={errors.capacity}
        />
        <FormField
          label="Other name (optional)"
          name="name"
          placeholder="Software Lab"
          defaultValue={room?.name ?? ''}
          error={errors.name}
        />
        <FormField
          label="Building (optional)"
          name="building"
          defaultValue={room?.building ?? ''}
          error={errors.building}
        />
        <FormField
          label="Floor (optional)"
          name="floor"
          inputMode="numeric"
          defaultValue={room?.floor ?? ''}
          error={errors.floor}
        />
        <FormField
          label="Notes (optional)"
          name="notes"
          defaultValue={room?.notes ?? ''}
          error={errors.notes}
          className="sm:col-span-2"
        />
        {room ? (
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input
              type="checkbox"
              name="isActive"
              defaultChecked={room.isActive}
              className="accent-primary size-4"
            />
            In use (retired rooms cannot be given new classes)
          </label>
        ) : null}
        <Button type="submit" className="sm:col-span-2" disabled={save.isPending}>
          {save.isPending ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
          {room ? 'Save changes' : 'Add room'}
        </Button>
      </form>
    </FormDialog>
  );
}

export function RoomsPage() {
  const [includeInactive, setIncludeInactive] = useState(false);
  const [editing, setEditing] = useState<Room | null>(null);
  const [adding, setAdding] = useState(false);
  const rooms = useQuery({
    queryKey: [...ROOMS_KEY, includeInactive],
    queryFn: ({ signal }) =>
      apiRequest(`/admin/rooms${includeInactive ? '?includeInactive=true' : ''}`, {
        schema: roomListSchema,
        signal,
      }),
  });

  return (
    <Page
      title="Rooms"
      description="Rooms the department schedules classes in. Classes held in another department's room are written as a location instead."
      actions={
        <Button onClick={() => setAdding(true)}>
          <Plus aria-hidden /> Add room
        </Button>
      }
    >
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="accent-primary size-4"
          checked={includeInactive}
          onChange={(event) => setIncludeInactive(event.target.checked)}
        />
        Show retired rooms
      </label>
      {rooms.isPending ? <Loading /> : null}
      {rooms.isError ? <Alert variant="error">{errorMessage(rooms.error)}</Alert> : null}
      {rooms.data?.items.length === 0 ? (
        <p className="text-muted-foreground py-8 text-center text-sm">No rooms yet.</p>
      ) : null}
      {rooms.data && rooms.data.items.length > 0 ? (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className={tableHeadClass}>
                <tr>
                  <th scope="col" className={thClass}>
                    Room
                  </th>
                  <th scope="col" className={thClass}>
                    Type
                  </th>
                  <th scope="col" className={thClass}>
                    Capacity
                  </th>
                  <th scope="col" className={thClass}>
                    Where
                  </th>
                  <th scope="col" className={thClass}>
                    Weekly classes
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rooms.data.items.map((room) => (
                  <tr key={room.id} className="hover:bg-accent/50">
                    <td className={tdClass}>
                      <button
                        type="button"
                        className="font-medium underline-offset-4 hover:underline"
                        onClick={() => setEditing(room)}
                      >
                        {room.code}
                      </button>
                      {room.name ? (
                        <span className="text-muted-foreground"> · {room.name}</span>
                      ) : null}
                      {room.isActive ? null : (
                        <Badge variant="outline" className="ml-2">
                          Retired
                        </Badge>
                      )}
                    </td>
                    <td className={tdClass}>{roomTypeLabels[room.type]}</td>
                    <td className={`${tdClass} tabular-nums`}>{room.capacity ?? '—'}</td>
                    <td className={`${tdClass} text-muted-foreground`}>
                      {[room.building, room.floor !== null ? `floor ${room.floor}` : null]
                        .filter(Boolean)
                        .join(', ') || '—'}
                    </td>
                    <td className={`${tdClass} tabular-nums`}>{room.routineEntryCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}
      <RoomDialog room={null} open={adding} onOpenChange={setAdding} />
      <RoomDialog
        room={editing}
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
      />
    </Page>
  );
}
