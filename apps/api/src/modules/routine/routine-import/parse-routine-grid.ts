// Reads a routine grid like the department's Student.xlsx, Teacher.xlsx and
// Room.xlsx:
//
//   Day/Start |        | 09:00          | 09:45          | 10:30 | ...
//   Day/End   |        | 09:45          | 10:30          | 11:15 | ...
//   1/1 (2025-26) A                                              ← block title
//   Sunday    | Course | ENG 0231 1011D | EEE 0713 1109D | ...
//             | Room   | Room 629       | Room 629       | ...
//             | Teacher| ENG            | EEE            | ...
//   Monday    | Course | ...
//
// A block is one batch section, one teacher or one room, depending on the
// file. A class that runs over several periods repeats in each of them (or is
// one merged cell); adjacent identical cells become one class.
import { AppError } from '../../../lib/errors';
import type { Table, TableRow } from '../../admin/import/spreadsheet';

export interface GridClass {
  day: number;
  startMinute: number;
  endMinute: number;
  /** As written in the sheet. */
  course: string;
  room: string;
  teacher: string;
  /** Spreadsheet row of the "Course" line, for messages. */
  rowNumber: number;
}

export interface GridBlock {
  title: string;
  rowNumber: number;
  classes: GridClass[];
}

export interface RoutineGrid {
  periods: { startMinute: number; endMinute: number }[];
  blocks: GridBlock[];
}

const DAYS: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};

const dayOf = (text: string): number | null => DAYS[text.trim().toLowerCase()] ?? null;

/**
 * "1899-12-30T09:45:00.000Z" (how Excel times arrive), "9:45", "09.45",
 * "1:45 PM" → minutes after midnight. Times before 8 without AM/PM are taken
 * as afternoon, the way a printed routine writes "1:45".
 */
export function parseClock(text: string): number | null {
  const iso = /T(\d{2}):(\d{2})/.exec(text);
  if (iso) return Number(iso[1]) * 60 + Number(iso[2]);
  const match = /^(\d{1,2})\s*[:.]\s*(\d{2})\s*(am|pm|a\.m\.|p\.m\.)?$/i.exec(text.trim());
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  const suffix = match[3]?.toLowerCase().replace(/\./g, '');
  if (suffix === 'pm' && hours < 12) hours += 12;
  else if (suffix === 'am' && hours === 12) hours = 0;
  else if (!suffix && hours < 8) hours += 12;
  return hours * 60 + minutes;
}

const label = (row: TableRow, index: number) => (row.cells[index] ?? '').trim().toLowerCase();

function fail(message: string): never {
  throw AppError.badRequest(message, [{ path: 'file', message }]);
}

export function parseRoutineGrid(table: Table): RoutineGrid {
  const startRow = table.rows.find((row) => /^day\s*\/\s*start$/.test(label(row, 0)));
  const endRow = table.rows.find((row) => /^day\s*\/\s*end$/.test(label(row, 0)));
  if (!startRow || !endRow) {
    fail('The routine needs a "Day/Start" row and a "Day/End" row with the period times.');
  }

  // Column → period times.
  const columns = new Map<number, { startMinute: number; endMinute: number }>();
  startRow.cells.forEach((text, column) => {
    if (column === 0 || text === '') return;
    const startMinute = parseClock(text);
    const endMinute = parseClock(endRow.cells[column] ?? '');
    if (startMinute === null || endMinute === null || endMinute <= startMinute) return;
    columns.set(column, { startMinute, endMinute });
  });
  if (columns.size === 0)
    fail('No period times could be read from the "Day/Start" and "Day/End" rows.');

  const blocks: GridBlock[] = [];
  let block: GridBlock | null = null;
  let pending: { day: number; course: TableRow; room?: TableRow; teacher?: TableRow } | null = null;

  const flush = () => {
    if (!pending || !block) {
      pending = null;
      return;
    }
    const found: (GridClass & { column: number })[] = [];
    for (const [column, period] of [...columns].sort((a, b) => a[0] - b[0])) {
      const course = pending.course.cells[column] ?? '';
      if (course === '') continue;
      const room = pending.room?.cells[column] ?? '';
      const teacher = pending.teacher?.cells[column] ?? '';
      const previous = found.at(-1);
      if (
        previous &&
        previous.column === column - 1 &&
        previous.endMinute === period.startMinute &&
        previous.course === course &&
        previous.room === room &&
        previous.teacher === teacher
      ) {
        previous.endMinute = period.endMinute;
        previous.column = column;
        continue;
      }
      found.push({
        column,
        day: pending.day,
        ...period,
        course,
        room,
        teacher,
        rowNumber: pending.course.rowNumber,
      });
    }
    block.classes.push(...found.map(({ column: _column, ...rest }) => rest));
    pending = null;
  };

  for (const row of table.rows) {
    if (row === startRow || row === endRow) continue;
    const first = row.cells[0] ?? '';
    const second = label(row, 1);
    const day = first ? dayOf(first) : null;

    if (day !== null && second === 'course') {
      flush();
      pending = { day, course: row };
    } else if (first === '' && second === 'room' && pending) {
      pending.room = row;
    } else if (first === '' && second === 'teacher' && pending) {
      pending.teacher = row;
    } else if (
      first !== '' &&
      day === null &&
      (second === '' || second === first.toLowerCase()) &&
      row.cells.slice(2).every((cell) => cell === '')
    ) {
      // A block title ("1/1 (2025-26) A", "MSR", "Gallery 2"). A row listing
      // many names across the columns is an index, not a title.
      flush();
      block = { title: first, rowNumber: row.rowNumber, classes: [] };
      blocks.push(block);
    }
  }
  flush();

  return {
    periods: [...columns.values()].sort((a, b) => a.startMinute - b.startMinute),
    blocks,
  };
}
