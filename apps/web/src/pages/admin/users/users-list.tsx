import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { FileUp, LoaderCircle, Search, UserPlus, UsersRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { adminUserListSchema, type AdminUserList } from '@damp/shared';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Page } from '@/layout/page';
import { apiRequest, errorMessage } from '@/lib/api';
import { RoleBadges, StatusBadge, USERS_KEY, identifierOf, useAdminLookups } from './shared';

const PAGE_SIZE = 25;
const FILTER_KEYS = ['search', 'role', 'status', 'batchId', 'hasEmail'] as const;

/** The list of everyone in the system, with search and filters kept in the address bar. */
export function UsersListPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const lookups = useAdminLookups();
  const page = Math.max(1, Number(params.get('page')) || 1);

  // The search box updates the address (and so the list) shortly after typing stops.
  const [searchText, setSearchText] = useState(params.get('search') ?? '');
  useEffect(() => {
    const timer = setTimeout(() => {
      if ((params.get('search') ?? '') === searchText.trim()) return;
      const next = new URLSearchParams(params);
      if (searchText.trim()) next.set('search', searchText.trim());
      else next.delete('search');
      next.delete('page');
      setParams(next, { replace: true });
    }, 300);
    return () => clearTimeout(timer);
  }, [searchText, params, setParams]);

  const setFilter = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete('page');
    setParams(next, { replace: true });
  };
  const goToPage = (target: number) => {
    const next = new URLSearchParams(params);
    if (target > 1) next.set('page', String(target));
    else next.delete('page');
    setParams(next);
  };

  const query = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  for (const key of FILTER_KEYS) {
    const value = params.get(key);
    if (value) query.set(key, value);
  }
  const queryString = query.toString();

  const users = useQuery({
    queryKey: [...USERS_KEY, 'list', queryString],
    queryFn: ({ signal }) =>
      apiRequest<AdminUserList>(`/admin/users?${queryString}`, {
        schema: adminUserListSchema,
        signal,
      }),
    placeholderData: keepPreviousData,
  });

  const total = users.data?.total ?? 0;
  const first = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const last = Math.min(page * PAGE_SIZE, total);
  const hasFilters = FILTER_KEYS.some((key) => params.get(key));

  return (
    <Page
      title="Users"
      description="Students, teachers and administrators of the department."
      width="wide"
      actions={
        <>
          <Button variant="outline" onClick={() => navigate('/admin/users/import')}>
            <FileUp aria-hidden /> Import list
          </Button>
          <Button onClick={() => navigate('/admin/users/new')}>
            <UserPlus aria-hidden /> Add person
          </Button>
        </>
      }
    >
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_repeat(4,minmax(0,1fr))]">
        <div className="relative sm:col-span-2 lg:col-span-1">
          <Search
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
            aria-hidden
          />
          <Input
            type="search"
            aria-label="Search by name, e-mail, registration number or initials"
            placeholder="Search name, e-mail, registration no…"
            className="pl-9"
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
          />
        </div>
        <Select
          aria-label="Role"
          value={params.get('role') ?? ''}
          onChange={(event) => setFilter('role', event.target.value)}
        >
          <option value="">All roles</option>
          <option value="STUDENT">Students</option>
          <option value="TEACHER">Teachers</option>
          <option value="ADMIN">Administrators</option>
          <option value="CR">Class Representatives</option>
        </Select>
        <Select
          aria-label="Batch"
          value={params.get('batchId') ?? ''}
          onChange={(event) => setFilter('batchId', event.target.value)}
        >
          <option value="">All batches</option>
          {lookups.data?.batches.map((batch) => (
            <option key={batch.id} value={batch.id}>
              {batch.name}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Account status"
          value={params.get('status') ?? ''}
          onChange={(event) => setFilter('status', event.target.value)}
        >
          <option value="">Any status</option>
          <option value="PENDING">Not activated</option>
          <option value="ACTIVE">Active</option>
          <option value="SUSPENDED">Deactivated</option>
        </Select>
        <Select
          aria-label="E-mail on record"
          value={params.get('hasEmail') ?? ''}
          onChange={(event) => setFilter('hasEmail', event.target.value)}
        >
          <option value="">Any e-mail</option>
          <option value="no">E-mail missing</option>
          <option value="yes">Has e-mail</option>
        </Select>
      </div>

      {users.isError ? <Alert variant="error">{errorMessage(users.error)}</Alert> : null}

      {users.isPending ? (
        <div className="text-muted-foreground flex items-center gap-2 text-sm" role="status">
          <LoaderCircle className="size-4 animate-spin" aria-hidden /> Loading users…
        </div>
      ) : null}

      {users.data && users.data.items.length === 0 ? (
        <Card>
          <CardContent className="text-muted-foreground flex flex-col items-center gap-2 py-12 text-center text-sm">
            <UsersRound className="size-8" aria-hidden />
            <p>{hasFilters ? 'Nobody matches these filters.' : 'Nobody has been added yet.'}</p>
            {hasFilters ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setSearchText('');
                  setParams({}, { replace: true });
                }}
              >
                Clear filters
              </Button>
            ) : (
              <Link to="/admin/users/import" className="text-primary font-medium underline">
                Import a list to get started
              </Link>
            )}
          </CardContent>
        </Card>
      ) : null}

      {users.data && users.data.items.length > 0 ? (
        <Card className="overflow-hidden">
          {/* Wide screens: a table. */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <thead className="text-muted-foreground bg-muted/50 text-xs">
                <tr>
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    Name
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    Reg. no / initials
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    Role
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    Batch / designation
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    Account
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {users.data.items.map((user) => (
                  <tr key={user.id} className="hover:bg-accent/50">
                    <td className="px-4 py-2.5">
                      <Link
                        to={`/admin/users/${user.id}`}
                        className="text-foreground font-medium underline-offset-4 hover:underline"
                      >
                        {user.fullName}
                      </Link>
                      <p className="text-muted-foreground text-xs break-all">
                        {user.email ?? 'No e-mail on record'}
                      </p>
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">{identifierOf(user)}</td>
                    <td className="px-4 py-2.5">
                      <RoleBadges user={user} />
                    </td>
                    <td className="text-muted-foreground px-4 py-2.5">
                      {user.student?.batchName ?? user.teacher?.designation ?? '—'}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={user.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Phones: one tappable block per person. */}
          <ul className="divide-y md:hidden">
            {users.data.items.map((user) => (
              <li key={user.id}>
                <Link
                  to={`/admin/users/${user.id}`}
                  className="hover:bg-accent/50 flex flex-col gap-1.5 px-4 py-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <span className="font-medium">{user.fullName}</span>
                    <StatusBadge status={user.status} />
                  </div>
                  <span className="text-muted-foreground text-xs break-all">
                    {identifierOf(user)} ·{' '}
                    {user.student?.batchName ?? user.teacher?.designation ?? 'Administrator'} ·{' '}
                    {user.email ?? 'No e-mail'}
                  </span>
                  <RoleBadges user={user} />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {total > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-muted-foreground text-sm" aria-live="polite">
            {first}–{last} of {total}
          </p>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => goToPage(page - 1)}
              disabled={page <= 1 || users.isFetching}
            >
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => goToPage(page + 1)}
              disabled={last >= total || users.isFetching}
            >
              Next
            </Button>
          </div>
        </div>
      ) : null}
    </Page>
  );
}
