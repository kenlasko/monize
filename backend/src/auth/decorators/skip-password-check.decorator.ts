import { SetMetadata } from "@nestjs/common";

export const SKIP_PASSWORD_CHECK_KEY = "skipPasswordCheck";

/**
 * Leaves a route reachable while the account must still change its password
 * (`MustChangePasswordInterceptor`, INV-AUTH-007). Only for what the change
 * itself needs, or for a route that authenticates some other way and checks
 * the flag there. `must-change-password.guard.spec.ts` lists every use.
 */
export const SkipPasswordCheck = () =>
  SetMetadata(SKIP_PASSWORD_CHECK_KEY, true);
