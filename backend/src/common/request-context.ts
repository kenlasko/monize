import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Where a request came from, written to `deleted_transactions.deleted_via` by
 * the capture trigger. Unset means unknown and is stored as NULL, never guessed.
 */
export type RequestSource =
  "app" | "api" | "mcp" | "assistant" | "import" | "bank_sync" | "system";

/**
 * Request-scoped (or job-scoped) ambient context, entered via the
 * RequestContextInterceptor for HTTP requests and via
 * `withUserContext`/`withSystemContext` for out-of-request code paths.
 *
 * The two identity fields feed Row-Level Security (see the RLS design doc):
 *   - `userId`      -- the *effective* user (the owner's id when a delegate is
 *                      acting), scopes the `app.current_user_id` GUC.
 *   - `realUserId`  -- the *authenticated* identity (the delegate's own id while
 *                      acting; equals `userId` outside delegation), scopes the
 *                      `app.real_user_id` GUC so delegate-keyed rows (the
 *                      delegate's own `users` row, `delegate_account_favourites`,
 *                      the delegate side of `account_delegates`) stay reachable.
 *   - `system`      -- set by `withSystemContext`; makes `withScopedDb` emit
 *                      `app.bypass_rls` instead of an identity GUC.
 *   - `preserveTimestamps` -- set by the backup restore path; makes `withScopedDb`
 *                      emit `app.preserve_timestamps` (in every mode) so the
 *                      GUC-aware `updated_at` trigger keeps restored values.
 *   - `source`      -- the request source; `withScopedDb` emits
 *                      `app.request_source` (in every mode) for the
 *                      deleted-transactions audit trigger.
 *   - `actorUserId` -- the authenticated actor a system context inherited from
 *                      the request that opened it, so an audited delete made
 *                      under the bypass still names who asked for it.
 */
export interface RequestContext {
  userId?: string;
  realUserId?: string;
  timezone?: string;
  system?: boolean;
  preserveTimestamps?: boolean;
  source?: RequestSource;
  actorUserId?: string;
}

export const requestContextStorage = new AsyncLocalStorage<RequestContext>();

export function getRequestContext(): RequestContext | undefined {
  return requestContextStorage.getStore();
}

export function getRequestTimezone(): string | undefined {
  return requestContextStorage.getStore()?.timezone;
}

/**
 * Whether the ambient identity is a delegate acting for `userId`: the request
 * authenticated as someone else (`realUserId`) and reads `userId`'s ledger.
 * A joint account is shared with a person, not with whoever acts for them, so
 * a read that adds the caller's joint accounts skips them while this is true,
 * as `GET /accounts` does for an acting session.
 */
export function isActingForAnotherUser(userId: string): boolean {
  const realUserId = requestContextStorage.getStore()?.realUserId;
  return realUserId !== undefined && realUserId !== userId;
}
