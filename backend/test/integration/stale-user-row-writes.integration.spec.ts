import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { DataSource } from "typeorm";

import { AdminService } from "@/admin/admin.service";
import { AuthAttemptCounterService } from "@/auth/auth-attempt-counter.service";
import { AuthEmailService } from "@/auth/auth-email.service";
import { AuthService } from "@/auth/auth.service";
import { TokenService } from "@/auth/token.service";
import { TwoFactorService } from "@/auth/two-factor.service";
import { withSystemContext, withUserContext } from "@/common/db/with-context";
import { EmailChangeService } from "@/users/email-change.service";
import { User } from "@/users/entities/user.entity";
import { UsersService } from "@/users/users.service";

import {
  INTEGRATION_TYPEORM_OPTIONS,
  cleanTables,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { applyRlsPolicies } from "../helpers/rls-setup";

/**
 * A request that read the user before a password reset committed leaves the
 * reset standing (CONC-008, INV-AUTH-005), against real PostgreSQL.
 *
 * Saving the whole entity compares that old copy with the row and writes every
 * column that differs, so it put the replaced password back. The reset runs on
 * the real services, between two transactions of the request under test.
 */
describe("a request under way does not undo a password reset (integration)", () => {
  jest.setTimeout(60000);

  const PASSWORD = "TestPassword123!";
  const ADMIN_ID = "00000000-0000-4000-8000-00000000a0a0";
  const SECRET = "stale-user-row-writes-secret-of-32-chars";

  let db: DataSource;
  let user: User;

  const values: Record<string, string> = {
    JWT_SECRET: SECRET,
    OIDC_REQUIRE_VERIFIED_EMAIL: "false",
  };
  const config = {
    get: (key: string, fallback?: unknown) => values[key] ?? fallback,
  } as unknown as ConfigService;
  const breach = { isBreached: async () => false };
  const moduleRef = {
    get: () => ({
      revokeAllForUser: async () => 0,
      rewrapBackupKey: async () => undefined,
      getStatus: () => ({ configured: true }),
      sendMail: async () => undefined,
    }),
  };
  const i18n = { t: (key: string) => key, translate: (key: string) => key };

  /** `db`, running `between` once, after its `n`th transaction has committed. */
  function interleaved(n: number, between: () => Promise<unknown>): DataSource {
    let seen = 0;
    return new Proxy(db, {
      get(target, property) {
        if (property === "transaction") {
          return async (...args: unknown[]) => {
            const result = await (
              target.transaction as (...a: unknown[]) => Promise<unknown>
            )(...args);
            if (++seen === n) await between();
            return result;
          };
        }
        const value: unknown = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  }

  function services(source: DataSource) {
    const jwt = new JwtService({ secret: SECRET });
    const tokens = new TokenService(jwt, source, config);
    const counters = new AuthAttemptCounterService(source);
    const authEmail = new AuthEmailService(
      source,
      breach as never,
      tokens,
      counters,
      moduleRef as never,
      config,
    );
    const users = new UsersService(
      source,
      breach as never,
      moduleRef as never,
      {} as never,
      {} as never,
      {} as never,
      new EmailChangeService(source, moduleRef as never, config, i18n as never),
      config,
    );
    return {
      users,
      authEmail,
      twoFactor: new TwoFactorService(
        jwt,
        config,
        source,
        tokens,
        counters,
        {} as never,
      ),
      auth: new AuthService(
        jwt,
        config,
        source,
        breach as never,
        {} as never,
        tokens,
        {} as never,
        authEmail,
        {} as never,
        i18n as never,
        moduleRef as never,
        counters,
      ),
      admin: new AdminService(
        { revokeAllForUser: async () => 0 } as never,
        users,
        source,
        config,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      ),
    };
  }
  type Services = ReturnType<typeof services>;

  beforeAll(async () => {
    db = new DataSource(INTEGRATION_TYPEORM_OPTIONS as never);
    await db.initialize();
    await applyRlsPolicies(db);
  });

  afterAll(async () => {
    if (db?.isInitialized) await db.destroy();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "auth_attempt_counters",
      "refresh_tokens",
      "personal_access_tokens",
      "trusted_devices",
      "user_preferences",
      "users",
    ]);
    user = await createTestUserDirect(db);
  });

  const row = async (id: string): Promise<Record<string, unknown>> => {
    const rows: Record<string, unknown>[] = await db.query(
      `SELECT * FROM users WHERE id = $1`,
      [id],
    );
    return rows[0];
  };

  /** Run `request` with an admin reset after its `n`th transaction. */
  async function resetDuring(
    n: number,
    request: (s: Services) => Promise<unknown>,
  ) {
    let hashAfterReset: unknown;
    const source = interleaved(n, async () => {
      await services(db).admin.resetUserPassword(ADMIN_ID, user.id);
      hashAfterReset = (await row(user.id)).password_hash;
    });
    const outcome = await Promise.allSettled([request(services(source))]);
    expect(hashAfterReset).toBeDefined();
    expect(hashAfterReset).not.toBe(user.passwordHash);
    return { outcome: outcome[0], hashAfterReset };
  }

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(user.id, fn);

  it.each<[string, number, (s: Services) => Promise<unknown>]>([
    [
      "saving a name",
      1,
      (s) =>
        asUser(() => s.users.updateProfile(user.id, { firstName: "Renamed" })),
    ],
    [
      "asking for a reset link",
      1,
      (s) =>
        withSystemContext(() => s.authEmail.generateResetToken(user.email!)),
    ],
    [
      "starting two-factor setup",
      1,
      (s) => asUser(() => s.twoFactor.setup2FA(user.id, PASSWORD)),
    ],
    [
      // Read by subject, then by address, then the merge.
      "merging an SSO sign-in",
      2,
      (s) =>
        withSystemContext(() =>
          s.auth.findOrCreateOidcUser({ sub: "idp", email: user.email }),
        ),
    ],
  ])(
    "keeps the new password when %s was under way",
    async (_label, n, request) => {
      const { outcome, hashAfterReset } = await resetDuring(n, request);

      expect(outcome.status).toBe("fulfilled");
      const after = await row(user.id);
      expect(after.password_hash).toBe(hashAfterReset);
      expect(after.must_change_password).toBe(true);
    },
  );

  it("refuses an email change whose password was replaced while it was checked", async () => {
    const { outcome, hashAfterReset } = await resetDuring(1, (s) =>
      asUser(() =>
        s.users.updateProfile(user.id, {
          email: "somebody-else@example.com",
          currentPassword: PASSWORD,
        }),
      ),
    );

    expect(outcome).toMatchObject({
      status: "rejected",
      reason: { message: "Current password is incorrect" },
    });
    expect(await row(user.id)).toMatchObject({
      password_hash: hashAfterReset,
      email: user.email,
      pending_email: null,
      email_change_token: null,
    });
  });

  it("refuses a password change made with a password already replaced", async () => {
    const { outcome, hashAfterReset } = await resetDuring(1, (s) =>
      asUser(() =>
        s.users.changePassword(user.id, {
          currentPassword: PASSWORD,
          newPassword: `${PASSWORD}-next`,
        }),
      ),
    );

    expect(outcome).toMatchObject({
      status: "rejected",
      reason: { message: "Current password is incorrect" },
    });
    expect((await row(user.id)).password_hash).toBe(hashAfterReset);
  });

  it("control: a profile, an email change and a password change go through", async () => {
    const { users } = services(db);
    const profile = await asUser(() =>
      users.updateProfile(user.id, {
        firstName: "Renamed",
        email: "new-address@example.com",
        currentPassword: PASSWORD,
      }),
    );
    expect(profile).toMatchObject({
      firstName: "Renamed",
      email: user.email,
      pendingEmail: "new-address@example.com",
    });

    await asUser(() =>
      users.changePassword(user.id, {
        currentPassword: PASSWORD,
        newPassword: `${PASSWORD}-next`,
      }),
    );
    expect((await row(user.id)).password_hash).not.toBe(user.passwordHash);
  });

  it("an administrator making a delegate login an account ends its second factor", async () => {
    await db.query(
      `UPDATE users SET is_delegate_only = true, two_factor_secret = 'secret',
              pending_two_factor_secret = 'pending', backup_codes = '[]'
        WHERE id = $1`,
      [user.id],
    );
    await db.query(
      `INSERT INTO user_preferences (user_id, two_factor_enabled) VALUES ($1, true)`,
      [user.id],
    );

    await services(db).admin.createUser({
      email: user.email!,
      password: `${PASSWORD}-chosen`,
    } as never);

    expect(await row(user.id)).toMatchObject({
      is_delegate_only: false,
      two_factor_secret: null,
      pending_two_factor_secret: null,
      backup_codes: null,
    });
    const [preferences]: { two_factor_enabled: boolean }[] = await db.query(
      `SELECT two_factor_enabled FROM user_preferences WHERE user_id = $1`,
      [user.id],
    );
    expect(preferences.two_factor_enabled).toBe(false);
  });
});
