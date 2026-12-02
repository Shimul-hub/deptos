import { createBrowserRouter } from 'react-router';
import {
  GuestOnly,
  RequireAuth,
  RequireClassRepresentative,
  RequireRole,
} from '@/auth/route-guards';
import { AppShell } from '@/layout/app-shell';
import { PLANNED_ITEMS } from '@/layout/nav';
import { ChangePasswordPage } from '@/pages/account/change-password';
import { AcademicsOverviewPage } from '@/pages/admin/academics/academics-overview';
import { BatchDetailPage } from '@/pages/admin/academics/batch-detail';
import { CourseImportPage } from '@/pages/admin/academics/course-import';
import { CoursesListPage } from '@/pages/admin/academics/courses-list';
import { OfferingDetailPage } from '@/pages/admin/academics/offering-detail';
import { SemesterDetailPage } from '@/pages/admin/academics/semester-detail';
import { ActivityLogPage } from '@/pages/admin/activity-log';
import { RoomsPage } from '@/pages/admin/routine/rooms';
import { RoutineBuilderPage } from '@/pages/admin/routine/routine-builder';
import { UserCreatePage } from '@/pages/admin/users/user-create';
import { UserDetailPage } from '@/pages/admin/users/user-detail';
import { UserImportPage } from '@/pages/admin/users/user-import';
import { UsersListPage } from '@/pages/admin/users/users-list';
import { ActivatePage } from '@/pages/auth/activate';
import { LoginPage } from '@/pages/auth/login';
import { ForgotPasswordPage, ResetPasswordPage } from '@/pages/auth/password-reset';
import { DevOutboxPage } from '@/pages/dev-outbox';
import { HomePage } from '@/pages/home';
import { NotFoundPage } from '@/pages/not-found';
import { CoursePage } from '@/pages/courses/course-page';
import { CoursesPage } from '@/pages/courses/courses-page';
import { NotificationsPage } from '@/pages/notifications-page';
import { PlannedPage } from '@/pages/planned';
import { ProfilePage } from '@/pages/profile';
import { NewReservationPage, ReservationsPage } from '@/pages/routine/reservations-page';
import { RoomFinderPage, RoomTimetablePage } from '@/pages/routine/rooms-page';
import { RoutinePage } from '@/pages/routine/routine-page';
import { ScheduleChangesPage } from '@/pages/routine/schedule-changes-page';
import { SessionPage } from '@/pages/routine/session-page';
import { SystemStatusPage } from '@/pages/system-status';

// Sections that are on the plan but not built yet each get a "planned" page.
const planned = (prefix: 'admin' | 'cr' | 'other') =>
  PLANNED_ITEMS.filter((item) =>
    prefix === 'other'
      ? !item.to.startsWith('/admin/') && !item.to.startsWith('/cr/')
      : item.to.startsWith(`/${prefix}/`),
  ).map((item) => ({ path: item.to, element: <PlannedPage item={item} /> }));

export const router = createBrowserRouter([
  {
    // Signed-in people only, inside the app frame.
    element: <RequireAuth />,
    children: [
      {
        element: <AppShell />,
        children: [
          { path: '/', element: <HomePage /> },
          { path: '/profile', element: <ProfilePage /> },
          { path: '/people/:userId', element: <ProfilePage /> },
          { path: '/account/password', element: <ChangePasswordPage /> },
          { path: '/notifications', element: <NotificationsPage /> },
          { path: '/courses', element: <CoursesPage /> },
          { path: '/courses/:offeringId', element: <CoursePage /> },
          { path: '/routine', element: <RoutinePage /> },
          { path: '/routine/sessions/:sessionId', element: <SessionPage /> },
          { path: '/schedule-changes', element: <ScheduleChangesPage /> },
          { path: '/rooms', element: <RoomFinderPage /> },
          { path: '/rooms/:roomId', element: <RoomTimetablePage /> },
          { path: '/reservations', element: <ReservationsPage /> },
          { path: '/reservations/new', element: <NewReservationPage /> },
          ...planned('other'),
          {
            element: <RequireClassRepresentative />,
            children: planned('cr'),
          },
          {
            element: <RequireRole roles={['ADMIN']} />,
            children: [
              { path: '/admin/activity', element: <ActivityLogPage /> },
              { path: '/admin/academics', element: <AcademicsOverviewPage /> },
              { path: '/admin/academics/batches/:batchId', element: <BatchDetailPage /> },
              { path: '/admin/academics/semesters/:semesterId', element: <SemesterDetailPage /> },
              { path: '/admin/academics/offerings/:offeringId', element: <OfferingDetailPage /> },
              { path: '/admin/courses', element: <CoursesListPage /> },
              { path: '/admin/courses/import', element: <CourseImportPage /> },
              { path: '/admin/rooms', element: <RoomsPage /> },
              { path: '/admin/routine', element: <RoutineBuilderPage /> },
              { path: '/admin/users', element: <UsersListPage /> },
              { path: '/admin/users/new', element: <UserCreatePage /> },
              { path: '/admin/users/import', element: <UserImportPage /> },
              { path: '/admin/users/:userId', element: <UserDetailPage /> },
              ...planned('admin'),
            ],
          },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
  {
    // Visitors only; signed-in people are sent home.
    element: <GuestOnly />,
    children: [
      { path: '/login', element: <LoginPage /> },
      { path: '/forgot-password', element: <ForgotPasswordPage /> },
    ],
  },
  // Link pages work whether or not someone is signed in on this device.
  { path: '/activate', element: <ActivatePage /> },
  { path: '/reset-password', element: <ResetPasswordPage /> },
  { path: '/status', element: <SystemStatusPage /> },
  ...(import.meta.env.DEV ? [{ path: '/dev/outbox', element: <DevOutboxPage /> }] : []),
]);
