import {
  ArrowLeftRight,
  Award,
  BookOpen,
  CalendarClock,
  CalendarCog,
  CalendarDays,
  CalendarPlus,
  ClipboardCheck,
  DoorClosed,
  DoorOpen,
  FileQuestion,
  History,
  House,
  Layers,
  Library,
  Megaphone,
  MessageSquareWarning,
  Settings,
  Users,
  Vote,
  type LucideIcon,
} from 'lucide-react';
import type { AuthUser } from '@damp/shared';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** One of the four destinations on the phone's bottom bar. */
  primary?: boolean;
  /**
   * Set while the section is not built yet: the build step that delivers it
   * and what it will do. The link then opens a "planned" page.
   */
  planned?: { step: number; summary: string };
}

export interface NavGroup {
  label?: string;
  items: NavItem[];
}

interface GroupDefinition extends NavGroup {
  /** Who sees the group. Hiding a link is a convenience; the API enforces access. */
  visibleTo: (user: AuthUser) => boolean;
}

const everyone = () => true;
const isAdmin = (user: AuthUser) => user.roles.includes('ADMIN');
const isTeacher = (user: AuthUser) => user.teacher !== null;
const isStudent = (user: AuthUser) => user.student !== null;
const isCr = (user: AuthUser) => user.student?.isClassRepresentative === true;

const GROUPS: GroupDefinition[] = [
  {
    visibleTo: everyone,
    items: [
      { to: '/', label: 'Home', icon: House, primary: true },
      {
        to: '/routine',
        label: 'Routine',
        icon: CalendarDays,
        primary: true,
      },
      {
        to: '/courses',
        label: 'Courses',
        icon: BookOpen,
        primary: true,
      },
      {
        to: '/rooms',
        label: 'Rooms',
        icon: DoorOpen,
      },
    ],
  },
  {
    label: 'My academics',
    visibleTo: isStudent,
    items: [
      {
        to: '/attendance',
        label: 'Attendance',
        icon: ClipboardCheck,
        planned: { step: 17, summary: 'Your attendance record and percentage for each course.' },
      },
      {
        to: '/results',
        label: 'Results',
        icon: Award,
        planned: { step: 18, summary: 'Published marks, grades, GPA and CGPA.' },
      },
    ],
  },
  {
    label: 'Teaching',
    visibleTo: isTeacher,
    items: [
      { to: '/schedule-changes', label: 'Schedule changes', icon: ArrowLeftRight },
      {
        to: '/reviews',
        label: 'Review requests',
        icon: MessageSquareWarning,
        planned: { step: 20, summary: 'Result review requests from your students.' },
      },
    ],
  },
  {
    label: 'Class Representative',
    visibleTo: isCr,
    items: [
      { to: '/schedule-changes', label: 'Schedule changes', icon: ArrowLeftRight },
      { to: '/reservations', label: 'Room booking', icon: CalendarPlus },
    ],
  },
  {
    label: 'Communication',
    visibleTo: everyone,
    items: [
      {
        to: '/notices',
        label: 'Notices',
        icon: Megaphone,
        primary: true,
        planned: { step: 14, summary: 'Course, batch and department notices.' },
      },
      {
        to: '/polls',
        label: 'Polls',
        icon: Vote,
        planned: { step: 16, summary: 'Vote in polls and see their results.' },
      },
    ],
  },
  {
    label: 'Resources',
    visibleTo: everyone,
    items: [
      {
        to: '/question-bank',
        label: 'Question bank',
        icon: FileQuestion,
        planned: { step: 21, summary: 'Previous exam questions and archived materials.' },
      },
    ],
  },
  {
    label: 'Administration',
    visibleTo: isAdmin,
    items: [
      {
        to: '/admin/users',
        label: 'Users',
        icon: Users,
      },
      {
        to: '/admin/academics',
        label: 'Batches & semesters',
        icon: Layers,
      },
      {
        to: '/admin/courses',
        label: 'Course catalogue',
        icon: Library,
      },
      {
        to: '/admin/routine',
        label: 'Routine builder',
        icon: CalendarCog,
      },
      { to: '/admin/rooms', label: 'Rooms', icon: DoorClosed },
      { to: '/reservations', label: 'Room reservations', icon: CalendarClock },
      { to: '/schedule-changes', label: 'Schedule changes', icon: ArrowLeftRight },
      { to: '/admin/activity', label: 'Activity log', icon: History },
      {
        to: '/admin/settings',
        label: 'Settings',
        icon: Settings,
        planned: { step: 24, summary: 'Department-wide configuration.' },
      },
    ],
  },
];

/** Every section that is planned but not built yet, for routing. */
export const PLANNED_ITEMS: NavItem[] = GROUPS.flatMap((group) =>
  group.items.filter((item) => item.planned),
);

/** The navigation this person should see. */
export function navFor(user: AuthUser): NavGroup[] {
  // A page offered to several roles (a teacher who is also an administrator)
  // is listed once, in the first group that has it.
  const seen = new Set<string>();
  return GROUPS.filter((group) => group.visibleTo(user))
    .map(({ label, items }) => ({
      label,
      items: items.filter((item) => !seen.has(item.to) && seen.add(item.to)),
    }))
    .filter((group) => group.items.length > 0);
}

/** A short line describing the person, shown under their name. */
export function describeUser(user: AuthUser): string {
  const parts: string[] = [];
  if (user.roles.includes('ADMIN')) parts.push('Administrator');
  if (user.teacher) parts.push(user.teacher.designation);
  if (user.student) {
    parts.push(
      user.student.isClassRepresentative
        ? `Class Representative, ${user.student.batchName}`
        : `Student, ${user.student.batchName}`,
    );
  }
  return parts.join(' · ');
}
