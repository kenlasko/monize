import {
  Injectable,
  UnauthorizedException,
  ForbiddenException,
  BadRequestException,
  ConflictException,
  Logger,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { ConfigService } from "@nestjs/config";
import { ModuleRef } from "@nestjs/core";
import {
  DataSource,
  DeepPartial,
  EntityTarget,
  ObjectLiteral,
  Raw,
  Repository,
} from "typeorm";
import * as bcrypt from "bcryptjs";
import * as crypto from "crypto";

import { User } from "../users/entities/user.entity";
import { toUserProfile } from "../users/user-profile";
import {
  defaultUsernameFor,
  isPasswordlessAccount,
  normalizeUsername,
} from "../users/username.util";
import { isUniqueViolation } from "../users/email-change.util";
import { UserPreference } from "../users/entities/user-preference.entity";
import { buildDefaultPreferences } from "../users/user-preference.factory";
import { TrustedDevice } from "../users/entities/trusted-device.entity";
import { RegisterDto } from "./dto/register.dto";
import { LoginDto } from "./dto/login.dto";
import { derivePurposeKey, hashToken } from "./crypto.util";
import { PasswordBreachService } from "./password-breach.service";
import { EmailService } from "../notifications/email.service";
import {
  accountLockedTemplate,
  oidcLinkTemplate,
} from "../notifications/email-templates";
import { TokenService } from "./token.service";
import { TWO_FACTOR_LOCK_SCOPE, TwoFactorService } from "./two-factor.service";
import { AuthEmailService } from "./auth-email.service";
import { DelegationService } from "../delegation/delegation.service";
import { BackupEncryptionService } from "../backup/backup-encryption.service";
import { withSystemContext } from "../common/db/with-context";
import { withScopedDb } from "../common/db/scoped-db";
import { recordFailedLogin } from "./login-lockout";
import { AuthAttemptCounterService } from "./auth-attempt-counter.service";
import {
  LOGIN_DEVICE_FAILURE_LIMIT,
  LOGIN_DEVICE_SCOPE,
  LOGIN_DEVICE_WINDOW_MS,
  issueLoginDeviceCookie,
  loginDeviceCookieName,
  verifyLoginDeviceCookie,
} from "./login-device";
import {
  revokeOAuthGrantsAfterCommit,
  revokeStandingCredentials,
} from "./credential-revocation";
import { tr } from "../i18n/translate";
import { currentRequestLocale } from "../i18n/request-locale";
import { I18nService } from "nestjs-i18n";
import { emailTranslator } from "../i18n/email-translator";
import { resolveUserEmailLocale } from "../i18n/resolve-user-email-locale";
import { isTwoFactorActive } from "./two-factor-state";
import {
  localPasswordUsable,
  oidcPasswordLoginAllowed,
} from "./oidc/oidc-password-login";

/**
 * Make `user` an SSO account. The local password and any backup key wrapped
 * under it stay: whether the password may sign in is OIDC_ALLOW_PASSWORD_LOGIN's
 * decision (`loginWithinContext`), not the link's. A reset link minted before
 * the link always ends (INV-AUTH-005). With password sign-in off the account
 * can never finish a forced password change, so that flag is cleared too.
 */
function adoptOidcIdentity(
  user: User,
  subject: string | null,
  passwordLoginAllowed: boolean,
): void {
  user.oidcSubject = subject;
  user.authProvider = "oidc";
  user.resetToken = null;
  user.resetTokenExpiry = null;
  if (!passwordLoginAllowed) user.mustChangePassword = false;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private jwtSecret: string;
  /** Derived key for CSRF HMAC -- cryptographically isolated from the JWT signing key */
  private csrfKey: string;
  private loginDeviceKey: string;
  private readonly oidcPasswordLogin: boolean;

  constructor(
    private jwtService: JwtService,
    private configService: ConfigService,
    private dataSource: DataSource,
    private passwordBreachService: PasswordBreachService,
    private emailService: EmailService,
    private tokenService: TokenService,
    private twoFactorService: TwoFactorService,
    private authEmailService: AuthEmailService,
    private delegationService: DelegationService,
    private readonly i18n: I18nService,
    private readonly moduleRef: ModuleRef,
    private readonly attemptCounters: AuthAttemptCounterService,
  ) {
    this.jwtSecret = this.configService.get<string>("JWT_SECRET")!;
    this.csrfKey = derivePurposeKey(this.jwtSecret, "csrf-token");
    this.loginDeviceKey = derivePurposeKey(this.jwtSecret, "login-device");
    this.oidcPasswordLogin = oidcPasswordLoginAllowed(this.configService);
  }

  /**
   * One repository call in its own short scoped transaction -- the RLS-era
   * replacement for the injected repositories this class used to hold, with the
   * same autocommit boundary each of those calls had. Multi-statement units use
   * an explicit `withScopedDb` block so their statements share one transaction.
   */
  /**
   * Merge an OIDC identity into an existing account with no confirmation step
   * (an OIDC-only account, or OIDC_REQUIRE_VERIFIED_EMAIL=false). When the
   * account had a local password, every credential issued on it ends with the
   * change of method,
   * as on the confirmed link (`confirmOidcLinkWithinContext`; INV-AUTH-005).
   */
  private async mergeOidcIdentity(user: User, subject: string): Promise<void> {
    // Only a merge that turns a password account into SSO revokes credentials.
    const revoke = !!user.passwordHash && user.authProvider !== "oidc";
    adoptOidcIdentity(user, subject, this.oidcPasswordLogin);
    await withScopedDb(this.dataSource, async (manager) => {
      await manager.getRepository(User).save(user);
      if (revoke) await revokeStandingCredentials(manager, user.id);
    });
    if (revoke) {
      await this.tokenService.revokeAllUserRefreshTokens(user.id);
      await revokeOAuthGrantsAfterCommit(this.moduleRef, user.id, this.logger);
    }
  }

  private scoped<E extends ObjectLiteral, T>(
    entity: EntityTarget<E>,
    fn: (repo: Repository<E>) => Promise<T>,
  ): Promise<T> {
    return withScopedDb(this.dataSource, (manager) =>
      fn(manager.getRepository(entity)),
    );
  }

  /**
   * The account signing in under `username`, compared without regard to case
   * (`idx_users_username_lower`). `username` is already normalized.
   */
  private findByUsername(username: string): Promise<User | null> {
    return this.scoped(User, (repo) =>
      repo.findOne({
        where: {
          username: Raw((alias) => `LOWER(${alias}) = :username`, {
            username,
          }),
        },
      }),
    );
  }

  /** Get the derived CSRF key for use by the controller */
  getCsrfKey(): string {
    return this.csrfKey;
  }

  /**
   * The `login_device_*` cookie marking this browser as known for `userId`
   * (`./login-device`, #2181), bound to the current password hash; `null` for
   * an account that cannot sign in with a password.
   */
  async issueLoginDeviceCookie(
    userId: string,
  ): Promise<{ name: string; value: string } | null> {
    const row = await withSystemContext(() =>
      this.scoped(User, (repo) =>
        repo.findOne({
          where: { id: userId },
          select: { id: true, passwordHash: true, authProvider: true },
        }),
      ),
    );
    // No password sign-in, no password lock to be spared: the same refusal
    // the login makes for an SSO account without the fallback.
    if (!row?.passwordHash) return null;
    if (row.authProvider === "oidc" && !this.oidcPasswordLogin) return null;
    return {
      name: loginDeviceCookieName(this.loginDeviceKey, userId),
      value: issueLoginDeviceCookie(
        this.loginDeviceKey,
        userId,
        row.passwordHash,
      ),
    };
  }

  /**
   * Under a lock, whether this login comes from a browser that signed in to
   * the account before and may still try its password (#2181,
   * `./login-device`). Returns the device's budget key, or `null` to refuse.
   *
   * - The cookie must verify for this account and its current password hash.
   * - A lock the 2FA budget set holds: only someone who knew the password could
   *   cause it, so a stranger cannot use it against the owner.
   * - The device's budget is reserved before the password is checked (CONC-010)
   *   and a success resets it, so a concurrent burst on one copied cookie
   *   cannot read past `LOGIN_DEVICE_FAILURE_LIMIT`.
   */
  private async sparedKnownDevice(
    user: User,
    cookies: Record<string, unknown> | undefined,
  ): Promise<string | null> {
    const cookie =
      cookies?.[loginDeviceCookieName(this.loginDeviceKey, user.id)];
    if (
      typeof cookie !== "string" ||
      !verifyLoginDeviceCookie(
        this.loginDeviceKey,
        user.id,
        user.passwordHash!,
        cookie,
      )
    ) {
      return null;
    }
    if ((await this.attemptCounters.peek(TWO_FACTOR_LOCK_SCOPE, user.id)) > 0) {
      return null;
    }
    const key = hashToken(cookie);
    const { count } = await this.attemptCounters.increment(
      LOGIN_DEVICE_SCOPE,
      key,
      LOGIN_DEVICE_WINDOW_MS,
      "sliding",
    );
    return count > LOGIN_DEVICE_FAILURE_LIMIT ? null : key;
  }

  /**
   * Hand the just-proven password, with the hash it was verified against, to the
   * backup encryption service, which wraps the user's backup key under it so the
   * automatic backup cron can encrypt without it. This is the only moment the
   * server holds their password in plaintext, and the feature asks them to
   * configure nothing, so the wrap is made here. The password itself is never
   * stored (docs/specs/backup-envelope-key-wrapping.md).
   *
   * Resolved lazily via ModuleRef: BackupModule imports AuthModule, so an
   * injected dependency the other way would be a cycle. Best-effort in every
   * sense -- signing in must not fail because a backup convenience did.
   */
  private async rewrapBackupKey(
    userId: string,
    password: string,
    verifiedPasswordHash: string,
  ): Promise<void> {
    try {
      const backupEncryption = this.moduleRef.get(BackupEncryptionService, {
        strict: false,
      });
      await backupEncryption.rewrapBackupKey(
        userId,
        password,
        verifiedPasswordHash,
      );
    } catch (err) {
      this.logger.warn(
        `Could not wrap the backup key for user ${userId}: ${err.message}`,
      );
    }
  }

  /**
   * Stamp `last_login` and nothing else. A whole-entity `save` of the snapshot
   * read before bcrypt wrote its stale `failed_login_attempts` back over the
   * SQL reset, leaving an account that had just proven its password one typo
   * from a lockout (A26-M01).
   */
  private async recordLastLogin(user: User): Promise<void> {
    user.lastLogin = new Date();
    await this.scoped(User, (repo) =>
      repo.update({ id: user.id }, { lastLogin: user.lastLogin }),
    );
  }

  /**
   * Record one failed login. The statement, its lockout arithmetic (bounded, and
   * forgotten a day after the lock expires) and the once-per-lockout `justLocked`
   * are `recordFailedLogin` in `./login-lockout`; this only gives it a scoped
   * transaction.
   */
  private recordFailedAttempt(userId: string) {
    return withScopedDb(this.dataSource, (manager) =>
      recordFailedLogin(manager, userId),
    );
  }

  // RLS: register/login/refresh/verify/OIDC lookups are public, pre-identity
  // paths -- they run with no req.user and before the RequestContextInterceptor
  // scope exists, and they must resolve or create users across the whole table
  // (login by email, OIDC by subject) before any identity is known. Seed a
  // *system* context so the downstream data access has ambient identity once
  // the repositories move to withScopedDb (task R7). This is inert until then:
  // withSystemContext only seeds AsyncLocalStorage; the injected repositories
  // still work unchanged at RLS_MODE=off.
  async register(registerDto: RegisterDto) {
    return withSystemContext(() => this.registerWithinContext(registerDto));
  }

  private async registerWithinContext(registerDto: RegisterDto) {
    const { firstName, lastName, currentPassword } = registerDto;
    // A client that sends only an email (older clients, scripts) signs in
    // with it, as every account that existed before usernames does. The DTO
    // requires one of the two.
    const username = registerDto.username
      ? normalizeUsername(registerDto.username)
      : defaultUsernameFor(registerDto.email);
    // H7: Normalize email before lookups. Optional: an account without an
    // address simply receives no email.
    const normalizedEmail = registerDto.email
      ? registerDto.email.toLowerCase().trim()
      : null;
    // Optional: an account without a password signs in with its username.
    const password = registerDto.password ? registerDto.password : null;

    // Check if user exists: the username is the sign-in name, and the email
    // is unique too, so a row holding either one blocks a second account.
    const existingByUsername = await this.findByUsername(username);
    const existingUser =
      existingByUsername ??
      (normalizedEmail
        ? await this.scoped(User, (repo) =>
            repo.findOne({
              where: { email: normalizedEmail },
            }),
          )
        : null);

    if (existingUser) {
      // Delegates live in the `users` table so they reuse the auth stack.
      // Registering with the same email must CLAIM (upgrade) the existing
      // delegate row -- never create a duplicate, and never overwrite a
      // row that belongs to a full account (that would be takeover).
      //
      // A row is claimable when it's a "pure delegate":
      //  - authProvider === 'local' (an OIDC user can't be claimed via a
      //    password registration),
      //  - it appears in account_delegates.delegate_user_id, and
      //  - it owns no data (no accounts, no delegations as owner, not admin),
      //  - it already has a password (the owner provisioned it with a temp
      //    password and shared it out-of-band).
      //
      // The registrant must prove they hold that password via
      // `currentPassword`. Without that proof anyone who knows the email
      // could take over the delegate row. An invited row has no password at
      // all -- only an emailed invite (reset) token -- so there is nothing
      // to prove here: it is activated through the invite link, which is the
      // proof of mailbox control, and never through /register.
      const delegatePasswordHash = existingUser.passwordHash;
      const isPureDelegate =
        !!delegatePasswordHash &&
        existingUser.authProvider === "local" &&
        (await this.delegationService.isDelegateUser(existingUser.id)) &&
        !(await this.delegationService.isFullAccount(existingUser.id));
      if (!delegatePasswordHash || !isPureDelegate || !password) {
        // A full account already signs in with this name: say so, so the
        // registrant picks another. A delegate row stays behind the generic
        // refusal, as before.
        if (existingByUsername && !existingByUsername.isDelegateOnly) {
          throw new ConflictException(
            tr("errors.auth.usernameTaken", "That username is already taken."),
          );
        }
        throw new ConflictException(
          tr(
            "errors.auth.unableToCompleteRegistration",
            "Unable to complete registration",
          ),
        );
      }

      // Same lockout the password login honours: a claim is a password proof
      // that ends in a token pair, so it must not outlive a lock.
      if (existingUser.lockedUntil && existingUser.lockedUntil > new Date()) {
        this.logger.warn(
          `Delegate claim refused: account locked for user ${existingUser.id}`,
        );
        throw new ForbiddenException(
          tr(
            "errors.auth.accountTemporarilyLocked",
            "Account is temporarily locked due to too many failed login attempts. Please try again later.",
          ),
        );
      }

      // The registrant proves they hold the delegate password in one of
      // two ways: either they typed it into the dedicated "Delegate
      // password" prompt (currentPassword), or the new-account password
      // they typed up front happens to be the same value -- in which
      // case the front end doesn't need to ask for it a second time.
      const newPasswordMatches = await bcrypt.compare(
        password,
        delegatePasswordHash,
      );
      let claimOk = newPasswordMatches;
      if (!claimOk) {
        const supplied = (currentPassword ?? "").trim();
        claimOk =
          supplied.length > 0 &&
          (await bcrypt.compare(supplied, delegatePasswordHash));
      }
      if (!claimOk) {
        // Committed on its own, so the throw below cannot roll it back.
        await this.recordFailedAttempt(existingUser.id);
        throw new UnauthorizedException(
          tr(
            "errors.auth.delegateClaimPasswordRequired",
            "An account with this email already exists as a shared user. " +
              "Provide the temporary password your administrator gave you " +
              "to claim it.",
          ),
        );
      }

      // A second factor is not proven by the password alone; claiming would
      // issue tokens without it, so a 2FA delegate signs in instead.
      const claimPreferences = await this.scoped(UserPreference, (repo) =>
        repo.findOne({ where: { userId: existingUser.id } }),
      );
      if (isTwoFactorActive(claimPreferences, existingUser)) {
        throw new ForbiddenException(
          tr(
            "errors.auth.delegateClaimRequiresTwoFactorSignIn",
            "This shared account uses two-factor authentication. Sign in with your password and authentication code instead of registering.",
          ),
        );
      }

      const breached = await this.passwordBreachService.isBreached(password);
      if (breached) {
        throw new BadRequestException(
          tr(
            "errors.auth.passwordBreached",
            "This password has been found in a data breach. Please choose a different password.",
          ),
        );
      }

      existingUser.passwordHash = await bcrypt.hash(password, 12);
      existingUser.passwordless = false;
      existingUser.username = username;
      if (firstName) existingUser.firstName = firstName;
      if (lastName) existingUser.lastName = lastName;
      existingUser.mustChangePassword = false;
      existingUser.resetToken = null;
      existingUser.resetTokenExpiry = null;
      existingUser.failedLoginAttempts = 0;
      existingUser.lockedUntil = null;
      // The row being claimed was provisioned by an account owner for this
      // email and the claimant proved they hold the password the owner gave
      // them, so the address is already trusted -- the claimant can sign in
      // immediately without an email-verification step.
      existingUser.emailVerified = true;
      // Promote out of the owner-managed delegate state -- the user is
      // claiming the row as their own account from here on, so they
      // should show up in admin User Management and see a "self"
      // context in the delegate banner even before they have any
      // accounts of their own.
      existingUser.isDelegateOnly = false;
      let upgraded: User;
      try {
        upgraded = await this.scoped(User, (repo) => repo.save(existingUser));
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new ConflictException(
            tr("errors.auth.usernameTaken", "That username is already taken."),
          );
        }
        throw error;
      }

      const { accessToken, refreshToken } =
        await this.tokenService.generateTokenPair(upgraded);
      return {
        user: this.sanitizeUser(upgraded),
        accessToken,
        refreshToken,
      };
    }

    // Check for breached password
    if (password && (await this.passwordBreachService.isBreached(password))) {
      throw new BadRequestException(
        tr(
          "errors.auth.passwordBreached",
          "This password has been found in a data breach. Please choose a different password.",
        ),
      );
    }

    // Hash password. No password means the holder chose to sign in with the
    // username alone (`isPasswordlessAccount`).
    const saltRounds = 12;
    const passwordHash = password
      ? await bcrypt.hash(password, saltRounds)
      : null;

    // Capture the browser-detected UI language (resolved by the proxy and
    // forwarded as x-locale) so it is persisted at account creation and the
    // user keeps it on subsequent logins instead of reverting to English.
    const language = currentRequestLocale();

    // Email verification is required only for brand-new self-service
    // registrations, and only when SMTP is configured (without it we cannot
    // deliver the link). The very first user bootstraps the instance and
    // becomes admin, so they are auto-verified -- otherwise a misconfigured
    // SMTP setup could lock the operator out of their own deployment.
    const smtpConfigured = this.emailService.getStatus().configured;

    // Raw token is kept in memory only long enough to build the email link;
    // only its hash is persisted (same pattern as password-reset tokens).
    let rawVerificationToken: string | null = null;

    // C9: Use serializable transaction to prevent race condition on first-user admin
    const { user, requireVerification } = await withScopedDb(
      this.dataSource,
      async (manager) => {
        const userCount = await manager.count(User);
        const isFirstUser = userCount === 0;
        // Nothing to verify without an address.
        const needsVerification =
          smtpConfigured && !isFirstUser && !!normalizedEmail;

        let emailVerificationToken: string | null = null;
        let emailVerificationTokenExpiry: Date | null = null;
        if (needsVerification) {
          rawVerificationToken = crypto.randomBytes(32).toString("hex");
          emailVerificationToken = hashToken(rawVerificationToken);
          emailVerificationTokenExpiry = new Date(
            Date.now() + 24 * 60 * 60 * 1000, // 24 hours
          );
        }

        const newUser = manager.create(User, {
          username,
          email: normalizedEmail,
          passwordHash,
          passwordless: !passwordHash,
          firstName,
          lastName,
          authProvider: "local",
          role: isFirstUser ? "admin" : "user",
          emailVerified: !needsVerification,
          emailVerificationToken,
          emailVerificationTokenExpiry,
        });
        let savedUser: User;
        try {
          savedUser = await manager.save(newUser);
        } catch (error) {
          // Two registrations racing for one username: the index decides.
          if (isUniqueViolation(error)) {
            throw new ConflictException(
              tr(
                "errors.auth.unableToCompleteRegistration",
                "Unable to complete registration",
              ),
            );
          }
          throw error;
        }
        await manager.save(buildDefaultPreferences(savedUser.id, language));
        return { user: savedUser, requireVerification: needsVerification };
      },
      // SERIALIZABLE: two concurrent first registrations must not both
      // see an empty users table and both become admin.
      "SERIALIZABLE",
    );

    // Automatic backups start encrypted from the first one, without waiting
    // for the account's first sign-in. Without a password there is nothing to
    // wrap the key under.
    if (password && passwordHash) {
      await this.rewrapBackupKey(user.id, password, passwordHash);
    }

    if (requireVerification) {
      // Account exists but cannot sign in until the email is verified, so we
      // deliberately do NOT issue tokens here. Hand the raw token back to the
      // controller, which owns email delivery (mirroring forgot-password).
      return {
        verificationRequired: true,
        user: this.sanitizeUser(user),
        verificationToken: rawVerificationToken!,
      };
    }

    const { accessToken, refreshToken } =
      await this.tokenService.generateTokenPair(user);

    return {
      user: this.sanitizeUser(user),
      accessToken,
      refreshToken,
    };
  }

  async login(
    loginDto: LoginDto,
    trustedDeviceRef?: string,
    userAgent?: string,
    loginDeviceCookies?: Record<string, unknown>,
  ) {
    // RLS: pre-identity path -- see the note on register(). System context.
    return withSystemContext(() =>
      this.loginWithinContext(
        loginDto,
        trustedDeviceRef,
        userAgent,
        loginDeviceCookies,
      ),
    );
  }

  private async loginWithinContext(
    loginDto: LoginDto,
    trustedDeviceRef?: string,
    userAgent?: string,
    loginDeviceCookies?: Record<string, unknown>,
  ) {
    const { rememberMe } = loginDto;
    const password = loginDto.password ?? "";
    const user = await this.findByUsername(
      normalizeUsername(loginDto.username ?? loginDto.email ?? ""),
    );

    // An account its holder set up without a password signs in with the
    // username alone: there is no secret to check, so no attempt to count and
    // no lockout. Deactivation and the second factor still apply.
    if (user && isPasswordlessAccount(user)) {
      return this.completeLogin(user, rememberMe, trustedDeviceRef, userAgent);
    }

    if (!user || !user.passwordHash) {
      this.logger.warn("Login failed: no matching account");
      throw new UnauthorizedException(
        tr("errors.auth.invalidCredentials", "Invalid credentials"),
      );
    }

    // An SSO account signs in through its provider. A link keeps the hash, but
    // the OIDC login drops the TOTP secret, so the hash alone is a single
    // factor. With OIDC_ALLOW_PASSWORD_LOGIN the OIDC login keeps the TOTP, so
    // the password plus the normal lockout and 2FA challenge below is the
    // fallback sign-in.
    if (user.authProvider === "oidc" && !this.oidcPasswordLogin) {
      this.logger.warn(
        `Login failed: password sign-in refused for SSO user ${user.id}`,
      );
      throw new UnauthorizedException(
        tr("errors.auth.invalidCredentials", "Invalid credentials"),
      );
    }

    // Check account lockout. Under it, a browser that signed in before goes on
    // to the password check on a budget of its own and does not feed the lock,
    // so strangers failing from any number of IPs cannot shut the owner out of
    // it (#2181). An unlocked account takes no detour: no cookie, no write.
    let knownDeviceKey: string | null = null;
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      knownDeviceKey = await this.sparedKnownDevice(user, loginDeviceCookies);
      if (!knownDeviceKey) {
        this.logger.warn(`Login failed: account locked for user ${user.id}`);
        throw new ForbiddenException(
          tr(
            "errors.auth.accountTemporarilyLocked",
            "Account is temporarily locked due to too many failed login attempts. Please try again later.",
          ),
        );
      }
    }

    const isPasswordValid = await bcrypt.compare(password, user.passwordHash);

    if (!isPasswordValid && knownDeviceKey) {
      // Counted on the device's own budget; the lock already stands.
      this.logger.warn(
        `Login failed: invalid password from a known device for user ${user.id}`,
      );
      throw new UnauthorizedException(
        tr("errors.auth.invalidCredentials", "Invalid credentials"),
      );
    }

    if (!isPasswordValid) {
      this.logger.warn(`Login failed: invalid password for user ${user.id}`);
      // Increment the counter and apply the lockout in one guarded statement,
      // deriving both from what the database committed rather than from the
      // entity read before bcrypt ran. `user.failedLoginAttempts + 1` computed
      // in application code was a read-modify-write across a ~100ms bcrypt
      // comparison, and the lock was a second transaction after it (audit
      // P4-012; maintainer review PR #1097). `justLocked` is true only for the
      // write that actually crossed from not-locked to locked, so the email
      // fires once per lockout transition and not once per failed attempt.
      const { attempts, justLocked } = await this.recordFailedAttempt(user.id);
      if (justLocked) {
        this.logger.warn(
          `Account locked for user ${user.id} after ${attempts} failed attempts`,
        );
        // Fire-and-forget lockout email
        if (user.email) {
          const lang = await withScopedDb(this.dataSource, (manager) =>
            resolveUserEmailLocale(
              manager.getRepository(UserPreference),
              user.id,
            ),
          );
          const t = emailTranslator(this.i18n, lang);
          this.emailService
            .sendMail(
              user.email,
              t("emails.accountLocked.subject", "Account Temporarily Locked"),
              accountLockedTemplate(user.firstName || "", t),
            )
            .catch((err) =>
              this.logger.warn(`Failed to send lockout email: ${err.message}`),
            );
        }
      }
      throw new UnauthorizedException(
        tr("errors.auth.invalidCredentials", "Invalid credentials"),
      );
    }

    if (!user.isActive) {
      this.logger.warn(`Login failed: account deactivated for user ${user.id}`);
      throw new UnauthorizedException(
        tr("errors.auth.accountDeactivated", "Account is deactivated"),
      );
    }

    // The password is proven correct and the account is usable: this is where
    // the plaintext exists, so this is where the backup key is re-wrapped if
    // the password moved. It runs before the 2FA branch because every exit
    // below it is a successful password check, and a stale wrap is what
    // produces a backup the user cannot decrypt.
    await this.rewrapBackupKey(user.id, password, user.passwordHash);

    // Reset failed attempts on successful login.
    //
    // Unconditional in SQL rather than gated on the entity snapshot: a failure
    // that committed between the read and here would otherwise leave the counter
    // standing after a proven-correct password, and the old `if` could also skip
    // the reset entirely because the snapshot said there was nothing to clear.
    // A correct password is authoritative about the attempts before it.
    //
    // Except past a lock on a known device: the lock is the strangers' count,
    // and clearing it would hand them a fresh allowance every time the owner
    // signs in (#2181). The device's own budget resets.
    if (knownDeviceKey) {
      await this.attemptCounters.reset(LOGIN_DEVICE_SCOPE, knownDeviceKey);
    } else {
      await withScopedDb(this.dataSource, (manager) =>
        manager.query(
          `UPDATE users
              SET failed_login_attempts = 0, locked_until = NULL
            WHERE id = $1
              AND (failed_login_attempts <> 0 OR locked_until IS NOT NULL)`,
          [user.id],
        ),
      );
      // Keep the snapshot in step: sanitizeUser and generateTokenPair read it.
      user.failedLoginAttempts = 0;
      user.lockedUntil = null;
    }

    return this.completeLogin(user, rememberMe, trustedDeviceRef, userAgent);
  }

  /**
   * Everything after the first factor: the active and email-verification
   * gates, the second factor, then the token pair. Shared by a password
   * sign-in and a passwordless one.
   */
  private async completeLogin(
    user: User,
    rememberMe: boolean | undefined,
    trustedDeviceRef: string | undefined,
    userAgent: string | undefined,
  ) {
    if (!user.isActive) {
      this.logger.warn(`Login failed: account deactivated for user ${user.id}`);
      throw new UnauthorizedException(
        tr("errors.auth.accountDeactivated", "Account is deactivated"),
      );
    }

    // Hard email-verification gate: a local account that self-registered while
    // SMTP was enabled must confirm its email before it can sign in. The
    // password is already proven correct at this point, so surfacing the
    // unverified state is not an enumeration risk. Reported like requires2FA
    // (HTTP 200, no tokens) so the client can offer to resend the link.
    if (!user.emailVerified) {
      this.logger.warn(`Login blocked: email not verified for user ${user.id}`);
      // The sign-in name is no longer the address, so name the address the
      // client offers to resend to. The credentials are already proven.
      return { emailNotVerified: true, email: user.email };
    }

    // Check if 2FA is enabled
    const preferences = await this.scoped(UserPreference, (repo) =>
      repo.findOne({
        where: { userId: user.id },
      }),
    );

    if (isTwoFactorActive(preferences, user)) {
      // Check for trusted device
      if (trustedDeviceRef) {
        const isTrusted = await this.twoFactorService.validateTrustedDevice(
          user.id,
          trustedDeviceRef,
          userAgent,
        );
        if (isTrusted) {
          await this.recordLastLogin(user);
          const { accessToken, refreshToken } =
            await this.tokenService.generateTokenPair(user, rememberMe);
          this.logger.log(
            `Login successful (trusted device) for user ${user.id}`,
          );
          return {
            user: this.sanitizeUser(user),
            accessToken,
            refreshToken,
            rememberMe,
          };
        }
      }

      // Return a temporary token for 2FA verification
      // Encode rememberMe in the temp token so it survives the 2FA step
      const tempToken = this.jwtService.sign(
        { sub: user.id, type: "2fa_pending", rememberMe: !!rememberMe },
        { expiresIn: "5m" },
      );
      this.logger.log(`Login requires 2FA for user ${user.id}`);
      return { requires2FA: true, tempToken };
    }

    await this.recordLastLogin(user);

    const { accessToken, refreshToken } =
      await this.tokenService.generateTokenPair(user, rememberMe);

    this.logger.log(`Login successful for user ${user.id}`);
    return {
      user: this.sanitizeUser(user),
      accessToken,
      refreshToken,
      rememberMe,
    };
  }

  async findOrCreateOidcUser(
    userInfo: Record<string, unknown>,
    registrationEnabled = true,
  ): Promise<{ user: User; linkPending?: boolean; isNewUser?: boolean }> {
    // RLS: pre-identity path (OIDC callback, before a session exists) that
    // looks users up by subject/email across the whole table -- see the note on
    // register(). System context.
    return withSystemContext(() =>
      this.findOrCreateOidcUserWithinContext(userInfo, registrationEnabled),
    );
  }

  private async findOrCreateOidcUserWithinContext(
    userInfo: Record<string, unknown>,
    registrationEnabled = true,
  ): Promise<{ user: User; linkPending?: boolean; isNewUser?: boolean }> {
    // Standard OIDC claims
    const sub = userInfo.sub as string;
    const rawEmail = userInfo.email as string | undefined;
    // H7: Normalize email before lookups
    const email = rawEmail?.toLowerCase().trim();
    // SECURITY: Only trust the IdP email if it is verified.
    // OIDC_REQUIRE_VERIFIED_EMAIL (default true) gates this. Set it to "false"
    // to drop the requirement: Monize then trusts the IdP-provided email even
    // without an `email_verified` claim and merges directly into an existing
    // account matching that email -- including a local password account,
    // skipping the email-confirmation step (so it works without SMTP). This
    // lowers security; only disable it when you trust your IdP to verify email
    // ownership.
    const emailVerified = userInfo.email_verified === true;
    const requireVerifiedEmail =
      this.configService
        .get<string>("OIDC_REQUIRE_VERIFIED_EMAIL")
        ?.toLowerCase() !== "false";
    const trustedEmail =
      emailVerified || !requireVerifiedEmail ? email : undefined;

    // Handle name claims - try specific claims first, fall back to 'name'
    const fullName = userInfo.name as string | undefined;
    const firstName =
      (userInfo.given_name as string) ||
      (userInfo.preferred_username as string) ||
      fullName?.split(" ")[0] ||
      undefined;
    const lastName =
      (userInfo.family_name as string) ||
      fullName?.split(" ").slice(1).join(" ") ||
      undefined;

    if (!sub) {
      throw new UnauthorizedException(
        tr(
          "errors.auth.oidcNoSubject",
          "OIDC provider did not return a subject identifier",
        ),
      );
    }

    let user = await this.scoped(User, (repo) =>
      repo.findOne({
        where: { oidcSubject: sub },
      }),
    );
    // True only when this call provisions the account, so the callback can
    // send an SSO user through the same first-run preferences step local
    // registration ends on. Linking an OIDC identity to an account that
    // already exists is not a first run.
    let isNewUser = false;

    if (!user) {
      // SECURITY: Only link to existing account if email is verified by OIDC provider
      // M6: If the existing account has a password (local account), require confirmation
      if (trustedEmail) {
        const existingUser = await this.scoped(User, (repo) =>
          repo.findOne({
            where: { email: trustedEmail },
          }),
        );

        if (existingUser) {
          if (
            localPasswordUsable(existingUser, this.oidcPasswordLogin) &&
            requireVerifiedEmail
          ) {
            // SECURITY: Local account requires user confirmation before merging.
            const linkToken = await this.initiateOidcLink(existingUser, sub);
            this.logger.warn(
              `OIDC link pending confirmation for user ${existingUser.id}`,
            );
            await this.sendOidcLinkEmail(existingUser, linkToken);
            return { user: existingUser, linkPending: true };
          } else {
            // OIDC-only account, or OIDC_REQUIRE_VERIFIED_EMAIL=false bypasses
            // the confirmation step -- merge the OIDC identity in directly.
            await this.mergeOidcIdentity(existingUser, sub);
            user = existingUser;
          }
        }
      }

      if (!user) {
        if (!registrationEnabled) {
          throw new ForbiddenException(
            tr(
              "errors.auth.registrationDisabled",
              "New account registration is disabled.",
            ),
          );
        }
        // Persist the browser-detected UI language at account creation (same
        // rationale as local registration) so SSO users also keep their
        // language across logins.
        const language = currentRequestLocale();

        // C9: Use serializable transaction for first-user admin race prevention
        try {
          user = await withScopedDb(
            this.dataSource,
            async (manager) => {
              const userCount = await manager.count(User);
              const userData: DeepPartial<User> = {
                username: defaultUsernameFor(trustedEmail ?? email),
                email: trustedEmail ?? email ?? null,
                firstName: firstName ?? null,
                lastName: lastName ?? null,
                oidcSubject: sub,
                authProvider: "oidc",
                role: userCount === 0 ? "admin" : "user",
                // OIDC identities are verified by the provider and never use
                // the local-login gate; create them already verified.
                emailVerified: true,
              };
              const newUser = manager.create(User, userData);
              const savedUser = await manager.save(newUser);
              await manager.save(
                buildDefaultPreferences(savedUser.id, language),
              );
              return savedUser;
            },
            "SERIALIZABLE",
          );
          isNewUser = true;
        } catch (err: any) {
          // Handle duplicate email: link OIDC to the existing account
          if (err.code === "23505" && trustedEmail) {
            const existingUser = await this.scoped(User, (repo) =>
              repo.findOne({
                where: { email: trustedEmail },
              }),
            );
            if (existingUser) {
              if (
                localPasswordUsable(existingUser, this.oidcPasswordLogin) &&
                requireVerifiedEmail
              ) {
                // SECURITY: Local account requires confirmation
                const linkToken = await this.initiateOidcLink(
                  existingUser,
                  sub,
                );
                this.logger.warn(
                  `OIDC link pending confirmation (catch path) for user ${existingUser.id}`,
                );
                await this.sendOidcLinkEmail(existingUser, linkToken);
                return { user: existingUser, linkPending: true };
              } else {
                // OIDC-only account, or OIDC_REQUIRE_VERIFIED_EMAIL=false --
                // merge directly
                await this.mergeOidcIdentity(existingUser, sub);
                user = existingUser;
              }
            } else {
              throw err;
            }
          } else {
            throw err;
          }
        }
      }
    } else {
      // Update user info if it has changed (but don't overwrite with null)
      let needsUpdate = false;

      // Ensure authProvider reflects OIDC usage
      if (user.authProvider !== "oidc") {
        adoptOidcIdentity(user, user.oidcSubject, this.oidcPasswordLogin);
        needsUpdate = true;
      }

      // SECURITY: Only update email if verified by OIDC provider
      if (trustedEmail && user.email !== trustedEmail) {
        user.email = trustedEmail;
        needsUpdate = true;
      }
      if (firstName && user.firstName !== firstName) {
        user.firstName = firstName;
        needsUpdate = true;
      }
      if (lastName && user.lastName !== lastName) {
        user.lastName = lastName;
        needsUpdate = true;
      }

      if (needsUpdate) {
        const toSave = user;
        await this.scoped(User, (repo) => repo.save(toSave));
      }
    }

    // Strip any 2FA config from SSO users -- 2FA is managed by the identity
    // provider. Skipped with OIDC_ALLOW_PASSWORD_LOGIN: the kept password then
    // needs the app TOTP as its second factor.
    if (
      !this.oidcPasswordLogin &&
      (user.twoFactorSecret || user.pendingTwoFactorSecret || user.backupCodes)
    ) {
      user.twoFactorSecret = null;
      user.pendingTwoFactorSecret = null;
      user.backupCodes = null;
      this.logger.log(`Cleared 2FA config for SSO user ${user.id}`);

      const preferences = await this.scoped(UserPreference, (repo) =>
        repo.findOne({
          where: { userId: user.id },
        }),
      );
      if (preferences && preferences.twoFactorEnabled) {
        preferences.twoFactorEnabled = false;
        await this.scoped(UserPreference, (repo) => repo.save(preferences));
      }

      await this.scoped(TrustedDevice, (repo) =>
        repo.delete({ userId: user.id }),
      );
    }

    // Update last login
    user.lastLogin = new Date();
    await this.scoped(User, (repo) => repo.save(user));

    return { user, isNewUser };
  }

  async validateOidcUser(profile: any): Promise<any> {
    const result = await this.findOrCreateOidcUser(profile);
    return this.sanitizeUser(result.user);
  }

  async getUserById(id: string): Promise<User | null> {
    return this.scoped(User, (repo) => repo.findOne({ where: { id } }));
  }

  /**
   * Returns whether the given user has 2FA enabled. Lets the Security UI
   * (including a delegate managing their own credentials) read the
   * authenticated user's 2FA state without exposing the secret.
   */
  async is2FAEnabled(userId: string): Promise<boolean> {
    const [prefs, user] = await Promise.all([
      this.scoped(UserPreference, (repo) =>
        repo.findOne({
          where: { userId },
        }),
      ),
      this.scoped(User, (repo) => repo.findOne({ where: { id: userId } })),
    ]);
    return isTwoFactorActive(prefs, user);
  }

  async getUserStateById(
    id: string,
  ): Promise<Pick<
    User,
    "id" | "isActive" | "mustChangePassword" | "role"
  > | null> {
    return this.scoped(User, (repo) =>
      repo.findOne({
        where: { id },
        select: ["id", "isActive", "mustChangePassword", "role"],
      }),
    );
  }

  // M6: OIDC account linking with confirmation

  async initiateOidcLink(
    existingUser: User,
    oidcSubject: string,
  ): Promise<string> {
    const linkToken = crypto.randomBytes(32).toString("hex");
    existingUser.oidcLinkToken = hashToken(linkToken);
    existingUser.oidcLinkExpiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour
    existingUser.oidcLinkPending = true;
    existingUser.pendingOidcSubject = oidcSubject;
    await this.scoped(User, (repo) => repo.save(existingUser));
    return linkToken;
  }

  private async sendOidcLinkEmail(
    user: User,
    linkToken: string,
  ): Promise<void> {
    if (!user.email) return;
    try {
      const frontendUrl =
        this.configService.get<string>("PUBLIC_APP_URL") ||
        "http://localhost:3000";
      const confirmUrl = `${frontendUrl}/api/v1/auth/oidc/confirm-link?token=${linkToken}`;
      const lang = await withScopedDb(this.dataSource, (manager) =>
        resolveUserEmailLocale(manager.getRepository(UserPreference), user.id),
      );
      const t = emailTranslator(this.i18n, lang);
      const html = oidcLinkTemplate(user.firstName || "", confirmUrl, t);
      await this.emailService.sendMail(
        user.email,
        t("emails.oidcLink.subject", "Monize: Confirm SSO Account Link"),
        html,
      );
    } catch (err) {
      this.logger.warn(
        `Failed to send OIDC link confirmation email: ${err instanceof Error ? err.message : err}`,
      );
    }
  }

  async confirmOidcLink(token: string): Promise<User> {
    // RLS: public link-confirmation route (email token, no req.user). Looks up
    // the pending user by hashed link token across the table. System context.
    return withSystemContext(() => this.confirmOidcLinkWithinContext(token));
  }

  private async confirmOidcLinkWithinContext(token: string): Promise<User> {
    const hashedToken = hashToken(token);

    const user = await this.scoped(User, (repo) =>
      repo.findOne({
        where: { oidcLinkToken: hashedToken, oidcLinkPending: true },
      }),
    );

    if (!user) {
      throw new BadRequestException(
        tr(
          "errors.auth.invalidOrExpiredLinkToken",
          "Invalid or expired link token",
        ),
      );
    }

    if (user.oidcLinkExpiresAt && user.oidcLinkExpiresAt < new Date()) {
      // Clear expired linking data
      user.oidcLinkPending = false;
      user.oidcLinkToken = null;
      user.oidcLinkExpiresAt = null;
      user.pendingOidcSubject = null;
      await this.scoped(User, (repo) => repo.save(user));
      throw new BadRequestException(
        tr("errors.auth.linkTokenExpired", "Link token has expired"),
      );
    }

    // Complete the link. The account now signs in through the identity
    // provider, so every credential issued on the local password ends with the
    // change of method: PATs and trusted devices in the same transaction,
    // sessions and OAuth grants after it (`credential-revocation.ts`).
    adoptOidcIdentity(user, user.pendingOidcSubject, this.oidcPasswordLogin);
    user.oidcLinkPending = false;
    user.oidcLinkToken = null;
    user.oidcLinkExpiresAt = null;
    user.pendingOidcSubject = null;
    await withScopedDb(this.dataSource, async (manager) => {
      await manager.getRepository(User).save(user);
      await revokeStandingCredentials(manager, user.id);
    });
    await this.tokenService.revokeAllUserRefreshTokens(user.id);
    await revokeOAuthGrantsAfterCommit(this.moduleRef, user.id, this.logger);

    return user;
  }

  /**
   * Public profile shape for a `users` row. Delegates to the one audited
   * allowlist so login, `/auth/profile`, `/users/me` and the admin surfaces
   * cannot drift apart -- they did, and the shortest list forgot the most.
   */
  sanitizeUser(user: User) {
    return toUserProfile(user);
  }

  // --- Delegated methods (preserve public API for controller/strategies) ---

  async generateTokenPair(user: User, rememberMe?: boolean) {
    return this.tokenService.generateTokenPair(user, rememberMe);
  }

  async refreshTokens(rawRefreshToken: string) {
    // RLS: public token-refresh path (raw refresh token, no req.user yet).
    return withSystemContext(() =>
      this.tokenService.refreshTokens(rawRefreshToken),
    );
  }

  async revokeRefreshToken(rawRefreshToken: string) {
    return this.tokenService.revokeRefreshToken(rawRefreshToken);
  }

  async revokeAllUserRefreshTokens(userId: string) {
    return this.tokenService.revokeAllUserRefreshTokens(userId);
  }

  async verify2FA(
    tempToken: string,
    code: string,
    rememberDevice = false,
    userAgent?: string,
    ipAddress?: string,
  ) {
    // RLS: public 2FA-completion path (temp token identifies the user, but no
    // req.user exists yet). System context.
    return withSystemContext(() =>
      this.twoFactorService.verify2FA(
        tempToken,
        code,
        rememberDevice,
        userAgent,
        ipAddress,
      ),
    );
  }

  async setup2FA(userId: string, currentPassword: string) {
    return this.twoFactorService.setup2FA(userId, currentPassword);
  }

  async confirmSetup2FA(userId: string, code: string) {
    return this.twoFactorService.confirmSetup2FA(userId, code);
  }

  async disable2FA(userId: string, code: string) {
    return this.twoFactorService.disable2FA(userId, code);
  }

  async reset2FA(
    userId: string,
    currentPassword: string,
    code: string,
    currentRefreshToken?: string,
  ) {
    return this.twoFactorService.reset2FA(
      userId,
      currentPassword,
      code,
      currentRefreshToken,
    );
  }

  async generateBackupCodes(userId: string, code: string) {
    return this.twoFactorService.generateBackupCodes(userId, code);
  }

  async getTrustedDevices(userId: string) {
    return this.twoFactorService.getTrustedDevices(userId);
  }

  async revokeTrustedDevice(userId: string, deviceId: string) {
    return this.twoFactorService.revokeTrustedDevice(userId, deviceId);
  }

  async revokeAllTrustedDevices(userId: string) {
    return this.twoFactorService.revokeAllTrustedDevices(userId);
  }

  async findTrustedDeviceByToken(userId: string, deviceToken: string) {
    return this.twoFactorService.findTrustedDeviceByToken(userId, deviceToken);
  }

  async createTrustedDevice(
    userId: string,
    userAgent: string,
    ipAddress?: string,
  ) {
    return this.twoFactorService.createTrustedDevice(
      userId,
      userAgent,
      ipAddress,
    );
  }

  async validateTrustedDevice(
    userId: string,
    deviceToken: string,
    userAgent?: string,
  ) {
    return this.twoFactorService.validateTrustedDevice(
      userId,
      deviceToken,
      userAgent,
    );
  }

  async migrateLegacyTotpSecrets() {
    return this.twoFactorService.migrateLegacyTotpSecrets();
  }

  async purgeExpiredRefreshTokens() {
    return this.tokenService.purgeExpiredRefreshTokens();
  }

  async generateResetToken(email: string) {
    // RLS: public forgot-password path (email lookup, no req.user).
    return withSystemContext(() =>
      this.authEmailService.generateResetToken(email),
    );
  }

  async resetPassword(token: string, newPassword: string) {
    // RLS: public reset-password path (reset token, no req.user).
    return withSystemContext(() =>
      this.authEmailService.resetPassword(token, newPassword),
    );
  }

  async checkForgotPasswordEmailLimit(email: string) {
    // RLS: public forgot-password path (no req.user). The throttle is a row
    // now, so it needs the same ambient identity its siblings here already seed.
    return withSystemContext(() =>
      this.authEmailService.checkForgotPasswordEmailLimit(email),
    );
  }

  async generateVerificationToken(email: string) {
    // RLS: public resend-verification path (email lookup, no req.user).
    return withSystemContext(() =>
      this.authEmailService.generateVerificationToken(email),
    );
  }

  async verifyEmail(token: string) {
    // RLS: public verify-email path (verification token, no req.user).
    return withSystemContext(() => this.authEmailService.verifyEmail(token));
  }

  async confirmEmailChange(token: string) {
    // RLS: public confirm-email-change path (token in the emailed link, no
    // req.user) -- the same shape as verifyEmail above.
    return withSystemContext(() =>
      this.authEmailService.confirmEmailChange(token),
    );
  }

  async checkVerificationEmailLimit(email: string) {
    // RLS: public resend-verification path (no req.user); see above.
    return withSystemContext(() =>
      this.authEmailService.checkVerificationEmailLimit(email),
    );
  }
}
