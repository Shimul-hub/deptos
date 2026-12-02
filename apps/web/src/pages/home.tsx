import { useQuery } from '@tanstack/react-query';
import { ChevronRight, History, KeyRound, UserRound, Users, type LucideIcon } from 'lucide-react';
import { Link } from 'react-router';
import { profileSchema, type Profile } from '@damp/shared';
import { useAuth } from '@/auth/auth-context';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { describeUser } from '@/layout/nav';
import { Page } from '@/layout/page';
import { apiRequest, errorMessage } from '@/lib/api';

export const PROFILE_QUERY_KEY = ['profile', 'me'] as const;

export function useOwnProfile() {
  return useQuery({
    queryKey: PROFILE_QUERY_KEY,
    queryFn: ({ signal }) => apiRequest<Profile>('/profiles/me', { schema: profileSchema, signal }),
  });
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col-reverse">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="text-lg font-semibold">{value}</dd>
    </div>
  );
}

function QuickLink({ to, icon: Icon, label }: { to: string; icon: LucideIcon; label: string }) {
  return (
    <Link
      to={to}
      className="hover:bg-accent focus-visible:ring-ring/50 flex min-h-12 items-center gap-3 rounded-lg border px-3 py-2 text-sm font-medium outline-none focus-visible:ring-[3px]"
    >
      <Icon className="text-muted-foreground size-4.5 shrink-0" aria-hidden />
      <span className="flex-1">{label}</span>
      <ChevronRight className="text-muted-foreground size-4" aria-hidden />
    </Link>
  );
}

/**
 * Signed-in landing page. Today's classes, notices and deadlines are added
 * as those features are built; the full dashboards arrive in Step 24.
 */
export function HomePage() {
  const { user } = useAuth();
  const profile = useOwnProfile();
  if (!user) return null;

  const student = profile.data?.student;
  const teacher = profile.data?.teacher;
  const credits = student?.courses.reduce((sum, course) => sum + course.credits, 0);

  return (
    <Page title={`Welcome, ${user.fullName}`} description={describeUser(user)}>
      {profile.isError ? <Alert variant="error">{errorMessage(profile.error)}</Alert> : null}

      {student ? (
        <Card>
          <CardHeader>
            <CardTitle>This semester</CardTitle>
            <CardDescription>
              {student.currentSemester
                ? `${student.batch.name} · Semester ${student.currentSemester.code} · Session ${student.currentSemester.academicSession}`
                : `${student.batch.name} · No semester is running at the moment`}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              <Stat label="Courses" value={String(student.courses.length)} />
              <Stat label="Credits" value={String(credits ?? 0)} />
              <Stat
                label="Class roll"
                value={student.classRoll ? String(student.classRoll) : '—'}
              />
            </dl>
            <ul className="divide-y rounded-lg border">
              {student.courses.map((course) => (
                <li key={course.offeringId} className="flex flex-col gap-0.5 px-3 py-2.5">
                  <p className="text-sm font-medium">
                    {course.code} · {course.title}{' '}
                    {course.isRetake ? <Badge variant="outline">Retake</Badge> : null}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {course.teachers.join(', ') || 'Teacher not assigned'} · {course.credits}{' '}
                    credits
                  </p>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      {teacher ? (
        <Card>
          <CardHeader>
            <CardTitle>Courses you teach</CardTitle>
            <CardDescription>
              {teacher.courses.length === 0
                ? 'You have no courses in a running or upcoming semester.'
                : `${teacher.courses.length} course(s) in running and upcoming semesters`}
            </CardDescription>
          </CardHeader>
          {teacher.courses.length > 0 ? (
            <CardContent>
              <ul className="divide-y rounded-lg border">
                {teacher.courses.map((course) => (
                  <li key={course.offeringId} className="flex flex-col gap-0.5 px-3 py-2.5">
                    <p className="text-sm font-medium">
                      {course.code} · {course.title}
                    </p>
                    <p className="text-muted-foreground text-xs">
                      {course.batchName} · Semester {course.semesterCode} · {course.studentCount}{' '}
                      students
                    </p>
                  </li>
                ))}
              </ul>
            </CardContent>
          ) : null}
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Available now</CardTitle>
          <CardDescription>
            Sections marked "Soon" in the menu open as each build step is finished.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-2 sm:grid-cols-2">
          <QuickLink to="/profile" icon={UserRound} label="My profile" />
          <QuickLink to="/account/password" icon={KeyRound} label="Change password" />
          {user.roles.includes('ADMIN') ? (
            <>
              <QuickLink to="/admin/users" icon={Users} label="Users" />
              <QuickLink to="/admin/activity" icon={History} label="Activity log" />
            </>
          ) : null}
        </CardContent>
      </Card>
    </Page>
  );
}
