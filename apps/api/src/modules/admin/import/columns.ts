import { AppError } from '../../../lib/errors';
import type { Table, TableRow } from './spreadsheet';

export type ImportField =
  | 'registrationNo'
  | 'fullName'
  | 'email'
  | 'phone'
  | 'classRoll'
  | 'section'
  | 'designation'
  | 'initials'
  | 'department';

/**
 * Headings people actually use for each field. Matching ignores case,
 * punctuation and extra spaces, and must be the whole heading, so "Nickname"
 * is never mistaken for "Name".
 */
const ALIASES: Record<ImportField, string[]> = {
  registrationNo: [
    'regi no',
    'reg no',
    'regi',
    'reg',
    'registration',
    'registration no',
    'registration number',
    'student id',
    'id',
    'id no',
  ],
  fullName: ['name', 'full name', 'student name', 'teacher name', 'name of student'],
  email: ['email', 'e mail', 'email address', 'e mail address', 'mail', 'email id'],
  phone: [
    'mobile',
    'mobile no',
    'mobile number',
    'phone',
    'phone no',
    'phone number',
    'contact',
    'contact no',
    'contact number',
    'cell',
  ],
  classRoll: ['class roll', 'roll', 'roll no', 'roll number', 'serial', 'serial no', 'sl', 'sl no'],
  section: ['section', 'sec', 'group'],
  designation: ['designation', 'position', 'rank', 'post'],
  initials: ['initials', 'initial', 'short name', 'short code', 'code', 'acronym', 'short form'],
  department: ['department', 'dept', 'dept code', 'department code'],
};

const normalizeHeading = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

function matchHeadings(cells: string[]): Map<ImportField, number> {
  const found = new Map<ImportField, number>();
  cells.forEach((cell, index) => {
    const heading = normalizeHeading(cell);
    if (heading === '') return;
    for (const field of Object.keys(ALIASES) as ImportField[]) {
      if (!found.has(field) && ALIASES[field].includes(heading)) {
        found.set(field, index);
        return;
      }
    }
  });
  return found;
}

export interface DetectedColumns {
  /** Field → zero-based column index. */
  indexes: Map<ImportField, number>;
  /** Field → the heading text in the file, for showing to the administrator. */
  headings: Record<string, string>;
  ignored: string[];
  headerRowNumber: number;
  dataRows: TableRow[];
}

/**
 * Finds the heading row (it is not always the first row: files often start
 * with a title) and works out which column holds which field.
 */
export function detectColumns(table: Table, required: ImportField[]): DetectedColumns {
  let best: { row: TableRow; position: number; found: Map<ImportField, number> } | undefined;
  table.rows.slice(0, 15).forEach((row, position) => {
    const found = matchHeadings(row.cells);
    if (!best || found.size > best.found.size) best = { row, position, found };
  });

  const labels: Record<ImportField, string> = {
    registrationNo: 'Registration number',
    fullName: 'Name',
    email: 'E-mail',
    phone: 'Phone',
    classRoll: 'Class roll',
    section: 'Section',
    designation: 'Designation',
    initials: 'Initials',
    department: 'Department',
  };
  const missing = required.filter((field) => !best?.found.has(field));
  if (!best || missing.length > 0) {
    const names = missing.map((field) => `"${labels[field]}"`).join(' and ');
    const message = `Could not find a column for ${names}. Make sure the sheet has a heading row with those headings.`;
    throw AppError.badRequest(message, [{ path: 'file', message }]);
  }

  const headings: Record<string, string> = {};
  for (const [field, index] of best.found) headings[field] = best.row.cells[index] ?? '';
  const used = new Set(best.found.values());
  const ignored = best.row.cells.filter((cell, index) => cell !== '' && !used.has(index));

  return {
    indexes: best.found,
    headings,
    ignored,
    headerRowNumber: best.row.rowNumber,
    dataRows: table.rows.slice(best.position + 1),
  };
}
