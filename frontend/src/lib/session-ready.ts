import type { User } from '@/types/auth';

interface SessionState {
  isAuthenticated: boolean;
  user?: Pick<User, 'mustChangePassword'> | null;
}

/**
 * Signed in, and not held at a forced password change. Until that change is
 * made the API refuses everything but the change itself (INV-AUTH-007), so
 * whatever the shell loads for a signed-in user waits for this, not for
 * `isAuthenticated`: a load refused then is not tried again afterwards.
 */
export function selectSessionReady(state: SessionState): boolean {
  return state.isAuthenticated && !state.user?.mustChangePassword;
}
