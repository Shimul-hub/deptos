import ExcelJS from 'exceljs';
import { IMPORT_MAX_ROWS } from '@damp/shared';
import { AppError } from '../../../lib/errors';

export interface TableRow {
  /** 1-based row number as shown in the spreadsheet program. */
  rowNumber: number;
  cells: string[];
}

export interface Table {
  sheetName: string;
  sheetNames: string[];
  rows: TableRow[];
}

const fileError = (message: string) => AppError.badRequest(message, [{ path: 'file', message }]);

/** Turns any spreadsheet cell value into the text a person sees in the cell. */
function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number') {
    // Registration and phone numbers are stored as numbers; never use exponent form.
    return Number.isInteger(value) ? value.toFixed(0) : String(value);
  }
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    const cell = value as {
      richText?: { text: string }[];
      text?: unknown;
      hyperlink?: unknown;
      result?: unknown;
      error?: unknown;
    };
    if (Array.isArray(cell.richText)) return cell.richText.map((part) => part.text).join('');
    if (cell.text !== undefined) {
      // A hyperlink cell: prefer what is displayed, fall back to the address.
      const shown = cellText(cell.text);
      if (shown.trim() !== '') return shown;
      return typeof cell.hyperlink === 'string' ? cell.hyperlink.replace(/^mailto:/i, '') : '';
    }
    if (cell.result !== undefined) return cellText(cell.result);
    if (cell.error !== undefined) return '';
  }
  return '';
}

const clean = (text: string) => text.replace(/\s+/g, ' ').trim();

async function readXlsx(buffer: Buffer, wantedSheet?: string): Promise<Table> {
  const workbook = new ExcelJS.Workbook();
  try {
    // exceljs wants its own Buffer typing; the Node buffer is compatible.
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw fileError('This file could not be read as an Excel workbook. Save it again as .xlsx.');
  }

  const sheetNames = workbook.worksheets.map((sheet) => sheet.name);
  if (sheetNames.length === 0) throw fileError('The workbook has no sheets.');
  const sheet = wantedSheet
    ? workbook.worksheets.find((candidate) => candidate.name === wantedSheet)
    : workbook.worksheets[0];
  if (!sheet) throw fileError(`The workbook has no sheet called "${wantedSheet}".`);

  const rows: TableRow[] = [];
  const columnCount = Math.min(sheet.columnCount, 60);
  // rowCount can include a long tail of formatted-but-empty rows; eachRow skips those.
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    const cells: string[] = [];
    for (let column = 1; column <= columnCount; column++) {
      cells.push(clean(cellText(row.getCell(column).value)));
    }
    if (cells.some((cell) => cell !== '')) rows.push({ rowNumber, cells });
  });

  return { sheetName: sheet.name, sheetNames, rows };
}

/** Minimal RFC 4180 parser: quoted fields, doubled quotes, any line ending. */
function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"' && field === '') {
      quoted = true;
    } else if (char === delimiter) {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function readCsv(buffer: Buffer): Table {
  const decoded = buffer.toString('utf8');
  // Drop the byte-order mark that Excel puts at the start of CSV files.
  const text = decoded.charCodeAt(0) === 0xfeff ? decoded.slice(1) : decoded;
  if (text.includes('\u0000')) throw fileError('This does not look like a text CSV file.');

  // Spreadsheet programs export with comma, semicolon or tab depending on locale.
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = [',', ';', '\t']
    .map((candidate) => ({ candidate, count: firstLine.split(candidate).length }))
    .sort((a, b) => b.count - a.count)[0]!.candidate;

  const rows: TableRow[] = [];
  parseDelimited(text, delimiter).forEach((cells, index) => {
    const cleaned = cells.map(clean);
    if (cleaned.some((cell) => cell !== '')) rows.push({ rowNumber: index + 1, cells: cleaned });
  });
  return { sheetName: 'CSV', sheetNames: ['CSV'], rows };
}

/** Reads an uploaded .xlsx or .csv file into rows of text. */
export async function readTable(
  buffer: Buffer,
  fileName: string,
  wantedSheet?: string,
): Promise<Table> {
  const extension = fileName.toLowerCase().split('.').pop() ?? '';
  // .xlsx files are ZIP archives and start with "PK".
  const isZip = buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;

  let table: Table;
  if (extension === 'xlsx' && isZip) {
    table = await readXlsx(buffer, wantedSheet);
  } else if (extension === 'csv' && !isZip) {
    table = readCsv(buffer);
  } else if (extension === 'xls') {
    throw fileError('Old .xls files are not supported. Open it in Excel and save as .xlsx.');
  } else if (extension === 'pdf') {
    throw fileError('Lists cannot be read from a PDF. Upload the list as .xlsx or .csv.');
  } else {
    throw fileError('Upload an Excel (.xlsx) or CSV (.csv) file.');
  }

  if (table.rows.length === 0) throw fileError('The file is empty.');
  if (table.rows.length > IMPORT_MAX_ROWS + 20) {
    throw fileError(`The file has too many rows. The limit is ${IMPORT_MAX_ROWS}.`);
  }
  return table;
}
