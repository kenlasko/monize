import { remembersSignInEmail } from '@/lib/shell';

/**
 * The email address the desktop app fills in on its sign-in page.
 *
 * A browser's password manager does this job in a browser; the desktop window
 * has none, so signing out there meant typing the address again. Every function
 * here is a no-op unless the shell has the `remembersSignInEmail` capability, so
 * a browser never holds the address (`docs/frontend/shell-contract.md`, "The
 * sign-in email"). The password is never stored, by any client.
 *
 * It outlives a sign-out on purpose, which is why the key is not in
 * `IDENTITY_SCOPED_LOCAL_KEYS`: the sign-in after a sign-out is what it is for.
 */
export const REMEMBERED_SIGN_IN_EMAIL_KEY = 'monize-sign-in-email';

/** The remembered address, or null when there is none or this is a browser. */
export function readRememberedSignInEmail(): string | null {
  if (!remembersSignInEmail()) return null;
  try {
    return window.localStorage.getItem(REMEMBERED_SIGN_IN_EMAIL_KEY) || null;
  } catch {
    return null;
  }
}

/**
 * Settles what the next sign-in page shows, after a sign-in that succeeded:
 * `keep` is the "Keep me signed in" box, and clearing it forgets the address.
 */
export function settleRememberedSignInEmail(email: string, keep: boolean): void {
  if (!keep) {
    forgetRememberedSignInEmail();
    return;
  }
  if (!remembersSignInEmail()) return;
  try {
    window.localStorage.setItem(REMEMBERED_SIGN_IN_EMAIL_KEY, email);
  } catch {
    // Storage unavailable: the address is typed again next time.
  }
}

/**
 * Follows a change of the account's address, so the next sign-in page does not
 * fill in one that no longer signs in. Another account's address is left alone.
 */
export function replaceRememberedSignInEmail(previous: string, next: string): void {
  const kept = readRememberedSignInEmail();
  // The server matches addresses without regard to case or outer spaces.
  if (kept?.trim().toLowerCase() !== previous.trim().toLowerCase()) return;
  settleRememberedSignInEmail(next, true);
}

export function forgetRememberedSignInEmail(): void {
  if (!remembersSignInEmail()) return;
  try {
    window.localStorage.removeItem(REMEMBERED_SIGN_IN_EMAIL_KEY);
  } catch {
    // Storage unavailable: nothing was kept either.
  }
}
