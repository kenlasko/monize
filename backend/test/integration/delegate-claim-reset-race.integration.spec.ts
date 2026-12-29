import { DataSource } from "typeorm";
import * as bcrypt from "bcryptjs";
import { UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { ModuleRef } from "@nestjs/core";
import { AuthService } from "@/auth/auth.service";
import { TokenService } from "@/auth/token.service";
import { AuthAttemptCounterService } from "@/auth/auth-attempt-counter.service";
import { OAUTH_GRANT_REVOKER } from "@/auth/credential-revocation";
import { TransactionsModule } from "@/transactions/transactions.module";
import { DelegationService } from "@/delegation/delegation.service";
import { withUserContext } from "@/common/db/with-context";
import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";

/**
 * INV-DELEGATION-001, INV-AUTH-002: a /register claim of a delegate-only login
 * against an owner's reset of that login's password, under the unprivileged
 * role with RLS enforced.
 *
 * The claim proves the temporary password with bcrypt and then writes the new
 * one. It used to read the row unlocked, verify, and `save` that snapshot in a
 * later transaction, so a reset committed in between was written over: the
 * holder of the OLD temporary password still took the login after the owner
 * had rotated it, and the owner's new temporary password opened nothing.
 *
 * The interleaving is forced with a hook, not timing: the breach check is the
 * one collaborator the claim calls between its verification and its write, so
 * the `isBreached` stub below runs the owner's reset to commit on its own
 * connection before letting the claim continue. The hook sits before the lock
 * under test, as `test/helpers/race.ts` asks of a barrier.
 */
describe("Delegate claim against an owner's password reset (integration)", () => {
  jest.setTimeout(120000);

  const SECRET = "test_secret_for_delegate_claim_race_32";
  const TEMP_PASSWORD = "TestPassword123!"; // createTestUserDirect's password
  const CLAIM_PASSWORD = "Carol-Chosen-Passw0rd!";

  let harness: EnforcedIntegrationHarness;
  let owner: DataSource;
  let delegation: DelegationService;
  let auth: AuthService;
  let betweenCheckAndWrite: (() => Promise<void>) | null;

  let aliceId: string;
  let carolId: string;
  let carolEmail: string;
  let aliceToCarolId: string;

  beforeAll(async () => {
    harness = await createEnforcedIntegrationModule([TransactionsModule]);
    owner = harness.owner;
    delegation = harness.module.get(DelegationService);
    // The OAuth provider is not in this module graph; the reset revokes its
    // grants after the commit through the module ref, so answer that lookup.
    const moduleRef = (delegation as unknown as { moduleRef: ModuleRef })
      .moduleRef;
    const realGet = moduleRef.get.bind(moduleRef);
    jest
      .spyOn(moduleRef, "get")
      .mockImplementation(((token: unknown, options?: unknown) =>
        token === OAUTH_GRANT_REVOKER
          ? { revokeAllForUser: () => Promise.resolve(0) }
          : realGet(token as never, options as never)) as never);

    const config = {
      get: (key: string, fallback?: unknown) =>
        key === "JWT_SECRET" ? SECRET : fallback,
    } as unknown as ConfigService;
    const jwt = new JwtService({ secret: SECRET });
    const app = harness.app;
    auth = new AuthService(
      jwt,
      config,
      app,
      {
        isBreached: async () => {
          const hook = betweenCheckAndWrite;
          betweenCheckAndWrite = null;
          if (hook) await hook();
          return false;
        },
      } as never,
      { getStatus: () => ({ configured: false }) } as never,
      new TokenService(jwt, app, config),
      {} as never,
      {} as never,
      delegation,
      {} as never,
      {
        get: () => ({
          rewrapBackupKey: () => Promise.resolve(),
          revokeAllForUser: () => Promise.resolve(0),
        }),
      } as never,
      new AuthAttemptCounterService(app),
    );
  });

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    betweenCheckAndWrite = null;
    await cleanTables(owner, [
      "auth_attempt_counters",
      "refresh_tokens",
      "personal_access_tokens",
      "trusted_devices",
      "account_delegate_grants",
      "account_delegates",
      "user_preferences",
      "users",
    ]);
    aliceId = (await createTestUserDirect(owner)).id;
    const carol = await createTestUserDirect(owner);
    carolId = carol.id;
    carolEmail = carol.email!;
    // Carol is an owner-provisioned login of Alice's, holding the temporary
    // password Alice shared with her: the one kind of row /register claims.
    await owner.query(
      `UPDATE users SET is_delegate_only = true, must_change_password = true
        WHERE id = $1`,
      [carolId],
    );
    const [row] = await owner.query(
      `INSERT INTO account_delegates (owner_user_id, delegate_user_id, status)
       VALUES ($1, $2, 'active') RETURNING id`,
      [aliceId, carolId],
    );
    aliceToCarolId = row.id;
  });

  async function carolRow(): Promise<{
    password_hash: string;
    is_delegate_only: boolean;
    failed_login_attempts: number;
  }> {
    const [row] = await owner.query(
      `SELECT password_hash, is_delegate_only, failed_login_attempts
         FROM users WHERE id = $1`,
      [carolId],
    );
    return row;
  }

  async function carolRefreshTokens(): Promise<number> {
    const [{ c }] = await owner.query(
      `SELECT count(*)::int AS c FROM refresh_tokens WHERE user_id = $1`,
      [carolId],
    );
    return c;
  }

  const claim = () =>
    auth.register({
      email: carolEmail,
      password: CLAIM_PASSWORD,
      currentPassword: TEMP_PASSWORD,
    } as never);

  const reset = () =>
    withUserContext(aliceId, () =>
      delegation.resetDelegatePassword(aliceId, aliceToCarolId),
    );

  it("a reset committed between the claim's check and its write refuses the old temporary password", async () => {
    let temporaryPassword: string | null = null;
    betweenCheckAndWrite = async () => {
      ({ temporaryPassword } = await reset());
    };

    await expect(claim()).rejects.toBeInstanceOf(UnauthorizedException);

    expect(temporaryPassword).not.toBeNull();
    const after = await carolRow();
    // The reset's credential stands: the owner's new temporary password opens
    // the login and the claimant's chosen one does not.
    expect(await bcrypt.compare(temporaryPassword!, after.password_hash)).toBe(
      true,
    );
    expect(await bcrypt.compare(CLAIM_PASSWORD, after.password_hash)).toBe(
      false,
    );
    expect(after.is_delegate_only).toBe(true);
    // The old temporary password is a wrong password for the current
    // credential, and counts as one.
    expect(after.failed_login_attempts).toBe(1);
    expect(await carolRefreshTokens()).toBe(0);
  });

  it("control: with no reset in between, the claim takes the login", async () => {
    const result = await claim();

    expect(result.accessToken).toBeDefined();
    const after = await carolRow();
    expect(await bcrypt.compare(CLAIM_PASSWORD, after.password_hash)).toBe(
      true,
    );
    expect(after.is_delegate_only).toBe(false);
    expect(after.failed_login_attempts).toBe(0);
    expect(await carolRefreshTokens()).toBe(1);
  });

  it("the claim ends what the owner opened on the temporary password (INV-AUTH-005)", async () => {
    await owner.query(
      `INSERT INTO refresh_tokens
         (user_id, token_hash, family_id, is_revoked, expires_at)
       VALUES ($1, 'owner-session', gen_random_uuid(), false,
               now() + interval '1 day')`,
      [carolId],
    );
    await owner.query(
      `INSERT INTO personal_access_tokens
         (user_id, name, token_prefix, token_hash, scopes)
       VALUES ($1, 'owner token', 'pat_owne', 'owner-pat', 'read')`,
      [carolId],
    );
    await owner.query(
      `UPDATE users SET pending_email = 'alice-too@example.com',
              email_change_token = 'owner-link',
              email_change_token_expiry = now() + interval '1 day'
        WHERE id = $1`,
      [carolId],
    );

    const result = await claim();

    expect(result.refreshToken).toBeDefined();
    const sessions: { owners: boolean; is_revoked: boolean }[] =
      await owner.query(
        `SELECT token_hash = 'owner-session' AS owners, is_revoked
           FROM refresh_tokens WHERE user_id = $1 ORDER BY owners`,
        [carolId],
      );
    // The claimant's own session is the only live one.
    expect(sessions).toEqual([
      { owners: false, is_revoked: false },
      { owners: true, is_revoked: true },
    ]);
    const [left] = await owner.query(
      `SELECT (SELECT bool_and(is_revoked) FROM personal_access_tokens
                WHERE user_id = u.id) AS tokens_revoked,
              u.pending_email, u.email_change_token
         FROM users u WHERE u.id = $1`,
      [carolId],
    );
    expect(left).toEqual({
      tokens_revoked: true,
      pending_email: null,
      email_change_token: null,
    });
  });
});
