// Sample data for local development and demonstrations.
// Every person here is fictional and every e-mail uses the reserved
// ".example" domain, so nothing can reach a real mailbox.

import type { CourseType, RoomType } from '../generated/prisma/client';

export const EMAIL_DOMAIN = 'sust.example';

export const departments = [
  { code: 'CSE', name: 'Computer Science and Engineering' },
  { code: 'MAT', name: 'Mathematics' },
  { code: 'EEE', name: 'Electrical and Electronic Engineering' },
] as const;

export const settings: { key: string; value: unknown; description: string }[] = [
  { key: 'department.home', value: 'CSE', description: 'Department this installation serves.' },
  { key: 'academic.timeZone', value: 'Asia/Dhaka', description: 'Time zone for all schedules.' },
  {
    key: 'routine.workingDays',
    value: ['SUN', 'MON', 'TUE', 'WED', 'THU'],
    description: 'Days on which classes can be scheduled.',
  },
  {
    key: 'routine.periods',
    value: [
      { start: '09:00', end: '09:45' },
      { start: '09:45', end: '10:30' },
      { start: '10:30', end: '11:15' },
      { start: '11:15', end: '12:00' },
      { start: '12:00', end: '12:45' },
      // Lunch hour for CSE batches, but labs of other departments run through it.
      { start: '12:45', end: '13:45' },
      { start: '13:45', end: '14:30' },
      { start: '14:30', end: '15:15' },
      { start: '15:15', end: '16:00' },
    ],
    description: 'Class periods of a day, in order. Break periods cannot hold classes.',
  },
  {
    key: 'results.reviewWindowHours',
    value: 24,
    description: 'How long students can request a review after a result is published.',
  },
];

export const rooms: {
  code: string;
  name?: string;
  floor: number;
  capacity: number;
  type: RoomType;
}[] = [
  { code: '501', floor: 5, capacity: 60, type: 'CLASSROOM' },
  { code: '504', floor: 5, capacity: 80, type: 'CLASSROOM' },
  { code: '601', floor: 6, capacity: 60, type: 'CLASSROOM' },
  { code: '602', floor: 6, capacity: 60, type: 'CLASSROOM' },
  { code: '603', floor: 6, capacity: 70, type: 'CLASSROOM' },
  { code: '604', floor: 6, capacity: 50, type: 'CLASSROOM' },
  { code: 'LAB-1', name: 'Software Lab', floor: 4, capacity: 40, type: 'LAB' },
  { code: 'LAB-2', name: 'Network Lab', floor: 4, capacity: 35, type: 'LAB' },
  { code: 'SEM-1', name: 'Seminar Room', floor: 3, capacity: 120, type: 'SEMINAR_ROOM' },
];
export const ROOM_BUILDING = 'IICT Building';

export interface SeedTeacher {
  initials: string;
  fullName: string;
  designation: string;
  department: string;
  isAdmin?: boolean;
}

export const teachers: SeedTeacher[] = [
  {
    initials: 'FR',
    fullName: 'Dr. Farhana Rahman',
    designation: 'Professor and Head',
    department: 'CSE',
    isAdmin: true,
  },
  { initials: 'MK', fullName: 'Dr. Mahmudul Karim', designation: 'Professor', department: 'CSE' },
  {
    initials: 'SI',
    fullName: 'Dr. Sadia Islam',
    designation: 'Associate Professor',
    department: 'CSE',
  },
  {
    initials: 'AC',
    fullName: 'Md. Arif Chowdhury',
    designation: 'Associate Professor',
    department: 'CSE',
  },
  {
    initials: 'NJ',
    fullName: 'Nusrat Jahan',
    designation: 'Assistant Professor',
    department: 'CSE',
  },
  {
    initials: 'RH',
    fullName: 'Rakibul Hasan',
    designation: 'Assistant Professor',
    department: 'CSE',
  },
  { initials: 'TA', fullName: 'Tasnim Akter', designation: 'Lecturer', department: 'CSE' },
  { initials: 'SA', fullName: 'Sajid Ahmed', designation: 'Lecturer', department: 'CSE' },
  { initials: 'KA', fullName: 'Dr. Kamrul Alam', designation: 'Professor', department: 'MAT' },
  {
    initials: 'SS',
    fullName: 'Shirin Sultana',
    designation: 'Assistant Professor',
    department: 'EEE',
  },
];

/** Administrators who are not teachers (department technical staff). */
export const staffAdmins = [
  { fullName: 'Tanvir Hossain', email: `tanvir.hossain@${EMAIL_DOMAIN}` },
];

export interface SeedCourse {
  code: string;
  title: string;
  credits: number;
  type: CourseType;
  yearLevel: number;
  term: number;
}

export const courses: SeedCourse[] = [
  // Year 1, term 2
  { code: 'CSE 120', title: 'Data Structures', credits: 3, type: 'THEORY', yearLevel: 1, term: 2 },
  {
    code: 'CSE 121',
    title: 'Data Structures Lab',
    credits: 1.5,
    type: 'LAB',
    yearLevel: 1,
    term: 2,
  },
  {
    code: 'CSE 130',
    title: 'Discrete Mathematics',
    credits: 3,
    type: 'THEORY',
    yearLevel: 1,
    term: 2,
  },
  {
    code: 'EEE 120',
    title: 'Basic Electronics',
    credits: 3,
    type: 'THEORY',
    yearLevel: 1,
    term: 2,
  },
  {
    code: 'MAT 120',
    title: 'Linear Algebra and Calculus',
    credits: 3,
    type: 'THEORY',
    yearLevel: 1,
    term: 2,
  },
  // Year 2, term 2
  {
    code: 'CSE 220',
    title: 'Algorithm Design and Analysis',
    credits: 3,
    type: 'THEORY',
    yearLevel: 2,
    term: 2,
  },
  {
    code: 'CSE 221',
    title: 'Algorithm Design and Analysis Lab',
    credits: 1.5,
    type: 'LAB',
    yearLevel: 2,
    term: 2,
  },
  {
    code: 'CSE 230',
    title: 'Computer Architecture',
    credits: 3,
    type: 'THEORY',
    yearLevel: 2,
    term: 2,
  },
  {
    code: 'CSE 240',
    title: 'Numerical Methods',
    credits: 3,
    type: 'THEORY',
    yearLevel: 2,
    term: 2,
  },
  {
    code: 'MAT 220',
    title: 'Probability and Statistics',
    credits: 3,
    type: 'THEORY',
    yearLevel: 2,
    term: 2,
  },
  // Year 3, term 1
  {
    code: 'CSE 300',
    title: 'Theory of Computation',
    credits: 3,
    type: 'THEORY',
    yearLevel: 3,
    term: 1,
  },
  {
    code: 'CSE 305',
    title: 'Microprocessors and Interfacing',
    credits: 3,
    type: 'THEORY',
    yearLevel: 3,
    term: 1,
  },
  {
    code: 'CSE 306',
    title: 'Microprocessors and Interfacing Lab',
    credits: 1.5,
    type: 'LAB',
    yearLevel: 3,
    term: 1,
  },
  // Year 3, term 2
  { code: 'CSE 310', title: 'Database Systems', credits: 3, type: 'THEORY', yearLevel: 3, term: 2 },
  {
    code: 'CSE 311',
    title: 'Database Systems Lab',
    credits: 1.5,
    type: 'LAB',
    yearLevel: 3,
    term: 2,
  },
  {
    code: 'CSE 320',
    title: 'Computer Networks',
    credits: 3,
    type: 'THEORY',
    yearLevel: 3,
    term: 2,
  },
  {
    code: 'CSE 321',
    title: 'Computer Networks Lab',
    credits: 1.5,
    type: 'LAB',
    yearLevel: 3,
    term: 2,
  },
  {
    code: 'CSE 330',
    title: 'Software Engineering',
    credits: 3,
    type: 'THEORY',
    yearLevel: 3,
    term: 2,
  },
  { code: 'CSE 350', title: 'Project Work', credits: 2, type: 'PROJECT', yearLevel: 3, term: 2 },
];

export interface SeedOffering {
  course: string;
  /** Teacher initials; the first one is the primary teacher. */
  teachers: string[];
}

export interface SeedSemester {
  yearLevel: number;
  term: number;
  academicSession: string;
  startDate: string;
  endDate: string;
  status: 'UPCOMING' | 'ACTIVE' | 'COMPLETED' | 'ARCHIVED';
  offerings: SeedOffering[];
}

export interface SeedBatch {
  name: string;
  admissionSession: string;
  /** Leading digits of registration numbers, e.g. 2021331. */
  registrationPrefix: string;
  studentCount: number;
  /** Class rolls of the students who are Class Representatives. */
  crRolls: number[];
  semesters: SeedSemester[];
}

const CURRENT_TERM = { startDate: '2026-07-05', endDate: '2026-12-24', status: 'ACTIVE' } as const;

export const batches: SeedBatch[] = [
  {
    name: 'CSE 2021',
    admissionSession: '2021-22',
    registrationPrefix: '2021331',
    studentCount: 30,
    crRolls: [1, 16],
    semesters: [
      {
        yearLevel: 3,
        term: 1,
        academicSession: '2023-24',
        startDate: '2026-01-04',
        endDate: '2026-06-18',
        status: 'COMPLETED',
        offerings: [
          { course: 'CSE 300', teachers: ['FR'] },
          { course: 'CSE 305', teachers: ['AC'] },
          { course: 'CSE 306', teachers: ['SA'] },
        ],
      },
      {
        yearLevel: 3,
        term: 2,
        academicSession: '2023-24',
        ...CURRENT_TERM,
        offerings: [
          { course: 'CSE 310', teachers: ['SI'] },
          { course: 'CSE 311', teachers: ['SI', 'TA'] },
          { course: 'CSE 320', teachers: ['AC'] },
          { course: 'CSE 321', teachers: ['SA'] },
          { course: 'CSE 330', teachers: ['NJ'] },
          { course: 'CSE 350', teachers: ['MK'] },
        ],
      },
    ],
  },
  {
    name: 'CSE 2022',
    admissionSession: '2022-23',
    registrationPrefix: '2022331',
    studentCount: 32,
    crRolls: [1, 17],
    semesters: [
      {
        yearLevel: 2,
        term: 2,
        academicSession: '2023-24',
        ...CURRENT_TERM,
        offerings: [
          { course: 'CSE 220', teachers: ['RH'] },
          { course: 'CSE 221', teachers: ['TA'] },
          { course: 'CSE 230', teachers: ['MK'] },
          { course: 'CSE 240', teachers: ['NJ'] },
          { course: 'MAT 220', teachers: ['KA'] },
        ],
      },
    ],
  },
  {
    name: 'CSE 2023',
    admissionSession: '2023-24',
    registrationPrefix: '2023331',
    studentCount: 35,
    crRolls: [1, 18],
    semesters: [
      {
        yearLevel: 1,
        term: 2,
        academicSession: '2023-24',
        ...CURRENT_TERM,
        offerings: [
          { course: 'CSE 120', teachers: ['FR'] },
          { course: 'CSE 121', teachers: ['SA'] },
          { course: 'CSE 130', teachers: ['RH'] },
          { course: 'EEE 120', teachers: ['SS'] },
          { course: 'MAT 120', teachers: ['KA'] },
        ],
      },
    ],
  },
];

/** Students repeating a course with a later batch. */
export const retakes = [
  { registrationNo: '2021331029', batch: 'CSE 2022', yearLevel: 2, term: 2, course: 'CSE 220' },
  { registrationNo: '2021331030', batch: 'CSE 2022', yearLevel: 2, term: 2, course: 'CSE 220' },
];

const firstNames = [
  'Abir',
  'Afsana',
  'Anik',
  'Arpita',
  'Ayesha',
  'Dipto',
  'Fahim',
  'Farzana',
  'Habib',
  'Ishrat',
  'Jannatul',
  'Kawsar',
  'Lamia',
  'Mehedi',
  'Mim',
  'Nafis',
  'Nabila',
  'Opu',
  'Priya',
  'Rafi',
  'Riya',
  'Sabbir',
  'Samia',
  'Shuvo',
  'Sumaiya',
  'Tahmid',
  'Tania',
  'Wasi',
  'Zarin',
];
const lastNames = [
  'Ahmed',
  'Akter',
  'Ali',
  'Barua',
  'Begum',
  'Bhuiyan',
  'Das',
  'Dey',
  'Haque',
  'Hossain',
  'Islam',
  'Khan',
  'Mia',
  'Paul',
  'Rahman',
  'Roy',
  'Saha',
  'Sarker',
  'Talukder',
  'Uddin',
];

/** Deterministic fictional name for the n-th student overall (0-based). */
export function studentName(n: number): string {
  const first = firstNames[n % firstNames.length]!;
  const last = lastNames[(n * 7 + Math.floor(n / firstNames.length) * 3) % lastNames.length]!;
  return `${first} ${last}`;
}

export function teacherEmail(fullName: string): string {
  const slug = fullName
    .replace(/^(Dr\.|Md\.)\s+/g, '')
    .replace(/^(Dr\.|Md\.)\s+/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z]+/g, '.');
  return `${slug}@${EMAIL_DOMAIN}`;
}

export function studentEmail(registrationNo: string): string {
  return `${registrationNo}@student.${EMAIL_DOMAIN}`;
}

/**
 * Accounts that the seed activates with the SEED_DEMO_PASSWORD from `.env`,
 * so every role can be tried straight away. Everyone else stays "pending"
 * and goes through the real activation flow.
 */
export const demoAccounts: { email: string; description: string }[] = [
  {
    email: `farhana.rahman@${EMAIL_DOMAIN}`,
    description: 'Head of department: teacher and administrator',
  },
  { email: `tanvir.hossain@${EMAIL_DOMAIN}`, description: 'Technical administrator' },
  { email: `sadia.islam@${EMAIL_DOMAIN}`, description: 'Teacher of CSE 310 and CSE 311' },
  {
    email: `2021331001@student.${EMAIL_DOMAIN}`,
    description: 'Student and Class Representative, CSE 2021',
  },
  { email: `2021331002@student.${EMAIL_DOMAIN}`, description: 'Student, CSE 2021' },
];
