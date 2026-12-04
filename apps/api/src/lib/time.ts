import { APP_TIME_ZONE } from '@damp/shared';

/** Offset of the time zone from UTC at an instant, in minutes (Dhaka: +360). */
function offsetMinutes(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instant));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return Math.round((asUtc - Math.floor(instant / 1000) * 1000) / 60_000);
}

/** The instant of a wall-clock time on a calendar day in the department's time zone. */
export function zonedInstant(date: string, minuteOfDay: number, timeZone = APP_TIME_ZONE): Date {
  const [year, month, day] = date.split('-').map(Number);
  const guess = Date.UTC(year!, month! - 1, day!, 0, minuteOfDay);
  const offset = offsetMinutes(guess, timeZone);
  // Re-check at the corrected instant in case the offset differs there (DST).
  const corrected = guess - offset * 60_000;
  return new Date(guess - offsetMinutes(corrected, timeZone) * 60_000);
}

/** Today's calendar date (YYYY-MM-DD) in the department's time zone. */
export function localToday(now = new Date(), timeZone = APP_TIME_ZONE): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Calendar days from `from` to `to` inclusive, as YYYY-MM-DD strings. */
export function eachDay(from: string, to: string): string[] {
  const days: string[] = [];
  for (
    let cursor = new Date(`${from}T00:00:00Z`);
    cursor <= new Date(`${to}T00:00:00Z`);
    cursor = new Date(cursor.getTime() + 86_400_000)
  ) {
    days.push(cursor.toISOString().slice(0, 10));
  }
  return days;
}

/** Minutes after local midnight of an instant on a given local day (10:30 → 630). */
export const minuteOfDay = (date: string, instant: Date) =>
  Math.round((instant.getTime() - zonedInstant(date, 0).getTime()) / 60_000);

/** Day of week of a calendar date, 0 = Sunday. */
export const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
