import { createContext, useContext } from 'react';
import type { AuthUser } from '@damp/shared';

export const AUTH_QUERY_KEY = ['auth', 'me'] as const;

export interface AuthState {
  /** The signed-in person, or null for a visitor. */
  user: AuthUser | null;
  /** True until the first check with the server has finished. */
  isLoading: boolean;
  /** Record a successful sign-in (the server has already set the cookies). */
  setUser: (user: AuthUser) => void;
  signOut: (everywhere?: boolean) => Promise<void>;
}

// This file deliberately contains no components: during development, live
// reload then always replaces the context and everything that uses it together.
export const AuthContext = createContext<AuthState | null>(null);

export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>.');
  return context;
}
