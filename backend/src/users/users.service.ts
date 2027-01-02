import {
  assertSharedOwnershipTransferred,
  detachSharedLedgerForErasure,
  eraseSharedUser,
} from "../shared-expenses/shared-erasure";
import {
  Injectable,
  BadRequestException,
  Logger,
  NotFoundException,
  ForbiddenException,
  UnauthorizedException,
} from "@nestjs/common";
import {
  DataSource,
  EntityManager,
  EntityTarget,
  FindOptionsWhere,
  ObjectLiteral,
  Repository,
} from "typeorm";
import { ConfigService } from "@nestjs/config";
import { withScopedDb } from "../common/db/scoped-db";
import { lockOwnedBudgets } from "../budgets/budget-locks.util";
import { skipDeleteAudit } from "../common/db/delete-audit";
import { withSystemContext } from "../common/db/with-context";
import * as bcrypt from "bcryptjs";
import { tr } from "../i18n/translate";
import { User } from "./entities/user.entity";
import { UserPreference } from "./entities/user-preference.entity";
import { lockAdminsForUpdate, wouldRemoveLastAdmin } from "./last-admin.util";
import {
  ensureUserPreferencesRow,
  type UserPreferencePatch,
} from "./user-preference-writer";
import { RefreshToken } from "../auth/entities/refresh-token.entity";
import { PersonalAccessToken } from "../auth/entities/personal-access-token.entity";
import {
  revokeOAuthGrantsAfterCommit,
  revokeStandingCredentials,
  revokeRefreshSessionsAfterCommit,
} from "../auth/credential-revocation";
import { UpdateProfileDto } from "./dto/update-profile.dto";
import { UpdatePreferencesDto } from "./dto/update-preferences.dto";
import { ChangePasswordDto } from "./dto/change-password.dto";
import { DeleteDataDto } from "./dto/delete-data.dto";
import { PasswordBreachService } from "../auth/password-breach.service";
import { ModuleRef } from "@nestjs/core";
import { ExchangeRateService } from "../currencies/exchange-rate.service";
import { CurrenciesService } from "../currencies/currencies.service";
import { BackupEncryptionService } from "../backup/backup-encryption.service";
import { AutoBackupService } from "../backup/auto-backup.service";
import { DemoModeService } from "../common/demo-mode.service";
import { withoutDemoAppearance } from "./demo-appearance.service";
import {
  OidcReauthService,
  type OidcReauthPurpose,
} from "../auth/oidc/oidc-reauth.service";
import {
  localPasswordUsable,
  oidcPasswordLoginAllowed,
} from "../auth/oidc/oidc-password-login";
import { toOwnProfile, type UserProfile } from "./user-profile";
import { isTwoFactorActive } from "../auth/two-factor-state";
import { UserMaintenanceService } from "../common/jobs/user-maintenance.service";
import { assertReportingCurrencyIsFiatIn } from "../currencies/reporting-currency-kind.util";
import {
  EmailChangeService,
  type StagedEmailChange,
} from "./email-change.service";
import {
  emailInUseConflict,
  isUniqueViolation,
  normalizeEmail,
} from "./email-change.util";
import { JointAccountsService } from "../delegation/joint-accounts.service";
import {
  dropInvisibleAccountIds,
  mergeWidgetConfig,
  stripAccountIdsFromWidgetConfig,
} from "./widget-config-merge";

const userNotFound = () =>
  new NotFoundException(tr("errors.users.userNotFound", "User not found"));

const currentPasswordIncorrect = () =>
  new BadRequestException(
    tr(
      "errors.users.currentPasswordIncorrect",
      "Current password is incorrect",
    ),
  );

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    private dataSource: DataSource,
    private passwordBreachService: PasswordBreachService,
    private moduleRef: ModuleRef,
    private demoModeService: DemoModeService,
    private oidcReauth: OidcReauthService,
    private maintenance: UserMaintenanceService,
    private emailChange: EmailChangeService,
    private configService: ConfigService,
  ) {}

  /**
   * One repository call in its own short scoped transaction -- the RLS-era
   * replacement for the injected repositories this class used to hold, with the
   * same autocommit boundary each of those calls had. Multi-statement units use
   * an explicit `withScopedDb` block so their statements share one transaction.
   */
  private scoped<E extends ObjectLiteral, T>(
    entity: EntityTarget<E>,
    fn: (repo: Repository<E>) => Promise<T>,
  ): Promise<T> {
    return withScopedDb(this.dataSource, (manager) =>
      fn(manager.getRepository(entity)),
    );
  }

  async findById(id: string): Promise<User | null> {
    return this.scoped(User, (repo) => repo.findOne({ where: { id } }));
  }

  /** `user` as sent to the person whose account it is. */
  ownProfile(user: User): UserProfile {
    return toOwnProfile(user, oidcPasswordLoginAllowed(this.configService));
  }

  async findByEmail(email: string): Promise<User | null> {
    return this.scoped(User, (repo) => repo.findOne({ where: { email } }));
  }

  async findAll(): Promise<User[]> {
    return this.scoped(User, (repo) => repo.find());
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    const user = await this.scoped(User, (repo) =>
      repo.findOne({ where: { id: userId } }),
    );
    if (!user) throw userNotFound();

    // SECURITY: Require password confirmation when changing email to prevent
    // account takeover via compromised session. The address is normalized the
    // way registration normalizes it, and with SMTP configured the change is
    // only staged here: `users.email` moves when the link sent to the new
    // address is followed (`AuthEmailService.confirmEmailChange`).
    let stagedChange: StagedEmailChange | null = null;
    const columns: Partial<User> = {};
    const target: FindOptionsWhere<User> = { id: userId };
    const newEmail = dto.email !== undefined ? normalizeEmail(dto.email) : null;
    if (newEmail && newEmail !== user.email) {
      if (!dto.currentPassword) {
        throw new BadRequestException(
          tr(
            "errors.users.emailChangePasswordRequired",
            "Current password is required to change email address",
          ),
        );
      }
      // `!user.passwordHash` narrows the type for bcrypt; the helper is the policy.
      if (
        !user.passwordHash ||
        !localPasswordUsable(user, oidcPasswordLoginAllowed(this.configService))
      ) {
        throw new BadRequestException(
          tr(
            "errors.users.emailChangeNoLocalPassword",
            "Cannot change email for accounts without a local password",
          ),
        );
      }
      const isPasswordValid = await bcrypt.compare(
        dto.currentPassword,
        user.passwordHash,
      );
      if (!isPasswordValid) throw currentPasswordIncorrect();
      // The change stands only while the password just proven does: one that
      // was replaced meanwhile must not leave a change behind (INV-AUTH-005).
      target.passwordHash = user.passwordHash;
      // Advisory only: under RLS enforcement this scope sees no other user's
      // row. The unique index is the guard, at confirmation (or at the save
      // below when the change applies immediately).
      const existingUser = await this.scoped(User, (repo) =>
        repo.findOne({
          where: { email: newEmail },
        }),
      );
      if (existingUser) {
        throw emailInUseConflict();
      }
      if (this.emailChange.requiresConfirmation()) {
        stagedChange = this.emailChange.stage(user, newEmail);
        Object.assign(columns, stagedChange.columns);
      } else {
        Object.assign(columns, this.emailChange.immediate(newEmail));
      }
    }

    if (dto.firstName !== undefined) {
      columns.firstName = dto.firstName;
    }
    if (dto.lastName !== undefined) {
      columns.lastName = dto.lastName;
    }

    if (Object.keys(columns).length === 0) return this.ownProfile(user);

    // Only the columns this request owns (CONC-008): saving `user`, read before
    // the password check, would put back a password replaced since.
    let saved: User | null;
    try {
      saved = await this.scoped(User, async (repo) => {
        const { affected } = await repo.update(target, columns);
        return affected ? repo.findOne({ where: { id: userId } }) : null;
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw emailInUseConflict();
      throw error;
    }
    if (!saved) {
      if (target.passwordHash) throw currentPasswordIncorrect();
      throw userNotFound();
    }
    if (stagedChange) {
      await this.emailChange.sendMessages(saved, stagedChange);
    }
    return this.ownProfile(saved);
  }

  async getPreferences(userId: string): Promise<UserPreference> {
    // Materialize the row if it does not exist, then read it back. `language` is
    // seeded from the request locale (browser-detected on first visit, forwarded
    // by the proxy) so a row first materialized here captures the user's UI
    // language rather than defaulting everyone to English.
    //
    // Insert-if-absent rather than read-then-insert: the first page load fires
    // several requests at once, and two of them both finding no row used to mean
    // one got a unique violation on a plain read. Both statements are in one
    // transaction so the value returned is the value that is there.
    return withScopedDb(this.dataSource, async (manager) => {
      await ensureUserPreferencesRow(manager, userId);
      const preferences = await manager
        .getRepository(UserPreference)
        .findOne({ where: { userId } });
      // The insert above guarantees the row; the non-null assertion records that
      // rather than inventing a fallback that could mask a real absence.
      return this.asReported(manager, userId, preferences!);
    });
  }

  /**
   * The preferences row as the client should read it: `twoFactorEnabled` says
   * whether sign-in actually asks for a second factor (`isTwoFactorActive`), not
   * only what the column holds. A flag left on over a cleared secret otherwise
   * shows Settings a 2FA that sign-in never asks for, and hides the Enable
   * button the user needs to enroll again. A copy, so the entity TypeORM loaded
   * is not mutated, and still a `UserPreference`, so the serializer keeps
   * honouring its `@Exclude()` columns.
   */
  private async asReported(
    manager: EntityManager,
    userId: string,
    preferences: UserPreference,
  ): Promise<UserPreference> {
    const user = await manager
      .getRepository(User)
      .findOne({ where: { id: userId } });
    return Object.assign(new UserPreference(), preferences, {
      twoFactorEnabled: isTwoFactorActive(preferences, user),
    });
  }

  async updatePreferences(
    userId: string,
    request: UpdatePreferencesDto,
  ): Promise<UserPreference> {
    // In demo mode the account is shared across all visitors, so appearance and
    // language must not be persisted to it -- otherwise one visitor's choice
    // would reach everybody else until the nightly reset. They are kept in the
    // visitor's own browser instead (`DemoAppearanceService`).
    const dto = this.demoModeService.isDemo
      ? withoutDemoAppearance(request)
      : request;

    // Build a patch of exactly the fields the request supplied, and write only
    // those. The previous shape mutated a loaded entity and `repo.save`d it,
    // which writes back every column that differs from what the entity holds --
    // including columns another request changed in between. `tour_progress`,
    // `last_seen_version` and `dismissed_update_version` are all written by
    // other endpoints on the same row, so saving a Settings form could quietly
    // undo a tour the user had just dismissed in another tab.
    const patch: UserPreferencePatch = {};

    if (dto.defaultCurrency !== undefined) {
      patch.defaultCurrency = dto.defaultCurrency;
    }
    if (dto.dateFormat !== undefined) {
      patch.dateFormat = dto.dateFormat;
    }
    if (dto.numberFormat !== undefined) {
      patch.numberFormat = dto.numberFormat;
    }
    if (dto.theme !== undefined) {
      patch.theme = dto.theme;
    }
    if (dto.colorTheme !== undefined) {
      patch.colorTheme = dto.colorTheme;
    }
    if (dto.uiStyle !== undefined) {
      patch.uiStyle = dto.uiStyle;
    }
    if (dto.timezone !== undefined) {
      patch.timezone = dto.timezone;
    }
    if (dto.notificationEmail !== undefined) {
      patch.notificationEmail = dto.notificationEmail;
    }
    if (dto.gettingStartedDismissed !== undefined) {
      patch.gettingStartedDismissed = dto.gettingStartedDismissed;
    }
    if (dto.aiBubbleEnabled !== undefined) {
      patch.aiBubbleEnabled = dto.aiBubbleEnabled;
    }
    if (dto.aiTriviaEnabled !== undefined) {
      patch.aiTriviaEnabled = dto.aiTriviaEnabled;
    }
    if (dto.showWhatsNew !== undefined) {
      patch.showWhatsNew = dto.showWhatsNew;
    }
    if (dto.lockReconciledTransactions !== undefined) {
      patch.lockReconciledTransactions = dto.lockReconciledTransactions;
    }
    if (dto.investmentDescriptionAsCashPayee !== undefined) {
      patch.investmentDescriptionAsCashPayee =
        dto.investmentDescriptionAsCashPayee;
    }
    if (dto.payeeContactLookupEnabled !== undefined) {
      patch.payeeContactLookupEnabled = dto.payeeContactLookupEnabled;
    }
    if (dto.weekStartsOn !== undefined) {
      patch.weekStartsOn = dto.weekStartsOn;
    }
    if (dto.taxYearStartMonth !== undefined) {
      patch.taxYearStartMonth = dto.taxYearStartMonth;
    }
    if (dto.taxYearStartDay !== undefined) {
      patch.taxYearStartDay = dto.taxYearStartDay;
    }
    if (dto.budgetDigestEnabled !== undefined) {
      patch.budgetDigestEnabled = dto.budgetDigestEnabled;
    }
    if (dto.budgetDigestDay !== undefined) {
      patch.budgetDigestDay = dto.budgetDigestDay;
    }
    if (dto.favouriteReportIds !== undefined) {
      patch.favouriteReportIds = dto.favouriteReportIds;
    }
    if (dto.dashboardWidgets !== undefined) {
      patch.dashboardWidgets = dto.dashboardWidgets;
    }
    if (dto.showCreatedAt !== undefined) {
      patch.showCreatedAt = dto.showCreatedAt;
    }
    if (dto.timeFormat !== undefined) {
      patch.timeFormat = dto.timeFormat;
    }
    if (dto.preferredExchanges !== undefined) {
      patch.preferredExchanges = dto.preferredExchanges;
    }
    if (dto.defaultQuoteProvider !== undefined) {
      patch.defaultQuoteProvider = dto.defaultQuoteProvider;
    }
    if (dto.defaultMapProvider !== undefined) {
      patch.defaultMapProvider = dto.defaultMapProvider;
    }
    if (dto.recentTransactionsLimit !== undefined) {
      patch.recentTransactionsLimit = dto.recentTransactionsLimit;
    }
    if (dto.language !== undefined) {
      patch.language = dto.language;
    }

    // One transaction: materialize the row if absent, capture the currency the
    // refresh decision below compares against, apply the patch, read the result
    // back. The old code did each of those in its own autocommit transaction,
    // so the value it reported was not necessarily the value it wrote.
    const { saved, previousDefaultCurrency } = await withScopedDb(
      this.dataSource,
      async (manager) => {
        await ensureUserPreferencesRow(manager, userId);
        const repo = manager.getRepository(UserPreference);
        // viewDefaults and hiddenTableColumns merge into the stored map (by
        // key, and by table kind) rather than replacing it, so a save from a
        // Settings screen opened before another device changed a different
        // default keeps that default. The merge reads the stored map, so the
        // row is locked for it: two concurrent saves of different keys then
        // both land.
        const merges =
          dto.viewDefaults !== undefined ||
          dto.hiddenTableColumns !== undefined ||
          dto.dashboardWidgetConfig !== undefined;
        const before = await repo.findOne({
          where: { userId },
          ...(merges && {
            lock: { mode: "pessimistic_write" as const },
          }),
        });
        if (dto.dashboardWidgetConfig !== undefined) {
          // Merged by widget id: each slice sent replaces that widget's whole
          // slice, a null slice removes it, and a slice not sent is kept. A
          // widget's settings save then cannot drop the sizes the dashboard's
          // edit mode stored in other slices, nor the reverse. Within a slice
          // the value replaces, so leaving a key out still clears it.
          // An account id that is not the user's (own or joint) is dropped
          // first: each client save path re-sends the arrays it last read.
          const sent = await dropInvisibleAccountIds(
            manager,
            userId,
            dto.dashboardWidgetConfig,
            async () =>
              (
                await this.moduleRef
                  .get(JointAccountsService, { strict: false })
                  .jointGrantsFor(userId)
              ).keys(),
          );
          patch.dashboardWidgetConfig = mergeWidgetConfig(
            before?.dashboardWidgetConfig,
            sent,
          );
        }
        if (dto.viewDefaults !== undefined) {
          // A JSONB map: `QueryDeepPartialEntity` treats a bare
          // `Record<string, unknown>` as a possible nested-entity patch, so say
          // plainly that this value is the column's whole contents.
          patch.viewDefaults = {
            ...(before?.viewDefaults ?? {}),
            ...dto.viewDefaults,
          } as UserPreference["viewDefaults"];
        }
        if (dto.hiddenTableColumns !== undefined) {
          // A JSONB map, cast for the same reason as viewDefaults above.
          patch.hiddenTableColumns = {
            ...(before?.hiddenTableColumns ?? {}),
            ...dto.hiddenTableColumns,
          } as UserPreference["hiddenTableColumns"];
        }
        // Copy the value out now, not after the write: reading it from `before`
        // later would depend on that object not having been touched by the
        // update in between.
        const previousDefaultCurrency = before?.defaultCurrency;
        // The chosen currency's row must exist before the preference that points
        // at it is written (a foreign key), so it is ensured here, in this
        // transaction, and for this user only: a fresh instance holds just USD.
        // No catch -- a failure fails the request, as the foreign key would.
        if (
          dto.defaultCurrency != null &&
          dto.defaultCurrency !== previousDefaultCurrency
        ) {
          // Decision 11 of the crypto spec: a coin is never the reporting
          // currency. Refused here, before the currency is ensured or the
          // preference written, in the same transaction.
          await assertReportingCurrencyIsFiatIn(manager, dto.defaultCurrency);
          const currenciesService = this.moduleRef.get(CurrenciesService, {
            strict: false,
          });
          await currenciesService.ensureCurrencyForUser(
            userId,
            dto.defaultCurrency,
          );
        }
        // The update is written out rather than delegated to
        // `patchUserPreferences`, which looks like duplication and is not: that
        // helper materializes the row itself, and this method has to read
        // `before` *between* the materialization and the write. Routing through
        // it would either insert twice or read `before` as null and lose the
        // previous currency for a first-time user, which is what the refresh
        // decision below turns on.
        if (Object.keys(patch).length > 0) {
          await repo
            .createQueryBuilder()
            .update()
            .set(patch)
            .where("user_id = :userId", { userId })
            .execute();
        }
        const after = await repo.findOne({ where: { userId } });
        return {
          saved: await this.asReported(manager, userId, after!),
          previousDefaultCurrency,
        };
      },
    );

    // Fetch fresh exchange rates whenever the user picks a new default
    // currency so multi-currency totals (Net Worth card, account group totals)
    // can convert immediately instead of waiting for the next daily cron.
    // Resolved lazily via ModuleRef to avoid a UsersModule -> CurrenciesModule
    // import that would create a circular dependency through Notifications.
    if (
      dto.defaultCurrency !== undefined &&
      dto.defaultCurrency !== previousDefaultCurrency
    ) {
      try {
        const exchangeRateService = this.moduleRef.get(ExchangeRateService, {
          strict: false,
        });
        exchangeRateService.refreshAllRates().catch((err) => {
          this.logger.warn(
            `Background exchange rate refresh after default-currency change failed: ${err.message}`,
          );
        });
      } catch (err) {
        this.logger.warn(
          `Could not resolve ExchangeRateService for background refresh: ${err.message}`,
        );
      }
    }

    return saved;
  }

  async changePassword(userId: string, dto: ChangePasswordDto): Promise<void> {
    const user = await this.scoped(User, (repo) =>
      repo.findOne({ where: { id: userId } }),
    );
    if (!user) {
      throw new NotFoundException(
        tr("errors.users.userNotFound", "User not found"),
      );
    }

    // `!user.passwordHash` narrows the type; the helper is the policy.
    if (
      !user.passwordHash ||
      !localPasswordUsable(user, oidcPasswordLoginAllowed(this.configService))
    ) {
      throw new BadRequestException(
        tr("errors.users.noPasswordSet", "No password set for this account"),
      );
    }

    // Verify current password
    const isPasswordValid = await bcrypt.compare(
      dto.currentPassword,
      user.passwordHash,
    );
    if (!isPasswordValid) throw currentPasswordIncorrect();
    const provenHash = user.passwordHash;

    // Check for breached password
    const isBreached = await this.passwordBreachService.isBreached(
      dto.newPassword,
    );
    if (isBreached) {
      throw new BadRequestException(
        tr(
          "errors.users.passwordBreached",
          "This password has been found in a data breach. Please choose a different password.",
        ),
      );
    }

    // Hash and save new password. Every credential the old password stood
    // behind goes in the same transaction: web sessions, API tokens (PATs) and
    // trusted devices (a stolen trusted-device cookie must not bypass 2FA after
    // the user rotates their password). `credential-revocation.ts`.
    const saltRounds = 12;
    const passwordHash = await bcrypt.hash(dto.newPassword, saltRounds);
    await withScopedDb(this.dataSource, async (manager) => {
      // Only while the password just proven is still the one: a reset that
      // committed during the checks above stands (INV-AUTH-005).
      const { affected } = await manager.getRepository(User).update(
        { id: userId, passwordHash: provenHash },
        {
          passwordHash,
          mustChangePassword: false,
          // An unused reset or invite link would replace the password just
          // chosen.
          resetToken: null,
          resetTokenExpiry: null,
        },
      );
      if (!affected) throw currentPasswordIncorrect();
      await manager
        .getRepository(RefreshToken)
        .update({ userId, isRevoked: false }, { isRevoked: true });
      await revokeStandingCredentials(manager, userId);
    });
    // The blanket UPDATE above is a first pass: blocked on a row a concurrent
    // rotation holds, it resumes with its old snapshot and misses the successor
    // that rotation inserted. Converge after the commit, under the family locks.
    await revokeRefreshSessionsAfterCommit(
      this.dataSource,
      userId,
      this.logger,
    );

    // Re-wrap the backup key under the new login password so automatic
    // backups written from now on open with it (earlier ones keep opening with
    // the password they were written under). Best-effort; failures here log
    // but don't fail the password change.
    try {
      const backupEncryption = this.moduleRef.get(BackupEncryptionService, {
        strict: false,
      });
      await backupEncryption.rewrapBackupKey(
        userId,
        dto.newPassword,
        passwordHash,
      );
    } catch (err) {
      this.logger.warn(
        `Could not re-wrap the backup key after change: ${err.message}`,
      );
    }

    // SECURITY: and the OAuth grants an MCP client holds, after the commit.
    await revokeOAuthGrantsAfterCommit(this.moduleRef, userId, this.logger);
  }

  /**
   * Second proof of identity for a destructive action.
   *
   * One method for both providers, because the three branches used to disagree
   * about what counts as proof and the weakest one decided:
   *
   * - OIDC accounts presented a client-supplied string, and any non-empty value
   *   was accepted -- the frontend literally sent `"oidc-session-confirmed"`.
   *   The second factor collapsed into possession of the session (P2-005). Now a
   *   signed, action-bound, one-time artifact minted by the OIDC callback after a
   *   `prompt=login` round trip.
   * - Local accounts with a password: unchanged, bcrypt comparison.
   * - Local accounts with NO password (admin-provisioned, reset not yet
   *   completed) fell off the end of the `else if` and were required to prove
   *   nothing at all. That branch now refuses, which is what the step-up service
   *   has always done for the same state.
   */
  private async reauthenticate(
    user: User,
    purpose: OidcReauthPurpose,
    dto: { password?: string; oidcIdToken?: string } | undefined,
  ): Promise<void> {
    if (user.authProvider === "oidc") {
      await this.oidcReauth.consume(user.id, purpose, dto?.oidcIdToken);
      return;
    }
    if (!user.passwordHash) {
      throw new UnauthorizedException(
        tr(
          "errors.users.reauthUnavailable",
          "Finish setting up your account password before using this action.",
        ),
      );
    }
    if (!dto?.password) {
      throw new UnauthorizedException(
        tr(
          "errors.users.passwordRequiredForDelete",
          "Password is required to confirm this action",
        ),
      );
    }
    const isValid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!isValid) {
      throw new UnauthorizedException(
        tr("errors.users.invalidPassword", "Invalid password"),
      );
    }
  }

  async deleteAccount(
    userId: string,
    dto?: { password?: string; oidcIdToken?: string },
  ): Promise<{ downgraded: boolean }> {
    const user = await this.scoped(User, (repo) =>
      repo.findOne({ where: { id: userId } }),
    );
    if (!user) {
      throw new NotFoundException(
        tr("errors.users.userNotFound", "User not found"),
      );
    }

    // SECURITY: Re-authenticate before account deletion.
    await this.reauthenticate(user, "delete-account", dto);

    // SECURITY: Prevent the last admin from self-deleting, which would leave
    // the system with no administrator.
    //
    // Pre-flight only, so an obviously refused deletion does not first revoke
    // the caller's own sessions. The authoritative check is under the admin lock
    // in the transaction that removes the row -- two admins self-deleting at the
    // same instant each counted two here and each proceeded, and the instance
    // ended up with none.
    if (user.role === "admin") {
      const adminCount = await this.scoped(User, (repo) =>
        repo.count({
          where: { role: "admin" },
        }),
      );
      if (adminCount <= 1) {
        throw new ForbiddenException(
          tr(
            "errors.users.deleteLastAdmin",
            "Cannot delete the last admin account. Promote another user first.",
          ),
        );
      }
    }

    // Pre-flight only, like the last-admin check: a group others joined must be
    // transferred first, and refusing here does not revoke the caller's sessions.
    // `eraseSharedUser` in the delete transaction is the authoritative check.
    // System context, as in AdminService.deleteUser: under RLS the shared
    // tables hide other members' rows from the departing user's own identity.
    // `userId` is the JWT subject, never a request value.
    await withSystemContext(() =>
      withScopedDb(this.dataSource, (manager) =>
        assertSharedOwnershipTransferred(manager, userId),
      ),
    );

    // Looked up before the revocations, so a wiring failure logs nobody out.
    const autoBackup = this.moduleRef.get(AutoBackupService, { strict: false });

    // Revoke all refresh tokens and PATs (forces re-login either way).
    await this.scoped(RefreshToken, (repo) =>
      repo.update({ userId, isRevoked: false }, { isRevoked: true }),
    );
    await this.scoped(PersonalAccessToken, (repo) =>
      repo.update({ userId, isRevoked: false }, { isRevoked: true }),
    );

    // A full account that is also a delegate of someone else is demoted to
    // a pure delegate instead of being removed: their own data goes, but
    // their login and the delegate access others granted them stay, so
    // they can keep acting as a delegate.
    if (await this.isActingDelegate(userId)) {
      await this.purgeForDowngrade(userId);
      // The user row survives, so a surviving grant could still act as this
      // user: a failed revoke is rethrown (fail closed), even though the purge
      // has committed. A retry is safe: the purge and the revoke are idempotent.
      await revokeOAuthGrantsAfterCommit(this.moduleRef, userId, this.logger);
      return { downgraded: true };
    }

    // The backup location is read from a settings row that cascades with the
    // user, so it is resolved before the delete and erased after the commit.
    const backupLocation = await autoBackup.resolveLocationForErasure(userId);

    // Clear the rows that point at the user before removing it. Databases
    // predating migration 108 can carry TypeORM-generated foreign keys with no
    // ON DELETE CASCADE, which abort the delete outright; the sessions, tokens
    // and preferences are worthless once the account is gone either way.
    // Delegate sessions acting *as* this user go too -- the owner they point
    // at is about to disappear.
    // System context for the same reason as the pre-flight above.
    await withSystemContext(() =>
      withScopedDb(this.dataSource, async (manager) => {
        // The authoritative last-admin check, in the transaction that removes the
        // row and while the lock over the admin set is still held.
        if (
          user.role === "admin" &&
          wouldRemoveLastAdmin(await lockAdminsForUpdate(manager), userId)
        ) {
          throw new ForbiddenException(
            tr(
              "errors.users.deleteLastAdmin",
              "Cannot delete the last admin account. Promote another user first.",
            ),
          );
        }

        // The users cascade removes the audit records with the account.
        await skipDeleteAudit(manager);
        // shared_groups.owner_user_id and shared_memberships.user_id are ON DELETE
        // RESTRICT; the admin path erases them the same way.
        await eraseSharedUser(manager, userId);

        const refreshTokens = manager.getRepository(RefreshToken);
        await refreshTokens.delete({ userId });
        await refreshTokens.delete({ actingAsUserId: userId });
        await manager.getRepository(PersonalAccessToken).delete({ userId });
        await manager.getRepository(UserPreference).delete({ userId });
        // The user's custom currencies lose their creator when the row goes
        // (ON DELETE SET NULL, and a trigger deactivates them): lock them first,
        // then drop the ones nothing references, so none lingers as a system
        // currency nobody can edit or delete.
        const currencies = this.moduleRef.get(CurrenciesService, {
          strict: false,
        });
        const createdCodes = await currencies.lockCurrenciesCreatedBy(
          manager,
          userId,
        );
        await manager.getRepository(User).remove(user);
        await currencies.removeUnreferencedCurrencies(manager, createdCodes);
      }),
    );
    // SECURITY: the account is gone; end the OAuth grants an MCP client holds.
    // A failure is logged, not rethrown: the user row no longer exists, so
    // findAccount and validateAccessToken both reject any remaining token
    // ("not_found"), and a 500 would misreport a done delete.
    await this.revokeOAuthAfterDelete(userId);
    // After the revoke: erasing can take many store calls.
    if (backupLocation) {
      await autoBackup.eraseStoredBackups(userId, backupLocation);
    }
    return { downgraded: false };
  }

  /** OAuth revoke after a committed self-delete; a failure is logged only. */
  private async revokeOAuthAfterDelete(userId: string): Promise<void> {
    try {
      await revokeOAuthGrantsAfterCommit(this.moduleRef, userId, this.logger);
    } catch {
      this.logger.error(
        `Account ${userId} was deleted by its owner, but revoking its OAuth grants failed; revoke them by hand`,
      );
    }
  }

  /**
   * `reauthPurpose` names the action the caller's re-authentication artifact must
   * have been minted for. It defaults to the Settings "delete my data" flow; the
   * .mny import's wipe-first mode passes its own, so an artifact obtained for one
   * cannot silently drive the other -- they present different confirmations to
   * the user and one of them is followed by an import.
   *
   * @param initiator who asked. `"user-request"` is the self-service flow and
   *   must not overlap another operation replacing this account's data, so it
   *   takes the maintenance lease. `"mny-import"` is the importer's "start
   *   fresh" wipe, which already holds the user's single import slot -- taking
   *   the lease there would have it refuse itself, and consulting it would
   *   refuse on the importer's own in-flight job (audit DR-04-02).
   */
  async deleteData(
    userId: string,
    dto: DeleteDataDto,
    reauthPurpose: OidcReauthPurpose = "delete-data",
    initiator: "user-request" | "mny-import" = "user-request",
  ): Promise<{ deleted: Record<string, number> }> {
    if (initiator === "user-request") {
      return this.maintenance.withMaintenanceLease(
        userId,
        "delete my data",
        () => this.deleteDataWithinLease(userId, dto, reauthPurpose),
      );
    }
    return this.deleteDataWithinLease(userId, dto, reauthPurpose);
  }

  private async deleteDataWithinLease(
    userId: string,
    dto: DeleteDataDto,
    reauthPurpose: OidcReauthPurpose,
  ): Promise<{ deleted: Record<string, number> }> {
    const user = await this.scoped(User, (repo) =>
      repo.findOne({ where: { id: userId } }),
    );
    if (!user) {
      throw new NotFoundException(
        tr("errors.users.userNotFound", "User not found"),
      );
    }

    // SECURITY: Re-authenticate before destructive operation.
    await this.reauthenticate(user, reauthPurpose, dto);

    const deleted = await withScopedDb(this.dataSource, (manager) =>
      this.runOwnedDataDeletes(userId, dto, manager),
    );
    this.logger.log(`User ${userId} deleted data: ${JSON.stringify(deleted)}`);
    return { deleted };
  }

  /**
   * Deletes all data owned by a user -- the same set the self-service
   * "delete my data" flow removes. Runs inside the caller's transaction.
   * `opts` mirror DeleteDataDto's optional toggles.
   */
  private async runOwnedDataDeletes(
    userId: string,
    opts: {
      deletePayees?: boolean;
      deleteAccounts?: boolean;
      deleteCategories?: boolean;
      deleteExchangeRates?: boolean;
    },
    manager: EntityManager,
  ): Promise<Record<string, number>> {
    // A wipe the user asked for: keeping a copy of the rows would contradict it.
    await skipDeleteAudit(manager);
    await detachSharedLedgerForErasure(manager, userId);
    const deleted: Record<string, number> = {};

    // Always deleted: financial transaction data, investments, summaries, budgets

    // Investment data (FK-safe order)
    let result = await manager.query(
      "DELETE FROM investment_transactions WHERE user_id = $1",
      [userId],
    );
    deleted.investmentTransactions = result[1] ?? 0;

    result = await manager.query(
      `DELETE FROM holdings WHERE account_id IN
         (SELECT id FROM accounts WHERE user_id = $1)`,
      [userId],
    );
    deleted.holdings = result[1] ?? 0;

    result = await manager.query(
      `DELETE FROM security_prices WHERE security_id IN
         (SELECT id FROM securities WHERE user_id = $1)`,
      [userId],
    );
    deleted.securityPrices = result[1] ?? 0;

    // Scheduled transactions (before securities: they reference investment_security_id)
    await manager.query(
      `DELETE FROM scheduled_transaction_overrides WHERE scheduled_transaction_id IN
         (SELECT id FROM scheduled_transactions WHERE user_id = $1)`,
      [userId],
    );

    await manager.query(
      `DELETE FROM scheduled_transaction_splits WHERE scheduled_transaction_id IN
         (SELECT id FROM scheduled_transactions WHERE user_id = $1)`,
      [userId],
    );

    result = await manager.query(
      "DELETE FROM scheduled_transactions WHERE user_id = $1",
      [userId],
    );
    deleted.scheduledTransactions = result[1] ?? 0;

    result = await manager.query("DELETE FROM securities WHERE user_id = $1", [
      userId,
    ]);
    deleted.securities = result[1] ?? 0;

    // Reminders first, while their source link still says whose nag each one
    // is. A reminder is a TEMPLATE the cron re-emits, so one left behind would
    // go on writing fresh notifications -- and pushing and emailing them --
    // after the user asked for their data to be gone. The account survives
    // this flow, so the users(id) CASCADE never fires, and deleting the
    // notifications below would only SET NULL the link, not stop the nag.
    // (`notification_preferences` is deliberately kept: it is a setting, like
    // `user_preferences`, not data about the user's money.)
    result = await manager.query(
      `DELETE FROM notification_reminders WHERE user_id = $1`,
      [userId],
    );
    deleted.notificationReminders = result[1] ?? 0;

    result = await manager.query(
      `DELETE FROM notifications WHERE user_id = $1`,
      [userId],
    );
    deleted.notifications = result[1] ?? 0;

    // The devices this account registered for push. Left behind, "delete my
    // data" kept the endpoint and both encryption keys for every device, they
    // went on counting against the per-account device cap, and anything a
    // producer sent still arrived on the user's phone -- after they had asked
    // for their data to be gone. The account survives this flow, so nothing
    // cascades: it has to be deleted here.
    result = await manager.query(
      `DELETE FROM push_subscriptions WHERE user_id = $1`,
      [userId],
    );
    deleted.pushDevices = result[1] ?? 0;

    // The stored copy of each bank account's last download: transaction data,
    // and deleting the accounts only unlinks the bank accounts that hold it.
    await manager.query(
      "DELETE FROM bank_sync_last_downloads WHERE user_id = $1",
      [userId],
    );

    await lockOwnedBudgets(manager, userId);
    result = await manager.query(
      `DELETE FROM budget_period_buckets WHERE budget_period_id IN
         (SELECT bp.id FROM budget_periods bp
          JOIN budgets b ON bp.budget_id = b.id
          WHERE b.user_id = $1)`,
      [userId],
    );
    deleted.budgetPeriodBuckets = result[1] ?? 0;

    result = await manager.query(
      `DELETE FROM budget_period_categories WHERE budget_period_id IN
         (SELECT bp.id FROM budget_periods bp
          JOIN budgets b ON bp.budget_id = b.id
          WHERE b.user_id = $1)`,
      [userId],
    );
    deleted.budgetPeriodCategories = result[1] ?? 0;

    result = await manager.query(
      `DELETE FROM budget_periods WHERE budget_id IN
         (SELECT id FROM budgets WHERE user_id = $1)`,
      [userId],
    );
    deleted.budgetPeriods = result[1] ?? 0;

    result = await manager.query(
      `DELETE FROM budget_category_months WHERE budget_category_id IN
         (SELECT bc.id FROM budget_categories bc
          JOIN budgets b ON bc.budget_id = b.id
          WHERE b.user_id = $1)`,
      [userId],
    );
    deleted.budgetCategoryMonths = result[1] ?? 0;

    result = await manager.query(
      `DELETE FROM budget_categories WHERE budget_id IN
         (SELECT id FROM budgets WHERE user_id = $1)`,
      [userId],
    );
    deleted.budgetCategories = result[1] ?? 0;

    result = await manager.query(
      `DELETE FROM budget_buckets WHERE budget_id IN
         (SELECT id FROM budgets WHERE user_id = $1)`,
      [userId],
    );
    deleted.budgetBuckets = result[1] ?? 0;

    result = await manager.query("DELETE FROM budgets WHERE user_id = $1", [
      userId,
    ]);
    deleted.budgets = result[1] ?? 0;

    // The unfinished budget in the wizard: built on the history deleted here
    await manager.query("DELETE FROM budget_wizard_drafts WHERE user_id = $1", [
      userId,
    ]);
    // And the months waiting for a recalculation of the periods deleted here
    await manager.query(
      "DELETE FROM budget_ledger_changes WHERE user_id = $1",
      [userId],
    );

    // Transaction tags
    await manager.query(
      `DELETE FROM transaction_split_tags WHERE transaction_split_id IN
         (SELECT ts.id FROM transaction_splits ts
          JOIN transactions t ON ts.transaction_id = t.id
          WHERE t.user_id = $1)`,
      [userId],
    );

    await manager.query(
      `DELETE FROM transaction_tags WHERE transaction_id IN
         (SELECT id FROM transactions WHERE user_id = $1)`,
      [userId],
    );

    // Transaction splits
    result = await manager.query(
      `DELETE FROM transaction_splits WHERE transaction_id IN
         (SELECT id FROM transactions WHERE user_id = $1)`,
      [userId],
    );
    deleted.transactionSplits = result[1] ?? 0;

    // Warranties and their claims. The transaction link is ON DELETE SET NULL
    // and the account survives this flow, so neither the transactions delete
    // below nor a users(id) CASCADE reaches them: left here, every warranty the
    // user recorded would outlive "delete my data". Claims first, for order's
    // sake (they would cascade from the warranty anyway).
    result = await manager.query(
      "DELETE FROM warranty_claims WHERE user_id = $1",
      [userId],
    );
    deleted.warrantyClaims = result[1] ?? 0;

    result = await manager.query("DELETE FROM warranties WHERE user_id = $1", [
      userId,
    ]);
    deleted.warranties = result[1] ?? 0;

    // The deleted-transactions audit: the user asked for the data to be gone.
    // Cleared before the transactions delete, so a record that delete wrote
    // would survive.
    await manager.query("DELETE FROM deleted_transactions WHERE user_id = $1", [
      userId,
    ]);

    // Transactions
    result = await manager.query(
      "DELETE FROM transactions WHERE user_id = $1",
      [userId],
    );
    deleted.transactions = result[1] ?? 0;

    // Tags (now that transaction_tags are gone)
    result = await manager.query("DELETE FROM tags WHERE user_id = $1", [
      userId,
    ]);
    deleted.tags = result[1] ?? 0;

    // Monthly account balances
    result = await manager.query(
      "DELETE FROM monthly_account_balances WHERE user_id = $1",
      [userId],
    );
    deleted.monthlyBalances = result[1] ?? 0;

    // Custom reports
    result = await manager.query(
      "DELETE FROM custom_reports WHERE user_id = $1",
      [userId],
    );
    deleted.customReports = result[1] ?? 0;

    // Saved filters: they name the rows deleted above
    result = await manager.query(
      "DELETE FROM saved_filters WHERE user_id = $1",
      [userId],
    );
    deleted.savedFilters = result[1] ?? 0;

    // Import column mappings
    result = await manager.query(
      "DELETE FROM import_column_mappings WHERE user_id = $1",
      [userId],
    );
    deleted.importMappings = result[1] ?? 0;

    // Which account a bank's OFX statements go to: accounts may be kept by
    // this flow, so the cascade from them is not enough.
    await manager.query(
      "DELETE FROM import_source_accounts WHERE user_id = $1",
      [userId],
    );

    // KMyMoney sync keys, the keyless marker included (docs/specs/kmymoney-sync.md
    // 6.5): the rows they describe are gone, so the next KMyMoney import starts
    // a new sync history and is not gated. Children first; they would cascade
    // from the files anyway, but not from a mapped account this flow keeps.
    await manager.query(
      "DELETE FROM kmy_sync_transaction_rows WHERE user_id = $1",
      [userId],
    );
    await manager.query(
      "DELETE FROM kmy_sync_transactions WHERE user_id = $1",
      [userId],
    );
    await manager.query("DELETE FROM kmy_sync_entities WHERE user_id = $1", [
      userId,
    ]);
    await manager.query("DELETE FROM kmy_sync_files WHERE user_id = $1", [
      userId,
    ]);

    // AI data
    result = await manager.query("DELETE FROM ai_insights WHERE user_id = $1", [
      userId,
    ]);
    deleted.aiInsights = result[1] ?? 0;

    await manager.query("DELETE FROM dashboard_trivia WHERE user_id = $1", [
      userId,
    ]);

    await manager.query("DELETE FROM ai_usage_logs WHERE user_id = $1", [
      userId,
    ]);

    // Transaction rules (the application trace cascades from the rule)
    result = await manager.query(
      "DELETE FROM transaction_rules WHERE user_id = $1",
      [userId],
    );
    deleted.transactionRules = result[1] ?? 0;

    // Financial institutions. accounts.institution_id is ON DELETE SET NULL,
    // so this is safe whether or not opts.deleteAccounts also removes the
    // accounts that referenced them.
    result = await manager.query(
      "DELETE FROM institutions WHERE user_id = $1",
      [userId],
    );
    deleted.institutions = result[1] ?? 0;

    // Optional: delete payees (before accounts, since payee default_category_id
    // references categories, and accounts may reference payee-related data)
    if (opts.deletePayees) {
      await manager.query("DELETE FROM payee_aliases WHERE user_id = $1", [
        userId,
      ]);
      result = await manager.query("DELETE FROM payees WHERE user_id = $1", [
        userId,
      ]);
      deleted.payees = result[1] ?? 0;
    }

    // Optional: delete accounts (must come after transactions)
    if (opts.deleteAccounts) {
      // These keep account ids with no foreign key (JSONB, UUID[]); they would
      // name deleted accounts. One naming no account (empty = all accounts, or
      // a typed-in starting value) stays valid and is kept. A scenario's cash
      // flows cascade from it.
      await manager.query(
        "DELETE FROM investment_reports WHERE user_id = $1 AND jsonb_array_length(COALESCE(config->'accountIds', '[]'::jsonb)) > 0",
        [userId],
      );
      await manager.query(
        "DELETE FROM monte_carlo_scenarios WHERE user_id = $1 AND cardinality(account_ids) > 0",
        [userId],
      );
      const accountRows: { id: string }[] = await manager.query(
        "SELECT id FROM accounts WHERE user_id = $1",
        [userId],
      );
      await stripAccountIdsFromWidgetConfig(
        manager,
        userId,
        accountRows.map((r) => r.id),
      );
      result = await manager.query("DELETE FROM accounts WHERE user_id = $1", [
        userId,
      ]);
      deleted.accounts = result[1] ?? 0;
    } else {
      // Reset account balances to opening balance when transactions are deleted
      await manager.query(
        "UPDATE accounts SET current_balance = opening_balance WHERE user_id = $1",
        [userId],
      );
      // The statements recorded reconciliations of the transactions just
      // deleted, so they go too (account documents D11); their files cascade
      // and the tombstone trigger schedules the bytes. The account's own
      // documents stay with the account. Deleted accounts take both by cascade.
      result = await manager.query(
        "DELETE FROM account_statements WHERE user_id = $1",
        [userId],
      );
      deleted.accountStatements = result[1] ?? 0;
    }

    // Optional: delete categories (must come after transactions and budgets)
    if (opts.deleteCategories) {
      // Clear payee default_category_id references first
      await manager.query(
        `UPDATE payees SET default_category_id = NULL WHERE user_id = $1`,
        [userId],
      );
      // Clear account category references
      await manager.query(
        `UPDATE accounts SET principal_category_id = NULL,
           interest_category_id = NULL, asset_category_id = NULL
           WHERE user_id = $1`,
        [userId],
      );
      result = await manager.query(
        "DELETE FROM categories WHERE user_id = $1",
        [userId],
      );
      deleted.categories = result[1] ?? 0;
      // The groups are the categories' reference data and go with them
      // (docs/specs/category-tax-groups.md section 5).
      result = await manager.query(
        "DELETE FROM category_groups WHERE user_id = $1",
        [userId],
      );
      deleted.categoryGroups = result[1] ?? 0;
      // Tax forms are reference data too; their lines cascade. Categories
      // are gone, so no reference is left to clear.
      result = await manager.query("DELETE FROM tax_forms WHERE user_id = $1", [
        userId,
      ]);
      deleted.taxForms = result[1] ?? 0;
    }

    // Optional: delete exchange rates
    if (opts.deleteExchangeRates) {
      result = await manager.query(
        "DELETE FROM user_currency_preferences WHERE user_id = $1",
        [userId],
      );
      deleted.exchangeRates = result[1] ?? 0;
    }

    // Clear action history (undo/redo) -- references deleted entities
    result = await manager.query(
      "DELETE FROM action_history WHERE user_id = $1",
      [userId],
    );
    deleted.actionHistory = result[1] ?? 0;

    return deleted;
  }

  /** True if the user is a delegate of someone else (has incoming access). */
  async isActingDelegate(userId: string): Promise<boolean> {
    const rows = await withScopedDb(this.dataSource, (manager) =>
      manager.query(
        "SELECT 1 FROM account_delegates WHERE delegate_user_id = $1 LIMIT 1",
        [userId],
      ),
    );
    return rows.length > 0;
  }

  /**
   * Wipes everything the user owns but keeps their login and the delegate
   * access others granted them -- demoting a full account to a pure
   * delegate. Delegations the user owned are removed (their accounts are
   * gone); the rows where they are the delegate are left untouched, and
   * is_delegate_only is flipped back to true so the row is hidden from
   * admin User Management and no "self" context is offered.
   */
  async purgeForDowngrade(userId: string): Promise<void> {
    // System context: eraseSharedUser touches other members' shared rows, which
    // RLS hides from the user's own identity (nesting inside AdminService's
    // system context just re-enters the same context).
    await withSystemContext(() =>
      withScopedDb(this.dataSource, async (manager) => {
        await eraseSharedUser(manager, userId);
        await this.runOwnedDataDeletes(
          userId,
          {
            deletePayees: true,
            deleteAccounts: true,
            deleteCategories: true,
            deleteExchangeRates: true,
          },
          manager,
        );
        await manager.query(
          "DELETE FROM account_delegates WHERE owner_user_id = $1",
          [userId],
        );
        await manager.query(
          "UPDATE users SET is_delegate_only = true WHERE id = $1",
          [userId],
        );
      }),
    );
  }
}
