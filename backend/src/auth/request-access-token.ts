import { ExtractJwt } from "passport-jwt";

/**
 * The one reading of "which access token does this request present".
 *
 * `AccountDelegateGuard` (what may this delegate reach), `JwtStrategy` (who is
 * this) and `CsrfGuard` (whose session is the CSRF token bound to) all ask it
 * and must agree. passport-jwt takes the scheme in any letter case, any
 * whitespace after it, and ignores whatever follows the token; a second reading
 * that is stricter in any of those finds no token where the strategy finds one.
 */
interface TokenCarrier {
  headers?: { authorization?: unknown };
  cookies?: Record<string, string | undefined>;
}

type HeaderRequest = Parameters<
  ReturnType<typeof ExtractJwt.fromAuthHeaderAsBearerToken>
>[0];

const fromBearerHeader = ExtractJwt.fromAuthHeaderAsBearerToken();

/** The `Authorization: Bearer` token, else the `auth_token` cookie, else null. */
export function accessTokenOf(req: TokenCarrier): string | null {
  const bearer = req.headers ? fromBearerHeader(req as HeaderRequest) : null;
  return bearer || req.cookies?.["auth_token"] || null;
}

/**
 * The acting token `AccountDelegateGuard` admitted, keyed by the request.
 *
 * `JwtStrategy` turns an acting token into the OWNER's id, which is safe only
 * once the guard has applied the delegation's limits to this route. The guard
 * lets through whatever it does not recognise as an acting token, so the
 * strategy requires the record instead of assuming the check ran. A WeakMap, as
 * for a PAT (`pat-access/pat-bearer.ts`): nothing a client sends can create an
 * entry.
 */
const admitted = new WeakMap<object, string>();

export function admitActingToken(req: object, token: string): void {
  admitted.set(req, token);
}

/** Whether the token this request authenticates with is the one admitted. */
export function isActingTokenAdmitted(req: TokenCarrier & object): boolean {
  const presented = accessTokenOf(req);
  return presented !== null && admitted.get(req) === presented;
}
