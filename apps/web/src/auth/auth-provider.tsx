import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, type ReactNode } from 'react';
import { authResponseSchema, type AuthResponse, type AuthUser } from '@damp/shared';
import { ApiError, apiRequest } from '@/lib/api';
import { forgetPushOnSignOut } from '@/notifications/push';
import { AUTH_QUERY_KEY, AuthContext, type AuthState } from './auth-context';

async function fetchCurrentUser(signal: AbortSignal): Promise<AuthUser | null> {
  try {
    const { user } = await apiRequest<AuthResponse>('/auth/me', {
      schema: authResponseSchema,
      signal,
    });
    return user;
  } catch (error) {
    // "Not signed in" is a normal answer, not a failure.
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: AUTH_QUERY_KEY,
    queryFn: ({ signal }) => fetchCurrentUser(signal),
    staleTime: 5 * 60_000,
    // Notice a sign-out that happened in another tab.
    refetchOnWindowFocus: true,
    retry: (failureCount, error) =>
      error instanceof ApiError && error.isNetworkError && failureCount < 2,
  });

  const setUser = useCallback(
    (user: AuthUser) => queryClient.setQueryData(AUTH_QUERY_KEY, user),
    [queryClient],
  );

  const signOut = useCallback(
    async (everywhere = false) => {
      try {
        await forgetPushOnSignOut();
        await apiRequest(everywhere ? '/auth/logout-all' : '/auth/logout', { method: 'POST' });
      } finally {
        // Forget everything that belonged to the signed-in person.
        queryClient.setQueryData(AUTH_QUERY_KEY, null);
        queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'auth' });
      }
    },
    [queryClient],
  );

  const value = useMemo<AuthState>(
    () => ({ user: query.data ?? null, isLoading: query.isPending, setUser, signOut }),
    [query.data, query.isPending, setUser, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
