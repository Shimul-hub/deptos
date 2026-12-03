// Cleaning of values typed by hand into spreadsheets. Each function returns
// the cleaned value plus, when something had to be dropped, a note for the
// administrator.

export interface Cleaned<T> {
  value: T;
  warning?: string;
}

function titleCaseWord(word: string): string {
  // Capitalise after hyphens, apostrophes and full stops too: "AL-AMIN" → "Al-Amin".
  return word.toLowerCase().replace(/(^|[-'’.])([a-z])/g, (_, lead: string, letter: string) => {
    return lead + letter.toUpperCase();
  });
}

/**
 * Collapses spaces. A name written entirely in capitals ("MD. DELWAR JAHAN")
 * becomes normal capitalisation ("Md. Delwar Jahan") when `properCase` is on;
 * names already in mixed case are left exactly as typed.
 */
export function cleanName(raw: string, properCase: boolean): string {
  const name = raw.replace(/\s+/g, ' ').trim();
  if (!properCase) return name;
  const hasLetters = /[A-Za-z]/.test(name);
  const allCaps = hasLetters && name === name.toUpperCase();
  const allLower = hasLetters && name === name.toLowerCase();
  if (!allCaps && !allLower) return name;
  return name
    .split(' ')
    .map((word) => titleCaseWord(word))
    .join(' ');
}

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function cleanEmail(raw: string): Cleaned<string | null> {
  const email = raw
    .trim()
    .replace(/^mailto:/i, '')
    .toLowerCase();
  if (email === '') return { value: null };
  if (!EMAIL_PATTERN.test(email) || email.length > 254) {
    return {
      value: null,
      warning: `"${raw.trim()}" is not a valid e-mail address and was left out.`,
    };
  }
  return { value: email };
}

/**
 * Accepts the ways Bangladeshi mobile numbers get written and stores them as
 * 01XXXXXXXXX. Other plausible numbers are kept as typed; nonsense is dropped.
 */
export function cleanPhone(raw: string): Cleaned<string | null> {
  const trimmed = raw.trim();
  if (trimmed === '') return { value: null };

  // Keep the leading number; ignore trailing notes such as "[2]".
  const lead = /^\+?[\d\s().-]+/.exec(trimmed)?.[0] ?? '';
  let digits = lead.replace(/\D/g, '');
  const hadPlus = lead.trim().startsWith('+');

  if (digits.startsWith('880') && digits.length === 13) digits = `0${digits.slice(3)}`;
  // Excel drops the leading zero of a number: 1712345678 → 01712345678.
  else if (digits.length === 10 && digits.startsWith('1')) digits = `0${digits}`;

  if (/^01[3-9]\d{8}$/.test(digits)) return { value: digits };
  if (digits.length >= 8 && digits.length <= 15) {
    return { value: hadPlus ? `+${digits}` : digits };
  }
  return { value: null, warning: `Phone number "${trimmed}" was not understood and was left out.` };
}

export function cleanRegistrationNo(raw: string): string | null {
  const value = raw.replace(/[\s-]/g, '');
  return /^[0-9]{6,12}$/.test(value) ? value : null;
}

export function cleanClassRoll(raw: string): Cleaned<number | null> {
  const trimmed = raw.trim();
  if (trimmed === '') return { value: null };
  const number = Number(trimmed);
  if (Number.isInteger(number) && number >= 1 && number <= 999) return { value: number };
  return { value: null, warning: `Class roll "${trimmed}" is not a number and was left out.` };
}

export function cleanSection(raw: string): Cleaned<string | null> {
  const value = raw
    .trim()
    .toUpperCase()
    .replace(/^SECTION\s*/, '');
  if (value === '') return { value: null };
  if (/^[A-Z]$/.test(value)) return { value };
  return {
    value: null,
    warning: `Section "${raw.trim()}" is not a single letter and was left out.`,
  };
}

export function cleanInitials(raw: string): Cleaned<string | null> {
  const value = raw.replace(/[\s.]/g, '').toUpperCase();
  if (value === '') return { value: null };
  if (/^[A-Z]{2,6}$/.test(value)) return { value };
  return {
    value: null,
    warning: `Initials "${raw.trim()}" are not 2 to 6 letters and were left out.`,
  };
}
