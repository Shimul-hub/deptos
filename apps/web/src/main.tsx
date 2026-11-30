import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { AUTH_QUERY_KEY } from './auth/auth-context';
import { AuthProvider } from './auth/auth-provider';
import { ApiError } from './lib/api';
import { router } from './router';
import './index.css';

/**
 * When any request finds that the session is gone for good (the automatic
 * refresh in `apiRequest` has already been tried), forget the signed-in
 * user. The route guard then shows the sign-in page.
 */
function handleSessionLoss(error: unknown) {
  if (
    error instanceof ApiError &&
    error.status === 401 &&
    ['UNAUTHENTICATED', 'ACCESS_TOKEN_EXPIRED', 'SESSION_EXPIRED'].includes(error.code)
  ) {
    queryClient.setQueryData(AUTH_QUERY_KEY, null);
  }
}

const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: handleSessionLoss }),
  mutationCache: new MutationCache({ onError: handleSessionLoss }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    },
  },
});

// The service worker makes the app installable, opens it offline and shows
// browser push notifications.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Without it the app still works; only push and offline opening are missing.
    });
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
);
