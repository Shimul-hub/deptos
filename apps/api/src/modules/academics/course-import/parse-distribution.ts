// Reads a "course distribution" sheet like the department's Courses.xlsx:
//
//   Sem./ Session | Course        | Title                 | Hrs | Cr  | (teacher) | (teacher)
//   1/1(2025-26)  | CSE 06131133  | Structured Program... | 3+0 | 3   | MHM       | MAC
//                 | CSE 06131134  | ...Lab                | 0+6 | 3   | MHM       | MAC
//   2/1 (2024-25) | CSE 0613 2133 | Object Oriented ...   | 3+0 | 3   | MER       | FIF
//   ...
//   Non-Major Course Distribution
//   Semester/ Session | Course | Title | Hrs | Cr
//   1/1 (2025-26)
//   EEE           | CSE 00111103E | Introduction to ...   | 2+0 | 2   | MSI       | MSC
//
// In the major part the semester applies to the home department's batch of
// that session. In the non-major part a department code in the first column
// says whose students take the course.
import { normalizeCourseCode } from '@damp/shared';
import { AppError } from '../../../lib/errors';
import { cleanInitials } from '../../admin/import/normalize';
import type { Table, TableRow } from '../../admin/import/spreadsheet';

export interface SemesterRef {
  yearLevel: number;
  term: number;
  session: string;
  section: string;
}

export interface DistributionRow {
  rowNumber: number;
  semester: SemesterRef | null;
  /** Department whose students take the course. */
  audience: string | null;
  code: string | null;
  title: string;
  credits: number | null;
  theoryHours: number | null;
  labHours: number | null;
  hoursText: string | null;
  teachers: string[];
  errors: string[];
  warnings: string[];
}

export const semesterLabel = (s: SemesterRef) =>
  `${s.yearLevel}/${s.term} (${s.session})${s.section ? ` ${s.section}` : ''}`;

const normalizeHeading = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** "3/2(2022-23)", "3/2 (2022-2023) A", "3-2 2022-23" → year 3, term 2, session 2022-23. */
export function parseSemesterLabel(text: string): SemesterRef | null {
  const match =
    /^\s*([1-4])\s*[/-]\s*([12])\s*\(?\s*(\d{4})\s*[-–]\s*(\d{2}|\d{4})\s*\)?\s*([A-Za-z])?\s*$/.exec(
      text,
    );
  if (!match) return null;
  const first = Number(match[3]);
  const second = Number(match[4]!.slice(-2));
  if ((first + 1) % 100 !== second) return null;
  return {
    yearLevel: Number(match[1]),
    term: Number(match[2]),
    session: `${first}-${String(second).padStart(2, '0')}`,
    section: (match[5] ?? '').toUpperCase(),
  };
}

/** "3+0" → 3 theory, 0 lab. */
function parseHours(text: string): { theory: number; lab: number } | null {
  const match = /^\s*(\d+(?:\.\d+)?)\s*\+\s*(\d+(?:\.\d+)?)\s*$/.exec(text);
  return match ? { theory: Number(match[1]), lab: Number(match[2]) } : null;
}

interface Columns {
  semester: number;
  code: number;
  title: number;
  hours: number | null;
  credits: number;
  teachers: number[];
}

function findColumns(row: TableRow): Columns | null {
  const headings = row.cells.map(normalizeHeading);
  const find = (...names: string[]) => headings.findIndex((h) => names.includes(h));
  const code = find('course', 'course code', 'code', 'course no');
  const title = find('title', 'course title', 'course name', 'name');
  const credits = find('cr', 'credit', 'credits', 'credit hours', 'credit hour');
  if (code === -1 || title === -1 || credits === -1) return null;

  const semester = headings.findIndex((h) => h.startsWith('sem') || h === 'session');
  const hours = find('hrs', 'hours', 'contact hours', 'hrs week', 'hours week');
  const named = headings.flatMap((h, i) => (/teacher|instructor/.test(h) ? [i] : []));
  return {
    semester: semester === -1 ? 0 : semester,
    code,
    title,
    hours: hours === -1 ? null : hours,
    credits,
    // Unnamed columns right after the credits hold the teachers' initials.
    teachers: named.length > 0 ? named : [credits + 1, credits + 2],
  };
}

export interface ParsedDistribution {
  rows: DistributionRow[];
  /** Things left out on purpose, explained for the administrator. */
  notes: string[];
}

export function parseDistribution(table: Table, homeCode: string): ParsedDistribution {
  const headerIndex = table.rows.findIndex((row) => findColumns(row) !== null);
  if (headerIndex === -1) {
    const message =
      'Could not find a heading row with "Course", "Title" and "Cr" (credits). Check that this is a course distribution sheet.';
    throw AppError.badRequest(message, [{ path: 'file', message }]);
  }
  const columns = findColumns(table.rows[headerIndex]!)!;

  let nonMajor = false;
  let skipping = false;
  const notes: string[] = [];
  let semester: SemesterRef | null = null;
  let audience: string | null = homeCode;
  const rows: DistributionRow[] = [];

  for (const source of table.rows.slice(headerIndex + 1)) {
    const cell = (index: number | null) => (index === null ? '' : (source.cells[index] ?? ''));
    const first = cell(columns.semester);
    const code = cell(columns.code);

    // Section titles and repeated heading rows.
    const firstWords = normalizeHeading(source.cells[0] ?? '');
    if (/^(masters?|post ?graduate|mphil|phd)( |$)/.test(firstWords)) {
      skipping = true;
      notes.push(
        `The Masters part of the sheet (from row ${source.rowNumber}) was left out: this system covers the four undergraduate years.`,
      );
      continue;
    }
    if (/non ?major/.test(firstWords)) {
      skipping = false;
      nonMajor = true;
      semester = null;
      audience = null;
      continue;
    }
    if (/^major course/.test(firstWords)) {
      skipping = false;
      nonMajor = false;
      semester = null;
      audience = homeCode;
      continue;
    }
    if (skipping || findColumns(source)) continue;

    const parsedSemester = first ? parseSemesterLabel(first) : null;
    const departmentCell = /^[A-Z]{2,6}$/.test(first) ? first : null;
    if (parsedSemester) {
      semester = parsedSemester;
      if (nonMajor) audience = null;
    } else if (nonMajor && departmentCell) {
      audience = departmentCell;
    }

    const title = cell(columns.title);
    if (!code && !title) continue;

    const row: DistributionRow = {
      rowNumber: source.rowNumber,
      semester,
      audience,
      code: null,
      title,
      credits: null,
      theoryHours: null,
      labHours: null,
      hoursText: cell(columns.hours) || null,
      teachers: [],
      errors: [],
      warnings: [],
    };
    rows.push(row);

    if (first && !parsedSemester && !(nonMajor && departmentCell)) {
      row.warnings.push(`"${first}" in the first column was not understood and was ignored.`);
    }
    if (!semester)
      row.errors.push('There is no semester heading (like 3/2 (2022-23)) above this row.');
    if (!audience) {
      row.errors.push(
        'It is not clear whose students take this course. Put the department code (like EEE) in the first column.',
      );
    }

    row.code = code ? normalizeCourseCode(code) : null;
    if (!code) row.errors.push('The course code is missing.');
    else if (!row.code) row.errors.push(`"${code}" is not a course code.`);
    if (title.length < 2) row.errors.push('The course title is missing.');

    const creditsText = cell(columns.credits);
    const credits = Number(creditsText);
    if (creditsText === '' || !Number.isFinite(credits) || credits <= 0 || credits > 20) {
      row.errors.push(
        creditsText ? `Credits "${creditsText}" are not a number.` : 'Credits are missing.',
      );
    } else {
      row.credits = credits;
    }

    if (row.hoursText) {
      const hours = parseHours(row.hoursText);
      if (hours) {
        row.theoryHours = hours.theory;
        row.labHours = hours.lab;
      } else {
        row.warnings.push(`Hours "${row.hoursText}" were not understood (expected like 3+0).`);
      }
    }

    for (const index of columns.teachers) {
      const raw = cell(index);
      if (!raw) continue;
      const initials = cleanInitials(raw);
      if (initials.value && !row.teachers.includes(initials.value))
        row.teachers.push(initials.value);
      else if (initials.warning) row.warnings.push(`Teacher "${raw}" is not a set of initials.`);
    }
  }

  // The same course for the same students and semester twice is a mistake in the sheet.
  const seen = new Map<string, number>();
  for (const row of rows) {
    if (row.errors.length > 0 || !row.semester) continue;
    const key = `${row.audience}|${semesterLabel(row.semester)}|${row.code}`;
    const earlier = seen.get(key);
    if (earlier !== undefined) row.errors.push(`Listed twice; see row ${earlier}.`);
    else seen.set(key, row.rowNumber);
  }
  return { rows, notes };
}
