import {
  categoryTypesAmong,
  transferCategoryIdsAmong,
} from "./writers/fit-mny-category";
import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  forwardRef,
} from "@nestjs/common";
import { DataSource, In } from "typeorm";
import { I18nService } from "nestjs-i18n";
import { withScopedDb } from "../../common/db/scoped-db";
import { lockAbbreviationNamespace } from "../../common/db/locks";
import {
  withRequestSource,
  withUserContext,
} from "../../common/db/with-context";
import {
  isValidIanaTimezone,
  todayInTimezoneOrUtc,
} from "../../common/date-utils";
import { getRequestTimezone } from "../../common/request-context";
import { getStoredTimezoneOfUser } from "../../common/users-by-timezone.util";
import { Account } from "../../accounts/entities/account.entity";
import { Holding } from "../../securities/entities/holding.entity";
import { HoldingsService } from "../../securities/holdings.service";
import { UserPreference } from "../../users/entities/user-preference.entity";
import { UsersService } from "../../users/users.service";
import { CurrenciesService } from "../../currencies/currencies.service";
import { roundMoney, roundToDecimals } from "../../common/round.util";
import { tr } from "../../i18n/translate";
import { storedLanguageTranslator } from "../stored-language-translator";
import { ImportPostProcessingService } from "../import-post-processing.service";
import { TransactionRulesApplierService } from "../../transaction-rules/transaction-rules-applier.service";
import { TagsService } from "../../tags/tags.service";
import { ImportJob } from "./entities/import-job.entity";
import { MnyStagedFileMissingError } from "./mny-errors";
import {
  JOB_FAILED_ERROR_KEY,
  JobRunContext,
  MnyImportJobService,
  importAlreadyRunningException,
} from "./mny-import-job.service";
import { MnyParsedFile } from "./mny-parser.service";
import {
  ImportSourceFormat,
  ImportSourceParser,
  KMY_SOURCE_PARSER,
} from "./model/import-source";
import { MnyMarketRateService } from "./mny-market-rates.service";
import { MnyStagingService } from "./mny-staging.service";
import {
  MnyAccountVerification,
  MnyHoldingVerification,
  MnyImportResult,
  balanceMatches,
  quantityMatches,
} from "./model/mny-import-job";
import {
  MnyImportOptions,
  resolveImportOptions,
} from "./model/mny-import-options";
import {
  MnyWarning,
  summarizeWarnings,
  warningLookup,
} from "./model/mny-warnings";
import {
  applyDeferredClosures,
  writeAccounts,
  writeCategories,
  writePayees,
} from "./writers/write-reference";
import {
  writeAccountBalances,
  writeTransactions,
} from "./writers/write-transactions";
import { writeInvestments, writeSecurities } from "./writers/write-investments";
import { writeSecuritySplits } from "./writers/write-security-splits";
import { applyImportRules } from "./writers/apply-import-rules";
import {
  writePayeeExtras,
  WrittenPayeeExtras,
} from "./writers/write-payee-extras";
import { writeBills } from "./writers/write-bills";
import { throttleProgress } from "./writers/progress-throttle";
import { writeLoans } from "./writers/write-loans";
import { writeTags } from "./writers/write-tags";
import {
  WrittenCategoryAttributes,
  writeCategoryAttributes,
} from "./writers/write-category-attributes";
import { MoneyTextTranslator } from "./model/money-category-groups";
import { selectedBills } from "./map/map-bills";
import {
  KMY_PRICE_SOURCE,
  MNY_PRICE_SOURCE,
  writeExchangeRates,
  writeSecurityPrices,
} from "./writers/write-prices";
import { preferredCurrency } from "../../common/default-currency.util";
import {
  KmySyncSession,
  finishKmySync,
  mergeKmyAccounts,
  mergeKmyCategories,
  mergeKmyPayees,
  mergeKmySecurities,
  mergeKmyTags,
  prepareKmySync,
} from "../kmy/sync/kmy-sync-session";
import { applyKmySyncUpdates } from "../kmy/sync/kmy-sync-update";
import { KmySyncResult, summarizeKmySync } from "../kmy/sync/kmy-sync-summary";

/** What a parse finds that the finished import checks again for itself. */
const PREVIEW_ONLY_WARNINGS: ReadonlySet<MnyWarning["code"]> = new Set<
  MnyWarning["code"]
>(["mappedBalanceDiffers", "holdingsMismatch"]);

/**
 * Runs a `.mny` import: staged bytes in, Monize rows and a verification report
 * out.
 *
 * The whole **write** is one transaction, so a failure *before it commits*
 * leaves nothing behind. What that transaction does not cover is everything
 * after it: post-processing, verification, staged-byte removal and the terminal
 * status write. A failure there leaves every imported row in place, and the row
 * used to advertise itself as retryable anyway -- so Retry inserted the file a
 * second time under fresh UUIDs, because the mapper generates new ids on every
 * parse and nothing on an imported row identifies its source record (audit
 * P4-002). `writeAll` therefore sets `import_jobs.data_committed` inside its own
 * transaction, and `MnyImportJobService.fail` will not call such a run
 * retryable.
 *
 * Progress still reaches the wizard mid-flight because the job service publishes
 * it on its own connection -- see `runOutsideActiveScopedManager`.
 *
 * The optional "start fresh" wipe happens in `start`, outside the job body, for
 * a security reason as much as an ordering one: `UsersService.deleteData`
 * re-authenticates, and its credentials must never be written into
 * `import_jobs.options`. It runs *after* the job row is inserted, though: the
 * row is this user's import lock, and a destructive operation performed before
 * the lock is held is one two concurrent requests can both perform. A wipe that
 * fails takes the row back out with it.
 */

/** `holdings.quantity` is `decimal(20,8)`. */
const HOLDING_DECIMALS = 8;

/** Credentials the existing delete-my-data operation requires. */
export interface WipeCredentials {
  readonly password?: string;
  readonly oidcIdToken?: string;
}

export interface StartImportInput {
  readonly stagedFileId: string;
  /** Default `mny`. A staged file of the other format is refused as missing. */
  readonly sourceFormat?: ImportSourceFormat;
  readonly options?: Partial<MnyImportOptions>;
  readonly wipeCredentials?: WipeCredentials;
}

@Injectable()
export class MnyImportService {
  private readonly logger = new Logger(MnyImportService.name);

  constructor(
    private dataSource: DataSource,
    private staging: MnyStagingService,
    private parser: MnyMarketRateService,
    private jobs: MnyImportJobService,
    private postProcessing: ImportPostProcessingService,
    @Inject(forwardRef(() => UsersService))
    private usersService: UsersService,
    @Inject(forwardRef(() => CurrenciesService))
    private currencies: CurrenciesService,
    @Inject(forwardRef(() => HoldingsService))
    private holdings: HoldingsService,
    private rulesApplier: TransactionRulesApplierService,
    private tags: TagsService,
    @Optional()
    @Inject(KMY_SOURCE_PARSER)
    private readonly kmyParser?: ImportSourceParser,
    // Global in the app; absent, the names an import writes from Money's
    // built-in text stay in English.
    @Optional()
    private readonly i18n?: I18nService,
  ) {}

  /**
   * Translates Money's built-in text -- category group names and neutral tax
   * lines -- into the importing user's stored language (else the request's,
   * else English), as the default categories are seeded. The preview and the
   * job both parse with it, so the preview names what the job writes. A failed
   * read only leaves the names in English.
   */
  async categoryTextTranslator(
    userId: string,
  ): Promise<MoneyTextTranslator | undefined> {
    const i18n = this.i18n;
    if (!i18n) {
      return undefined;
    }
    try {
      return await withScopedDb(this.dataSource, (m) =>
        storedLanguageTranslator(m, i18n, userId),
      );
    } catch (error) {
      this.logger.warn(
        `Could not read the language of user ${userId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return undefined;
    }
  }

  /**
   * The zone an import is dated in: the request's when valid, else the user's
   * stored one (preference, else the cached client zone). A failed read only
   * leaves it unset. `requestTimezone` is passed by a caller already past its
   * request scope.
   */
  async resolveImportTimezone(
    userId: string,
    requestTimezone: string | undefined = getRequestTimezone(),
    jobId?: string,
  ): Promise<string | undefined> {
    if (isValidIanaTimezone(requestTimezone)) {
      return requestTimezone;
    }
    try {
      return await withScopedDb(this.dataSource, (m) =>
        getStoredTimezoneOfUser(m, userId),
      );
    } catch (error) {
      this.logger.warn(
        `Could not read the timezone of user ${userId}${
          jobId ? ` for import job ${jobId}` : ""
        }: ${error instanceof Error ? error.message : String(error)}`,
      );
      return undefined;
    }
  }

  /**
   * The day a preview dates the file by. `at` is the instant it stages the
   * file, so the job can derive the same day later (`runImport`).
   * shortcut: the zone is read again at job time, so a timezone change between
   * preview and import moves the day; store the day in a column if that matters.
   */
  async importAsOf(userId: string, at: Date = new Date()): Promise<string> {
    const zone = await this.resolveImportTimezone(userId);
    return todayInTimezoneOrUtc(zone ?? "UTC", at);
  }

  /**
   * In order: validate the staged file, acquire this user's single active-import
   * slot, then optionally re-authenticate and wipe, then start the background
   * worker. Returns the job row the wizard polls.
   *
   * The order is the safety property, not an implementation detail. The job row
   * is the lock, so it is taken before anything destructive; a summary that reads
   * "optionally wipes, creates the job" describes the race this method was
   * changed to close, and a maintainer following it would reopen it.
   */
  async start(userId: string, input: StartImportInput): Promise<ImportJob> {
    const staged = await this.staging.findInfo(userId, input.stagedFileId);
    const format: ImportSourceFormat = input.sourceFormat ?? "mny";
    if (!staged || (staged.sourceFormat ?? "mny") !== format) {
      throw new NotFoundException(
        format === "kmy"
          ? tr(
              "errors.import.kmyStagedFileMissing",
              "The uploaded KMyMoney file is no longer available. Please upload it again.",
            )
          : tr(
              "errors.import.mnyStagedFileMissing",
              "The uploaded Money file is no longer available. Please upload it again.",
            ),
      );
    }

    // Advisory: it saves a doomed INSERT and gives the same 409, but it cannot
    // decide anything -- two requests can both read false here. `jobs.create`
    // is what actually refuses, on the database's own unique index.
    if (await this.jobs.hasActiveJob(userId)) {
      throw importAlreadyRunningException();
    }

    const options = resolveImportOptions(input.options);

    // The job row is the lock, so it is taken *before* the destructive wipe:
    // with the wipe first, two concurrent starts could both pass the advisory
    // check and both delete the user's data before either row existed.
    const job = await (format === "mny"
      ? this.jobs.create(userId, staged.id, options)
      : this.jobs.create(userId, staged.id, options, format));

    // Still outside the job body, and never with the credentials in tow:
    // `deleteData` re-authenticates, so running it in the body would mean
    // writing the user's password into `import_jobs.options`, and a failed
    // re-authentication must fail the request rather than a background job.
    if (options.wipeExistingData) {
      try {
        await this.usersService.deleteData(
          userId,
          {
            password: input.wipeCredentials?.password,
            oidcIdToken: input.wipeCredentials?.oidcIdToken,
            deleteAccounts: true,
            deleteCategories: true,
            deletePayees: true,
          },
          // Its own re-authentication purpose: this wipe is confirmed in the import
          // wizard, not in Settings, so an artifact obtained for one must not drive
          // the other (P2-005).
          "import-wipe",
          // And its own initiator, which is not the same question.
          //
          // `deleteData` defaults to "user-request", which takes the maintenance
          // lease -- whose active-import check would see the pending job the
          // line above just created and refuse this wipe with a 409, so
          // `wipeExistingData` could never start. The import already holds the
          // exclusion this wipe needs: `MnyImportJobService.create` took
          // `LockScope.UserImport` and its job row is what refuses a concurrent
          // restore or delete-my-data. Taking the lease again here would be a
          // second claim on a slot this request already owns.
          "mny-import",
        );
        // The wipe deleted every row an earlier import committed, so the keys
        // that refuse a second import of those bytes go with them; held, they
        // would make this import's own commit refuse the file (A26-H08).
        await this.jobs.releaseCommittedContent(userId);
      } catch (error) {
        // The request is refused, so the slot it took must go back. The stale
        // reap in `create` would clear it on the next start anyway, but only
        // after it has been stale for JOB_STALE_AFTER_MS -- and the user is
        // looking at the failed wipe now, so the retry is immediate.
        await this.jobs.discard(userId, job.id).catch(() => undefined);
        throw error;
      }
      this.logger.log(
        `Wiped existing data for user ${userId} before .mny import`,
      );
    }

    // Unawaited on purpose (design ADR-3): the request returns the job id and
    // the wizard polls. `withUserContext` keeps an identity for the async chain
    // once the request scope is gone.
    //
    // The identity also carries the user's timezone: the stored balances the
    // import writes are cut at `todayYMD()`, which is the server's day without
    // it, so a transaction dated the user's today would be left out. The zone
    // is the request's (read here, before the request scope is gone: what the
    // user's own requests use), else the stored one. Unlike the crons (which
    // fall back to UTC for a determinate day) no zone stays unset here, as it
    // does for the same user's REST calls. A failed zone read must not fail the
    // import: it only means the zone stays unset.
    const requestTimezone = getRequestTimezone();
    void withUserContext(userId, async () => {
      const timezone = await this.resolveImportTimezone(
        userId,
        requestTimezone,
        job.id,
      );
      return withUserContext(
        userId,
        () =>
          withRequestSource("import", () =>
            this.jobs.runClaimed(userId, job.id, (context) =>
              format === "mny"
                ? this.runImport(userId, staged.id, options, context)
                : this.runImport(userId, staged.id, options, context, {
                    format,
                    filename: staged.filename,
                  }),
            ),
          ),
        timezone,
      );
    }).catch(async (error) => {
      const detail = error instanceof Error ? error.message : String(error);
      this.logger.error(`Import job ${job.id} could not be started: ${detail}`);
      // `runClaimed` reports its own body's failures; reaching here means the
      // claim or the status write itself failed, which would otherwise leave the
      // row pending until something reaped it -- and the wizard would poll a row
      // that says `pending` for JOB_STALE_AFTER_MS first. Failing it now turns
      // that wait into an immediate, retryable error.
      await withUserContext(userId, () =>
        this.jobs.fail(job.id, JOB_FAILED_ERROR_KEY, detail, true),
      ).catch(() => undefined);
    });

    return job;
  }

  /**
   * The job body. Parses the staged bytes again rather than trusting a
   * serialized preview, so what is written is provably what the preview showed.
   */
  async runImport(
    userId: string,
    stagedFileId: string,
    options: MnyImportOptions,
    context: JobRunContext,
    source: {
      readonly format: ImportSourceFormat;
      readonly filename: string;
    } = { format: "mny", filename: "" },
  ): Promise<MnyImportResult> {
    await context.reportProgress({
      phase: "preparing",
      processed: 0,
      total: 0,
    });

    // Stage timings and peak RSS, logged once at the end. Task M4.1's numbers
    // can only come from a real 200 MB file, which by definition never enters
    // the repository -- so the run that produces them has to report them itself.
    const startedAt = Date.now();
    let peakRss = process.memoryUsage().rss;
    const sampleRss = (): void => {
      peakRss = Math.max(peakRss, process.memoryUsage().rss);
    };

    // The day the preview showed, not the day this job runs.
    const stagedInfo = await this.staging.findInfo(userId, stagedFileId);
    if (!stagedInfo) {
      // Without the row there is no preview day; dating by today is the defect.
      throw new MnyStagedFileMissingError(stagedFileId);
    }
    // Same zone as the preview: this job runs in the start request's zone.
    const asOf = await this.importAsOf(userId, stagedInfo.createdAt);

    const bytes = await this.staging.loadBytes(userId, stagedFileId);
    if (!bytes) {
      throw new MnyStagedFileMissingError(stagedFileId);
    }
    const sizeBytes = bytes.length;
    const loadedAt = Date.now();
    sampleRss();

    const userDefaultCurrency = await this.defaultCurrency(userId);
    let parsed: MnyParsedFile;
    if (source.format === "kmy") {
      if (!this.kmyParser) {
        throw new Error("No KMyMoney parser is registered");
      }
      parsed = await this.kmyParser.parse({
        userId,
        buffer: bytes,
        filename: source.filename,
        options,
        userDefaultCurrency,
        asOf,
      });
    } else {
      const translate = await this.categoryTextTranslator(userId);
      parsed = await this.parser.parse({
        buffer: bytes,
        options,
        ...(translate ? { translate } : {}),
        // Staged bytes are stored decrypted, so the password is spent on the
        // parse request and never persisted. Decrypting them again would
        // re-encrypt them -- see `openDecryptedMnyFile`.
        alreadyDecrypted: true,
        userDefaultCurrency,
        asOf,
      });
    }
    const parsedAt = Date.now();
    sampleRss();

    // Ensured before the import transaction opens, for this user only: a known
    // ISO code becomes an inactive reference row, any other code is this user's
    // own currency, so an import never offers one to everybody. Securities and
    // exchange rates reference currencies no account need touch, which is why
    // this list is not just the accounts'.
    for (const code of parsed.currencyCodes) {
      await this.currencies.ensureCurrencyForUser(userId, code);
    }

    const written = await this.writeAll(userId, parsed, context);
    const writtenAt = Date.now();
    sampleRss();

    await context.reportProgress({
      phase: "finalizing",
      processed: 0,
      total: 0,
    });
    const postResult = await this.postProcessing.run(
      userId,
      parsed.investments.transactions.length > 0,
      new Set(written.affectedAccountIds),
      written.settledScheduleIds,
      new Set(written.securityIdByHandle.values()),
    );

    await context.reportProgress({
      phase: "verifying",
      processed: 0,
      total: 0,
    });
    const verification = await this.verify(
      userId,
      parsed,
      written.accountIdByKey,
    );
    const holdings = await this.verifyHoldings(
      userId,
      parsed,
      written.accountIdByKey,
      written.securityIdByHandle,
      written.storedSymbols,
    );

    // Delete-on-complete: the bytes have done their job, and they are the
    // largest thing this feature stores.
    await this.staging.removeConsumed(userId, stagedFileId);
    sampleRss();

    this.logTiming({
      format: source.format,
      sizeBytes,
      peakRss,
      load: loadedAt - startedAt,
      parse: parsedAt - loadedAt,
      write: writtenAt - parsedAt,
      finalize: Date.now() - writtenAt,
      total: Date.now() - startedAt,
      transactions: written.transactionsCreated,
      investments: written.investmentTransactionsCreated,
      prices: written.pricesImported,
    });

    const warnings: MnyWarning[] = [
      // Two of the parse's checks are for the preview only. `mappedBalanceDiffers`
      // says not to import, which is now done, and a balance that did end up
      // different is the `balanceMismatch` below. `holdingsMismatch` is about its
      // replay: `holdings` below covers the same positions, and one wrong holding
      // is one warning.
      ...parsed.warnings.filter(({ code }) => !PREVIEW_ONLY_WARNINGS.has(code)),
      ...(postResult?.listingMismatches ?? []).map((symbol) => ({
        code: "securityListingMismatch" as const,
        subject: symbol,
      })),
      ...verification
        .filter((account) => !account.matches)
        .map((account) => ({
          code: "balanceMismatch" as const,
          subject: account.accountName,
          detail: `delta ${account.delta}`,
        })),
      // Compared against what Monize actually ended up holding, which is the
      // number the user sees in their portfolio.
      ...holdings
        .filter((holding) => !holding.matches)
        .map((holding) => ({
          code: "holdingsMismatch" as const,
          subject: `${holding.accountName}: ${holding.symbol}`,
          detail:
            holding.lotQuantity === null
              ? `imported ${holding.importedQuantity}, ${holding.unreadRows} rows not read`
              : `imported ${holding.importedQuantity} vs file ${holding.lotQuantity}`,
        })),
      // Commit-time payee refusals the preview could not see.
      ...written.payeeExtras.warnings,
      // Securities kept apart from the user's own in another currency, and
      // investment categories of a type their row cannot hold: only the merge
      // into existing data shows either.
      ...written.investmentWarnings,
      // Abbreviations and marks an existing category refused.
      ...(written.categoryAttributes?.warnings ?? []),
    ];

    return {
      accountsCreated: written.accountsCreated,
      payeesCreated: written.payeesCreated,
      categoriesCreated: written.categoriesCreated,
      tagsCreated: written.tagsCreated,
      tagLinksApplied: written.tagLinksApplied,
      transactionsCreated: written.transactionsCreated,
      splitsCreated: written.splitsCreated,
      transfersLinked: parsed.transactions.transfersLinked,
      securitiesCreated: written.securitiesCreated,
      investmentTransactionsCreated: written.investmentTransactionsCreated,
      ...(written.bondRowsWithoutSeries > 0
        ? { bondRowsWithoutSeries: written.bondRowsWithoutSeries }
        : {}),
      ...(written.categoriesNotFitting > 0
        ? { categoriesNotFitting: written.categoriesNotFitting }
        : {}),
      ...(written.categoryAttributes
        ? {
            categoryAttributes: {
              groupsCreated: written.categoryAttributes.groupsCreated,
              groupsReused: written.categoryAttributes.groupsReused,
              taxFormsCreated: written.categoryAttributes.taxFormsCreated,
              taxFormsReused: written.categoryAttributes.taxFormsReused,
              taxFormLinesCreated:
                written.categoryAttributes.taxFormLinesCreated,
              taxFormLinesReused: written.categoryAttributes.taxFormLinesReused,
              categoriesUpdated: written.categoryAttributes.categoriesUpdated,
              taxCategoriesSet: written.categoryAttributes.taxCategoriesSet,
              taxCategoriesKept: written.categoryAttributes.taxCategoriesKept,
            },
          }
        : {}),
      ...(parsed.sourceFormat === "kmy"
        ? {
            ...(parsed.kmyFile ? { fileAsOf: parsed.kmyFile.asOf } : {}),
            payeeAliasesCreated: written.payeeExtras.aliasesCreated,
            ...(written.kmySync ? { kmySync: written.kmySync } : {}),
            payeeDefaultCategoriesSet: written.payeeExtras.defaultCategoriesSet,
            payeeContactDetailsSet: written.payeeExtras.contactDetailsSet,
          }
        : {}),
      pricesImported: written.pricesImported,
      exchangeRatesImported: written.exchangeRatesImported,
      billsCreated: written.billsCreated,
      skipped: {
        accounts: parsed.accounts.skipped,
        payees: parsed.payees.skipped,
        categories: parsed.categories.skipped,
        tags: parsed.tags.skipped,
        transactions: parsed.transactions.skipped + parsed.investments.skipped,
        bills: parsed.bills.skipped,
      },
      existingDataRemoved: options.wipeExistingData,
      verification,
      holdings,
      warnings: summarizeWarnings(
        warnings,
        warningLookup({
          accounts: parsed.accounts.accounts,
          payeeNameByHandle: parsed.payees.nameByHandle,
        }),
      ),
    };
  }

  /**
   * One line per import with where the time and the memory went.
   *
   * The acceptance numbers task M4.1 asks for -- 37,000 transactions and 68,000
   * prices inside three minutes, peak RSS under three times the file size --
   * can only be measured on a real Money Plus file, and such a file cannot be
   * committed. So the import reports its own: run one, read the log, record the
   * numbers. It is also the first thing to look at when a real import is slow,
   * because it says which phase to blame.
   */
  private logTiming(timing: {
    format: ImportSourceFormat;
    sizeBytes: number;
    peakRss: number;
    load: number;
    parse: number;
    write: number;
    finalize: number;
    total: number;
    transactions: number;
    investments: number;
    prices: number;
  }): void {
    const mib = (bytes: number): string => (bytes / (1024 * 1024)).toFixed(1);
    const ratio = (timing.peakRss / Math.max(timing.sizeBytes, 1)).toFixed(1);

    this.logger.log(
      `.${timing.format} import timing: ${mib(timing.sizeBytes)} MiB file, ` +
        `${timing.transactions} transactions, ${timing.investments} investment rows, ` +
        `${timing.prices} prices -- ` +
        `load ${timing.load} ms, parse ${timing.parse} ms, write ${timing.write} ms, ` +
        `finalize ${timing.finalize} ms, total ${timing.total} ms; ` +
        `peak rss ${mib(timing.peakRss)} MiB (${ratio}x file size)`,
    );
  }

  /** Everything that has to be atomic, in one transaction. */
  private async writeAll(
    userId: string,
    parsed: MnyParsedFile,
    context: JobRunContext,
  ): Promise<{
    accountIdByKey: ReadonlyMap<string, string>;
    securityIdByHandle: ReadonlyMap<number, string>;
    storedSymbols: ReadonlyMap<number, string>;
    accountsCreated: number;
    categoriesCreated: number;
    payeesCreated: number;
    tagsCreated: number;
    tagLinksApplied: number;
    transactionsCreated: number;
    splitsCreated: number;
    securitiesCreated: number;
    investmentTransactionsCreated: number;
    bondRowsWithoutSeries: number;
    /** Commit-time categories an investment row could not hold (spec 7.4). */
    investmentWarnings: readonly MnyWarning[];
    categoriesNotFitting: number;
    billsCreated: number;
    pricesImported: number;
    exchangeRatesImported: number;
    affectedAccountIds: ReadonlySet<string>;
    /** Schedules a settlement rule claimed on, repriced after the commit. */
    settledScheduleIds: ReadonlySet<string>;
    payeeExtras: WrittenPayeeExtras;
    /** Money only: groups, marks and tax settings (category-tax-groups plan 10.2). */
    categoryAttributes?: WrittenCategoryAttributes;
    /** KMyMoney only: what the sync did (docs/specs/kmymoney-sync.md 7). */
    kmySync?: KmySyncResult;
  }> {
    return withScopedDb(this.dataSource, async (manager) => {
      // A file that writes payee or category abbreviations meets the namespace
      // trigger after locking rows of its own, so its lock comes first, before
      // any row lock this long transaction takes (PAYEE-ABBR-1).
      if (writesAbbreviations(parsed)) {
        await lockAbbreviationNamespace(manager, userId);
      }
      await context.reportProgress({
        phase: "reference",
        processed: 0,
        total: parsed.accounts.accounts.length,
      });

      // KMyMoney: the mode, the gate, the entity maps, the locks and the
      // classification, before the first write (docs/specs/kmymoney-sync.md
      // 6). `file` is what the writers write: the mapped entities and the
      // groups already in Monize taken out. A Money file is written whole.
      const kmy: KmySyncSession | null =
        parsed.sourceFormat === "kmy"
          ? await prepareKmySync(manager, userId, parsed)
          : null;
      const file = kmy?.view ?? parsed;
      const payeeNameByHandle =
        kmy?.payeeNameByHandle ?? parsed.payees.nameByHandle;

      const accounts = mergeKmyAccounts(
        kmy,
        await writeAccounts(
          manager,
          userId,
          file.accounts.accounts,
          parsed.sourceFormat ?? "mny",
        ),
      );
      const categories = mergeKmyCategories(
        kmy,
        await writeCategories(
          manager,
          userId,
          file.categories.categories,
          kmy?.mapped.categoryIdByFullName,
        ),
      );
      // The category dialog's other settings, onto the categories just
      // written or matched: groups, then forms, then lines, then the
      // categories, filling only what each row leaves blank. A KMyMoney file
      // has none.
      const categoryAttributes = parsed.categoryAttributes
        ? await writeCategoryAttributes(
            manager,
            userId,
            parsed.categoryAttributes,
            categories.idByFullName,
          )
        : undefined;
      const payees = mergeKmyPayees(
        kmy,
        await writePayees(manager, userId, file.payees.payees),
      );
      // Money's classifications, as tags: find-or-create by name like the
      // payees, so a second import merges rather than duplicates.
      const tags = mergeKmyTags(
        kmy,
        await writeTags(manager, this.tags, userId, file.tags.tags),
      );

      await context.reportProgress({
        phase: "transactions",
        processed: 0,
        total: parsed.transactions.transactions.length,
      });

      const categoryIdByHandle = this.categoryIdsByHandle(
        parsed,
        categories.idByFullName,
      );
      // The file's categories merged into existing ones a person made
      // Transfer categories: no category row is written with one
      // (`fitMnyCategory`, INV-CATEGORY-001).
      const transferCategoryIds = await transferCategoryIdsAmong(
        manager,
        userId,
        categoryIdByHandle,
      );
      const payeeIdByHandle = this.payeeIdsByHandle(parsed, payees.idByName);

      // Throttled, not per chunk: a chunk report is a whole extra transaction on
      // a second pool connection, and the wizard only polls every 1500 ms.
      const reportTransactions = throttleProgress(context.reportProgress);
      const transactions = await writeTransactions(manager, userId, {
        transactions: file.transactions.transactions,
        accountIdByKey: accounts.idByKey,
        categoryIdByHandle,
        transferCategoryIds,
        payeeIdByHandle,
        payeeNameByHandle,
        tagIdByHandle: tags.idByHandle,
        onProgress: (processed, total) =>
          reportTransactions({ phase: "transactions", processed, total }),
        ...(parsed.moneyPlaces ? { moneyPlaces: parsed.moneyPlaces } : {}),
      });

      // KMyMoney sync: the groups KMyMoney changed and Monize did not, in
      // place, under the locks `prepareKmySync` took (spec 6.2).
      const updated = kmy
        ? await applyKmySyncUpdates(manager, kmy.plans, {
            categoryIdByHandle,
            transferCategoryIds,
            payeeIdByHandle,
            payeeNameByHandle,
            tagIdByHandle: tags.idByHandle,
            ...(parsed.moneyPlaces ? { moneyPlaces: parsed.moneyPlaces } : {}),
          })
        : { rows: [], affectedAccountIds: new Set<string>() };

      // Transaction rules (design 6.3): one bulk pass over the regular rows just
      // inserted, in this transaction. Transfers and the cash rows a trade
      // adopts are not evaluated. A row a sync updated is an imported row
      // again, so it joins the pass (spec 6.2).
      const ruleResult = await applyImportRules(
        manager,
        this.rulesApplier,
        userId,
        {
          transactions: [...file.transactions.transactions, ...updated.rows],
          writtenTransactionIds: new Set([
            ...transactions.writtenTransactionIds,
            ...updated.rows.map((row) => row.id),
          ]),
          payeeNameByHandle,
          investmentCashTransactionIds: new Set(
            [...parsed.transactions.investmentCashSources.values()]
              .map((source) => source.transactionId)
              .filter((id): id is string => id !== null),
          ),
        },
      );

      // KMyMoney payee aliases, default categories and contact details, and
      // Money payee abbreviations: after the rule pass, so this import's own
      // rows keep the payee KMyMoney assigned (the pass resolves names through
      // aliases). A no-op, without a query, for a payee list that carries
      // none of them.
      const payeeExtras = await writePayeeExtras(manager, userId, {
        // KMyMoney sync: only the payees it did not already map (spec 6.4).
        payees: file.payees.payees,
        payeeIdByName: payees.idByName,
        categoryIdByHandle,
      });

      await context.reportProgress({
        phase: "investments",
        processed: 0,
        total: parsed.investments.transactions.length,
      });

      const reportInvestments = throttleProgress(context.reportProgress);
      const securities = mergeKmySecurities(
        kmy,
        await writeSecurities(
          manager,
          userId,
          file.securities.securities,
          kmy?.mapped.securityIdByHandle.values(),
        ),
      );
      await writeSecuritySplits(
        manager,
        userId,
        file.investments.securitySplits ?? [],
        securities.idByHandle,
      );
      const investments = await writeInvestments(manager, userId, {
        transactions: file.investments.transactions,
        accountIdByKey: accounts.idByKey,
        securityIdByHandle: securities.idByHandle,
        // An option matched to a security of the user's whose type cannot
        // take its rows: the rows are skipped and named.
        optionRowsRefused: securities.optionRowsRefused,
        categoryIdByHandle,
        transferCategoryIds,
        // An investment row's income category and a line's category take one
        // exact type each (INV-CHARGE-004), read after the merge above.
        categoryTypeById: await categoryTypesAmong(
          manager,
          userId,
          categoryIdByHandle,
        ),
        payeeIdByHandle,
        payeeNameByHandle,
        symbolByHandle: new Map(
          parsed.securities.securities.map((security) => [
            security.handle,
            securities.storedSymbols?.get(security.handle) ?? security.symbol,
          ]),
        ),
        // A trade whose cash a banking row already records links to that row,
        // or to the split leg it is embedded in. Both are foreign keys, so the
        // writer is told which ids actually landed.
        writtenTransactionIds: transactions.writtenTransactionIds,
        writtenSplitIds: transactions.writtenSplitIds,
        tagIdByHandle: tags.idByHandle,
        onProgress: (processed, total) =>
          reportInvestments({ phase: "investments", processed, total }),
        ...(parsed.moneyPlaces ? { moneyPlaces: parsed.moneyPlaces } : {}),
      });

      // Holdings come only from the canonical rebuild, never from an importer's
      // private fold -- that second opinion is what left PR #192 with negative
      // positions. It runs on this transaction's own manager, so the rebuild
      // commits or rolls back with the rest of the import.
      const brokerageIds = [...investments.brokerageAccountIds];
      if (brokerageIds.length > 0) {
        await this.holdings.rebuildAccountsFromTransactions(
          userId,
          brokerageIds,
          manager,
        );
      }

      // Only the wizard's selection is written: an unchecked bill must be
      // absent from the database, never created inactive.
      const billsToWrite = selectedBills(file.bills, parsed.options.bills);
      await context.reportProgress({
        phase: "bills",
        processed: 0,
        total: billsToWrite.length,
      });
      // Loan terms come from the payments and bills that just landed, so this
      // runs after both. Nothing it writes is required for the import to be
      // correct -- it configures the loan schedule and rate detection.
      const bills = await writeBills(manager, userId, {
        bills: billsToWrite,
        accountIdByKey: accounts.idByKey,
        payeeIdByHandle,
        payeeNameByHandle,
        categoryIdByHandle,
        transferCategoryIds,
        securityIdByHandle: securities.idByHandle,
        linkedKeyByKey: new Map(
          parsed.accounts.accounts
            .filter((account) => account.linkedKey !== null)
            .map((account) => [account.key, account.linkedKey as string]),
        ),
        tagIdByHandle: tags.idByHandle,
        ...(parsed.moneyPlaces ? { moneyPlaces: parsed.moneyPlaces } : {}),
      });

      await context.reportProgress({
        phase: "prices",
        processed: 0,
        total: parsed.options.importPrices
          ? parsed.fileCounts.securityPrices
          : 0,
      });

      // The biggest phase in a real file -- 68,000 rows in the maintainer's --
      // and so the one where an unthrottled report per chunk costs the most.
      const priceSource =
        parsed.sourceFormat === "kmy" ? KMY_PRICE_SOURCE : MNY_PRICE_SOURCE;
      const reportPrices = throttleProgress(context.reportProgress);
      const pricesImported = parsed.options.importPrices
        ? await writeSecurityPrices(
            manager,
            parsed.rawPrices,
            securities.idByHandle,
            (processed, total) =>
              reportPrices({ phase: "prices", processed, total }),
            priceSource,
            // A sync keeps a close already stored for a date (spec 6.5).
            kmy?.resolution.mode === "sync",
          )
        : 0;
      const exchangeRatesImported = parsed.options.importExchangeRates
        ? await writeExchangeRates(
            manager,
            parsed.rawExchangeRates,
            parsed.currencyByHandle,
            priceSource,
          )
        : 0;

      await writeLoans(manager, userId, {
        loans: file.loans.loans,
        accountIdByKey: accounts.idByKey,
        categoryIdByHandle,
      });

      // One balance write from the file-computed totals; post-processing then
      // recomputes the same numbers from the rows as a cross-check. A reused
      // account is skipped: it holds rows the file knows nothing about, so its
      // balance is the ledger's, recomputed after the commit.
      await writeAccountBalances(
        manager,
        new Map(
          [...parsed.expectedBalances]
            .map(([key, balance]): [string | undefined, number] => [
              accounts.idByKey.get(key),
              balance,
            ])
            .filter(
              (entry): entry is [string, number] =>
                entry[0] !== undefined && !accounts.reusedIds.has(entry[0]),
            ),
        ),
        ...(parsed.balancePrecision
          ? [
              new Map(
                [...parsed.balancePrecision]
                  .map(([key, rule]): [string | undefined, number] => [
                    accounts.idByKey.get(key),
                    rule.places,
                  ])
                  .filter(
                    (entry): entry is [string, number] =>
                      entry[0] !== undefined,
                  ),
              ),
            ]
          : []),
      );

      // Last, because a closed account rejects balance updates.
      await applyDeferredClosures(
        manager,
        userId,
        file.accounts.accounts,
        accounts.idByKey,
      );

      // KMyMoney: record the mappings and keys, refresh and acknowledge, after
      // every write and the rules pass (spec 4.5, 5.4, 6.1).
      const synced = kmy
        ? await finishKmySync(manager, userId, kmy, {
            accountIdByKey: accounts.idByKey,
            categoryIdByFullName: categories.idByFullName,
            payeeIdByName: payees.idByName,
            tagIdByHandle: tags.idByHandle,
            securityIdByHandle: securities.idByHandle,
            billIdByHandle: bills.idByHandle,
            writtenTransactionIds: transactions.writtenTransactionIds,
          })
        : null;
      const kmySync =
        kmy && synced
          ? await summarizeKmySync(manager, userId, parsed, kmy)
          : undefined;

      const result = {
        accountIdByKey: accounts.idByKey,
        securityIdByHandle: securities.idByHandle,
        storedSymbols: securities.storedSymbols ?? new Map(),
        accountsCreated: accounts.created,
        categoriesCreated: categories.created,
        payeesCreated: payees.created,
        tagsCreated: tags.created,
        tagLinksApplied:
          transactions.tagLinksApplied + investments.tagLinksApplied,
        transactionsCreated: transactions.transactionsCreated,
        splitsCreated: transactions.splitsCreated,
        securitiesCreated: securities.created,
        investmentTransactionsCreated:
          investments.investmentTransactionsCreated,
        bondRowsWithoutSeries: investments.bondRowsWithoutSeries,
        investmentWarnings: [
          ...(securities.warnings ?? []),
          ...investments.warnings,
          ...(kmy?.warnings ?? []),
        ],
        categoriesNotFitting: transactions.categoriesNotFitting,
        billsCreated: bills.created,
        pricesImported,
        exchangeRatesImported,
        affectedAccountIds: new Set([
          ...accounts.reusedIds,
          ...transactions.affectedAccountIds,
          ...investments.affectedAccountIds,
          // Accounts a structural rule action credited: recomputed and
          // refreshed with the rest after the commit.
          ...ruleResult.affectedAccountIds,
          // Accounts a sync updated or added rows to in place (spec 6.2).
          ...updated.affectedAccountIds,
          ...(synced?.affectedAccountIds ?? []),
        ]),
        settledScheduleIds: ruleResult.settledScheduleIds,
        payeeExtras,
        ...(categoryAttributes ? { categoryAttributes } : {}),
        ...(kmySync ? { kmySync } : {}),
      };

      // Last statement before commit, and both halves of the fence in one
      // statement: it refuses unless this job is still `running` under *this*
      // attempt's token -- retired by the one-active-job migration on a database
      // that raced before the index existed, or reaped as stale, or handed to
      // another worker -- and otherwise records that these rows are real.
      //
      // Its refusal throws, which rolls every row above back. Checking anywhere
      // else, including in `complete()`, happens after these rows are already
      // committed, which is how a reaped worker could still double a user's
      // financial history. And because the checkpoint commits with the rows it
      // describes, a rollback leaves it false: past this point a stalled job
      // must not be offered Retry, because the ledger already holds this file.
      //
      // A KMyMoney sync records no content hash (spec 6.6): decided here, in
      // the same transaction as the mode.
      await this.jobs.markDataCommitted(
        manager,
        context.jobId,
        context.attemptToken,
        kmy?.resolution.mode !== "sync",
      );

      return result;
    });
  }

  /** Money `hcat` -> Monize category id, through the mapper's full names. */
  private categoryIdsByHandle(
    parsed: MnyParsedFile,
    idByFullName: ReadonlyMap<string, string>,
  ): Map<number, string> {
    return new Map(
      [...parsed.categories.byHandle]
        .map(([handle, category]): [number, string | undefined] => [
          handle,
          idByFullName.get(category.fullName),
        ])
        .filter((entry): entry is [number, string] => entry[1] !== undefined),
    );
  }

  /** Money `hpay` -> Monize payee id, through the mapper's names. */
  private payeeIdsByHandle(
    parsed: MnyParsedFile,
    idByName: ReadonlyMap<string, string>,
  ): Map<number, string> {
    return new Map(
      [...parsed.payees.nameByHandle]
        .map(([handle, name]): [number, string | undefined] => [
          handle,
          idByName.get(name),
        ])
        .filter((entry): entry is [number, string] => entry[1] !== undefined),
    );
  }

  /**
   * Compares the balance each account ended up with against the file's own
   * (`fileBalances`), which no mapped row contributes to. This is the trust-builder both PR #192 testers asked
   * for: 56 accounts is too many to reconcile by hand.
   */
  private async verify(
    userId: string,
    parsed: MnyParsedFile,
    accountIdByKey: ReadonlyMap<string, string>,
  ): Promise<MnyAccountVerification[]> {
    const ids = [...accountIdByKey.values()];
    if (ids.length === 0) {
      return [];
    }

    const rows = await withScopedDb(this.dataSource, (manager) =>
      manager.getRepository(Account).find({
        where: ids.map((id) => ({ id, userId })),
        select: ["id", "currentBalance"],
      }),
    );
    const balanceById = new Map(
      rows.map((row) => [row.id, Number(row.currentBalance)]),
    );

    return parsed.accounts.accounts.map((account) => {
      const accountId = accountIdByKey.get(account.key) ?? null;
      const expectedBalance =
        (parsed.fileBalances ?? parsed.expectedBalances).get(account.key) ?? 0;
      const importedBalance =
        accountId === null ? 0 : (balanceById.get(accountId) ?? 0);
      // KMyMoney: at the account's own places, within the exact allowance
      // per-row rounding explains (a coin keeps eight). Money: four places,
      // within half a cent.
      const precision = parsed.balancePrecision?.get(account.key);
      const delta =
        precision === undefined
          ? roundMoney(importedBalance - expectedBalance)
          : roundToDecimals(
              importedBalance - expectedBalance,
              precision.places,
            );

      return {
        accountName: account.name,
        accountType: account.accountType,
        accountId,
        expectedBalance,
        ...(parsed.fileBalances === undefined
          ? {}
          : {
              mappedBalance: parsed.expectedBalances.get(account.key) ?? 0,
              mappedDiffers: mappedBalanceDiffers(
                (parsed.expectedBalances.get(account.key) ?? 0) -
                  expectedBalance,
                precision?.places,
              ),
              currencyCode: account.currencyCode,
            }),
        importedBalance,
        delta,
        transactionCount: parsed.transactionCounts.get(account.key) ?? 0,
        matches:
          precision === undefined
            ? balanceMatches(delta)
            : Math.abs(delta) <=
              roundToDecimals(precision.tolerance, precision.places),
      };
    });
  }

  /**
   * Compares what Monize now holds against Money's open tax lots.
   *
   * The mapper already cross-checked its own replay against the lots; this is
   * the reading that matters to the user, because it is what their portfolio
   * page will show, so it alone raises the result's warning. Each line carries
   * `replayQuantity` beside `importedQuantity` to point at the layer that caused
   * a disagreement: replay-versus-lots is a mapping problem,
   * imported-versus-replay is a write or holdings-fold problem.
   */
  private async verifyHoldings(
    userId: string,
    parsed: MnyParsedFile,
    accountIdByKey: ReadonlyMap<string, string>,
    securityIdByHandle: ReadonlyMap<number, string>,
    storedSymbols: ReadonlyMap<number, string>,
  ): Promise<MnyHoldingVerification[]> {
    if (parsed.holdingChecks.length === 0) {
      return [];
    }

    const accountIds = [...accountIdByKey.values()];
    const rows = await withScopedDb(this.dataSource, (manager) =>
      manager.getRepository(Holding).find({
        where: { accountId: In(accountIds) },
        select: ["accountId", "securityId", "quantity"],
      }),
    );
    const quantityByKey = new Map(
      rows.map((row) => [
        `${row.accountId}|${row.securityId}`,
        Number(row.quantity),
      ]),
    );
    const nameByKey = new Map(
      parsed.accounts.accounts.map((account) => [account.key, account.name]),
    );

    return parsed.holdingChecks.map((check) => {
      const accountId = accountIdByKey.get(check.accountKey);
      const securityId = securityIdByHandle.get(check.securityHandle);
      const importedQuantity =
        accountId === undefined || securityId === undefined
          ? 0
          : (quantityByKey.get(`${accountId}|${securityId}`) ?? 0);
      const delta =
        check.lotQuantity === null
          ? null
          : roundToDecimals(
              importedQuantity - check.lotQuantity,
              HOLDING_DECIMALS,
            );

      return {
        accountName: nameByKey.get(check.accountKey) ?? check.accountKey,
        symbol: storedSymbols.get(check.securityHandle) ?? check.symbol,
        lotQuantity: check.lotQuantity,
        replayQuantity: check.replayQuantity,
        importedQuantity: roundToDecimals(importedQuantity, HOLDING_DECIMALS),
        delta,
        matches: delta !== null && quantityMatches(delta),
        ...(check.unreadRows === undefined
          ? {}
          : { unreadRows: check.unreadRows }),
      };
    });
  }

  /** The user's preferred currency, used only when the file names none. */
  private async defaultCurrency(userId: string): Promise<string> {
    const preference = await withScopedDb(this.dataSource, (manager) =>
      manager.getRepository(UserPreference).findOne({ where: { userId } }),
    );
    return preferredCurrency(preference);
  }
}

/** At the account's own places (KMyMoney), or beyond half a cent (Money). */
function mappedBalanceDiffers(
  difference: number,
  places: number | undefined,
): boolean {
  return places === undefined
    ? !balanceMatches(roundMoney(difference))
    : roundToDecimals(difference, places) !== 0;
}

/** Whether the file sets any payee or category abbreviation. */
export function writesAbbreviations(parsed: MnyParsedFile): boolean {
  if (parsed.payees.payees.some((p) => (p.abbreviations?.length ?? 0) > 0)) {
    return true;
  }
  for (const attributes of parsed.categoryAttributes?.byHandle.values() ?? []) {
    if (attributes.abbreviation !== null) return true;
  }
  return false;
}
