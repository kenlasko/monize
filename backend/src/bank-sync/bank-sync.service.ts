import {
  SimplefinProvider,
  type StoredReadUse,
} from "./providers/simplefin/simplefin.provider";
import { bankReadFor, unreadWindow } from "./bank-sync-window";
import type { BankRead, DateWindow } from "./bank-sync-window";
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { DataSource, EntityManager, In } from "typeorm";
import {
  Account,
  AccountSubType,
  AccountType,
} from "../accounts/entities/account.entity";
import { todayYMD } from "../common/date-utils";
import { returnedRows } from "../common/db/query-result";
import { withScopedDb } from "../common/db/scoped-db";
import {
  JobClaimService,
  JobClaimType,
} from "../common/jobs/job-claim.service";
import { roundMoney } from "../common/round.util";
import { isCalendarDate } from "../common/validators/is-calendar-date.validator";
import { tr } from "../i18n/translate";
import { repriceSettledLoanTemplates } from "../loan-installments/reprice-template";
import { NetWorthService } from "../net-worth/net-worth.service";
import { RateHistoryCatchUpService } from "../currencies/rate-history-catch-up.service";
import {
  BANK_SYNC_MONEY_DECIMALS,
  SYNC_LEASE_TTL_MS,
} from "./bank-sync.constants";
import type { BankSyncConnectionStatus } from "./bank-sync.constants";
import { BankSyncCredentialsService } from "./bank-sync-credentials.service";
import {
  BankSyncAlreadyRunningException,
  describeFailureForClient,
  describeSyncFailure,
  needsPreviewFailure,
  storedFailureMessage,
  toBankSyncException,
} from "./bank-sync-errors";
import { readLinkDefaults } from "./bank-sync-cutoff";
import { BankSyncPreviewService } from "./bank-sync-preview.service";
import { resolveConnectionProfile } from "./bank-sync-profiles";
import {
  assertDisjointSelection,
  type BankSyncSelection,
} from "./bank-sync-selection";
import {
  bankAccountNeedsPreview,
  bankAccountRowsToReview,
  toBankSyncAccountView,
} from "./bank-sync-views";
import {
  canShowFromStore,
  lacksNewerRow,
  withRowsBeforeDownload,
} from "./bank-sync-stored-review";
import {
  clearWaitingRows,
  loadReviewRows,
  storePreviewedRows,
  unrecordedRowsThrough,
  type PreviewedRow,
  type ReviewRow,
} from "./bank-sync-waiting-rows";
import {
  BankSyncPlanChangedException,
  BankSyncSelectionRefusedException,
  BankSyncWriterService,
} from "./bank-sync-writer.service";
import type { NormalizedBankBalance } from "./bank-sync-writer.service";
import type {
  BankSyncAccountView,
  BankSyncConnectionSyncEntry,
  BankSyncLinkDefaultsView,
  BankSyncPreviewDownload,
  BankSyncPreviewView,
  BankSyncRemovedExceptionsView,
  BankSyncResult,
} from "./bank-sync.types";
import { explainBankImport } from "./bank-transaction-planner";
import type { ExplainedBankImport } from "./bank-transaction-planner";
import type { LinkBankSyncAccountDto } from "./dto/link-bank-sync-account.dto";
import { BankSyncAccount } from "./entities/bank-sync-account.entity";
import { BankSyncConnection } from "./entities/bank-sync-connection.entity";
import type {
  BankBalance,
  BankSyncCredentials,
  PsuContext,
} from "./providers/bank-sync-provider.interface";
import { isBankSyncProviderError } from "./providers/bank-sync-provider.errors";
import { BankSyncProviderRegistry } from "./providers/bank-sync-provider.registry";

/** A signed decimal as a bank reports a balance. */
const BALANCE_AMOUNT_PATTERN = /^-?\d{1,16}(\.\d{1,8})?$/;

/**
 * The window one sync asks the bank for (spec section 7): from the cut-off, or
 * from a week before the last success when that is later, to today. A cut-off in
 * the future is clamped to today, so the request is never inverted and every row
 * it returns is counted as before the cut-off rather than imported.
 */
export { syncWindow } from "./bank-sync-window";

/**
 * A balance from the provider as the value that will be stored, or null when it
 * cannot be trusted: an amount that is not a decimal, or a currency that is not
 * three letters, is "not reported", never a zero.
 */
export function normalizeBankBalance(
  balance: BankBalance | null,
): NormalizedBankBalance | null {
  if (balance === null) return null;
  const amountText = balance.amount.trim();
  const currencyCode = balance.currencyCode.trim().toUpperCase();
  if (
    !BALANCE_AMOUNT_PATTERN.test(amountText) ||
    !/^[A-Z]{3}$/.test(currencyCode)
  ) {
    return null;
  }
  const referenceDate = balance.referenceDate?.trim();
  return {
    amount: roundMoney(Number(amountText), BANK_SYNC_MONEY_DECIMALS),
    ...(balance.reportedAt !== undefined
      ? { reportedAt: balance.reportedAt }
      : {}),
    currencyCode,
    referenceDate: isCalendarDate(referenceDate) ? referenceDate : null,
  };
}

function isUniqueViolation(error: unknown): boolean {
  const candidate = error as
    { code?: unknown; driverError?: { code?: unknown } } | null | undefined;
  return (candidate?.driverError?.code ?? candidate?.code) === "23505";
}

/** A linked bank account a sync of several goes through. */
interface LinkedAccount {
  id: string;
  needsPreview: boolean;
}

function linkedAccountsOf(rows: readonly BankSyncAccount[]): LinkedAccount[] {
  return rows
    .filter((row) => row.accountId !== null)
    .map((row) => ({ id: row.id, needsPreview: bankAccountNeedsPreview(row) }));
}

/** Everything step 1 of a sync reads (spec section 7). */
interface SyncContext {
  link: BankSyncAccount;
  connection: BankSyncConnection;
  account: Account;
  usable: "ok" | "inactive" | "expired";
  /** The rows waiting for a decision, oldest first. */
  reviewRows: ReviewRow[];
}

/**
 * What a read is for. `sync` decides nothing and always downloads. `preview` and
 * `confirmation` read back to the rows that wait and may use a stored download,
 * the confirmation the one its preview showed (`downloadedAt`); `refresh` is a
 * preview the person asked to download again, and `decision` a selection sent
 * without a preview's fingerprint.
 */
type ReadPurpose =
  | { kind: "sync" | "decision" | "refresh" | "preview" }
  | { kind: "confirmation"; downloadedAt?: string };

/** A provider read, planned (steps 3 and 4 of a sync). */
interface PlannedRead {
  explained: ExplainedBankImport;
  balance: NormalizedBankBalance | null;
  download: BankSyncPreviewDownload | null;
  /** The dates the plan answers for: what was asked of the bank. */
  window: DateWindow;
  /** The dates a review would ask for if rows with these booking dates waited. */
  windowFor: (waitingDates: readonly string[]) => DateWindow;
  historyBatch: boolean;
}

/**
 * Linking a bank account to a Monize account, and syncing one or every linked
 * account of a connection (docs/specs/bank-sync.md sections 7 and 9).
 *
 * **Every refusal precedes the write it would have contradicted.** Linking
 * locks the bank-account row and checks ownership, closure, brokerage,
 * currency and "already linked" inside the transaction that writes the link.
 * A sync reads the connection, the account and the credentials, takes the
 * lease, and only then talks to the bank; the write transaction
 * (`BankSyncWriterService`) re-checks the link under its lock.
 *
 * **The bank is read outside every transaction.** A slow bank holds no
 * connection and no lock; what makes a race correct is the ledger's unique key,
 * and the lease only saves the provider's quota.
 *
 * **A failure is recorded on the bank account**, in its own transaction, and
 * the caller still gets the mapped HTTP error. A provider that says the consent
 * is gone marks the connection `expired`.
 */
@Injectable()
export class BankSyncService {
  private readonly logger = new Logger(BankSyncService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly credentials: BankSyncCredentialsService,
    private readonly registry: BankSyncProviderRegistry,
    private readonly writer: BankSyncWriterService,
    private readonly previewer: BankSyncPreviewService,
    private readonly jobClaims: JobClaimService,
    private readonly netWorth: NetWorthService,
    private readonly rateHistoryCatchUp: RateHistoryCatchUpService,
    @Optional() private readonly simplefin?: SimplefinProvider,
  ) {}

  /**
   * Let `run`'s SimpleFIN reads be answered from a stored download (issues #3134
   * and #3491): only a preview and the confirmation of its plan. A manual sync
   * and the daily sync always download.
   */
  private withStoredReads<T>(
    use: StoredReadUse,
    run: () => Promise<T>,
  ): Promise<T> {
    return this.simplefin ? this.simplefin.withStoredReads(run, use) : run();
  }

  /** Operation-scoped sharing of one read across the accounts a sync reads. */
  withReadContext<T>(
    userId: string,
    ids: readonly string[],
    run: () => Promise<T>,
  ): Promise<T> {
    return this.simplefin
      ? this.simplefin.withReadContext(userId, ids, run)
      : run();
  }

  /**
   * Map a bank account to a Monize account, or (with `accountId: null`) unmap
   * it. Returns the bank account.
   *
   * The cut-off defaults to the day after the newest transaction in the account
   * (capped at today), or today minus DEFAULT_CUTOFF_LOOKBACK_DAYS for an empty one. Changing the
   * account or the cut-off forgets the last success: the window would otherwise
   * start after the old mapping's last read and skip history the new one is
   * owed. The ledger makes the re-read free. The rows waiting for a decision go
   * with it: the new link's preview asks about every row afresh.
   */
  async linkAccount(
    userId: string,
    bankAccountId: string,
    dto: LinkBankSyncAccountDto,
  ): Promise<BankSyncAccountView> {
    return withScopedDb(this.dataSource, async (m) => {
      const repo = m.getRepository(BankSyncAccount);
      const row = await repo.findOne({
        where: { id: bankAccountId, userId },
        lock: { mode: "pessimistic_write" },
      });
      if (!row) throw this.bankAccountNotFound(bankAccountId);

      if (dto.accountId === null) {
        await clearWaitingRows(m, userId, [row.id]);
        row.waitingRowCount = 0;
        row.accountId = null;
        return toBankSyncAccountView(await repo.save(row));
      }

      const account = await m
        .getRepository(Account)
        .findOne({ where: { id: dto.accountId, userId } });
      if (!account) {
        throw new BadRequestException(
          tr("errors.bankSync.accountNotFound", "That account was not found."),
        );
      }
      if (account.isClosed) {
        throw new BadRequestException(
          tr(
            "errors.bankSync.accountClosed",
            "The linked account is closed. Reopen it or link another account.",
          ),
        );
      }
      if (account.accountSubType === AccountSubType.INVESTMENT_BROKERAGE) {
        throw new BadRequestException(
          tr(
            "errors.bankSync.accountBrokerage",
            "An investment brokerage account cannot receive bank transactions. Link its cash account instead.",
          ),
        );
      }
      if (account.accountType === AccountType.CRYPTO) {
        throw new BadRequestException(
          tr(
            "errors.bankSync.accountCrypto",
            "A cryptocurrency wallet cannot receive bank transactions. Link a bank account instead.",
          ),
        );
      }
      if (
        row.currencyCode !== null &&
        row.currencyCode.toUpperCase() !== account.currencyCode.toUpperCase()
      ) {
        throw new BadRequestException(
          tr(
            "errors.bankSync.accountCurrencyMismatch",
            `The bank account is in ${row.currencyCode} but the account is in ${account.currencyCode}. Link an account in the same currency.`,
            {
              bankCurrency: row.currencyCode,
              accountCurrency: account.currencyCode,
            },
          ),
        );
      }
      const taken: unknown[] = await m.query(
        `SELECT 1 FROM bank_sync_accounts WHERE account_id = $1 AND id <> $2`,
        [account.id, row.id],
      );
      if (taken.length > 0) throw this.alreadyLinked();

      const accountChanged = row.accountId !== account.id;
      const requested = dto.syncFromDate?.trim()
        ? dto.syncFromDate.trim()
        : null;
      const cutoff =
        requested ??
        (accountChanged || row.syncFromDate === null
          ? (await readLinkDefaults(m, userId, account.id)).defaultSyncFromDate
          : row.syncFromDate);

      if (accountChanged || cutoff !== row.syncFromDate) {
        row.lastSuccessAt = null;
        row.backfillThrough = null;
        row.lastSyncedAt = null;
        row.lastSyncStatus = null;
        row.lastSyncError = null;
        row.lastImportedCount = 0;
        row.lastSkippedCount = 0;
        row.lastRefusedCount = 0;
        row.heldDuplicateCount = 0;
        row.waitingRowCount = 0;
        await clearWaitingRows(m, userId, [row.id]);
      }
      row.accountId = account.id;
      row.syncFromDate = cutoff;
      try {
        return toBankSyncAccountView(await repo.save(row));
      } catch (error) {
        // The partial unique index on account_id: a link that raced this one.
        if (isUniqueViolation(error)) throw this.alreadyLinked();
        throw error;
      }
    });
  }

  /**
   * What linking `bankAccountId` to `accountId` would default the cut-off to,
   * and the newest transaction that default follows (spec section 7), through
   * `readLinkDefaults`, the function `linkAccount` itself uses. Read-only; both
   * rows must be the caller's.
   */
  async linkDefaults(
    userId: string,
    bankAccountId: string,
    accountId: string,
  ): Promise<BankSyncLinkDefaultsView> {
    return withScopedDb(this.dataSource, async (m) => {
      const link = await m
        .getRepository(BankSyncAccount)
        .findOne({ where: { id: bankAccountId, userId } });
      if (!link) throw this.bankAccountNotFound(bankAccountId);
      const account = await m
        .getRepository(Account)
        .findOne({ where: { id: accountId, userId } });
      if (!account) {
        throw new BadRequestException(
          tr("errors.bankSync.accountNotFound", "That account was not found."),
        );
      }
      return readLinkDefaults(m, userId, account.id);
    });
  }

  /**
   * Sync one bank account (spec section 7). `psu` is the person at the keyboard
   * for a user-present sync and `null` for the daily one. A provider failure is
   * answered with the HTTP exception it maps to. `planFingerprint` is the one
   * the preview returned: the write then refuses with 409, before it writes
   * anything, when the plan it is about to write no longer matches it.
   * `selection` is what the person chose in the preview (spec section 7b): only
   * those keys are imported or excepted, and a key that is not a new row of the
   * plan is refused with 400. A selection that contradicts itself is refused
   * here, before the bank is read. `downloadedAt` is when the data of that
   * preview was downloaded, which names the stored download to read.
   */
  async syncAccount(
    userId: string,
    bankAccountId: string,
    psu: PsuContext | null,
    planFingerprint?: string,
    selection?: BankSyncSelection,
    downloadedAt?: string,
  ): Promise<BankSyncResult> {
    if (selection !== undefined) assertDisjointSelection(selection);
    try {
      return await this.attemptAccountSync(
        userId,
        bankAccountId,
        psu,
        planFingerprint,
        selection,
        downloadedAt,
      );
    } catch (error) {
      throw toBankSyncException(error);
    }
  }

  /**
   * Sync one bank account and answer as data, the way a sync of a whole
   * connection does: the result, or `{ bankAccountId, error: { code, message } }`
   * for a failure (`describeFailureForClient`; the provider's own error kind is
   * kept as the code, which `syncAccount`'s HTTP mapping loses). Never throws
   * for a sync failure. The failure is recorded on the bank account by the sync
   * itself. The daily sync uses it to tell an ended consent from any other
   * failure; it does not skip a bank account that needs its preview, which is
   * the caller's decision (`bankAccountNeedsPreview`).
   */
  async syncAccountEntry(
    userId: string,
    bankAccountId: string,
    psu: PsuContext | null,
  ): Promise<BankSyncConnectionSyncEntry> {
    try {
      return await this.attemptAccountSync(userId, bankAccountId, psu);
    } catch (error) {
      this.logger.warn(
        `Sync of bank account ${bankAccountId} failed: ${describeSyncFailure(error)}`,
      );
      return { bankAccountId, error: describeFailureForClient(error) };
    }
  }

  /**
   * What a sync of this bank account would do now, and nothing else (spec
   * section 7a): steps 1 to 4 of a sync, then the read-only half of step 5 in
   * `BankSyncPreviewService`. It takes the same lease as a sync, so a preview
   * during a sync is a 409, and it is a user-present read (`psu`). Nothing is
   * imported or changed by it; the possible duplicates it found are kept as
   * waiting rows (docs/specs/bank-sync-assistant-matches.md section 2), and a
   * failure is not recorded on the bank account: a preview that wrote a "last
   * sync failed" would not be one.
   */
  async previewAccount(
    userId: string,
    bankAccountId: string,
    psu: PsuContext | null,
    refresh = false,
  ): Promise<BankSyncPreviewView> {
    try {
      return await this.underLease(
        userId,
        bankAccountId,
        false,
        async ({ ctx, credentials }) => {
          // A preview reuses a stored download unless the person asked to
          // download again. It shows the rows that wait, however old.
          const fetched = await this.fetchAndPlan(ctx, credentials, psu, {
            kind: refresh ? "refresh" : "preview",
          });
          const view = await this.previewer.build({
            userId,
            bankAccountId,
            accountId: ctx.account.id,
            plannedSyncFromDate: ctx.link.syncFromDate,
            plannedCurrencyCode: ctx.account.currencyCode,
            explained: fetched.explained,
            balance: fetched.balance,
            download: fetched.download,
            tagOperationType: ctx.connection.tagOperationType,
            profile: resolveConnectionProfile(ctx.connection),
          });
          await this.keepPreviewedRows(ctx, view, fetched.windowFor);
          return view;
        },
      );
    } catch (error) {
      throw toBankSyncException(error);
    }
  }

  /**
   * Keep what a preview found about rows that wait, and the possible duplicates
   * no sync stores yet, so an assistant can be asked about them without another
   * download. In a transaction of its own, after the preview was built, under the
   * bank account's row lock and only while the link is the one the preview read
   * for. The preview is already the answer, so a failure here is logged and never
   * fails it.
   *
   * Looking must not change what a sync imports, so a row that did not wait yet is
   * stored in two cases only. A blocked account (`bankAccountNeedsPreview`) has no
   * sync to hold its possible duplicates. One that still counts the held rows of an
   * older release (`unrecordedRowsThrough`) gets every row the next write would
   * hold, not only the pairs: storing the pairs alone would end that state, and the
   * rows skipped beside them would be imported.
   */
  private async keepPreviewedRows(
    ctx: SyncContext,
    view: BankSyncPreviewView,
    windowFor: PlannedRead["windowFor"],
  ): Promise<void> {
    const { link, account } = ctx;
    try {
      await withScopedDb(this.dataSource, async (m) => {
        const current = await m.getRepository(BankSyncAccount).findOne({
          where: { id: link.id, userId: link.userId },
          lock: { mode: "pessimistic_write" },
        });
        if (
          current?.accountId !== account.id ||
          current.syncFromDate !== link.syncFromDate
        ) {
          return;
        }
        const through = unrecordedRowsThrough(current);
        const holds = (row: PreviewedRow) =>
          through !== null
            ? row.possibleDuplicate || row.transactionDate <= through
            : row.possibleDuplicate && bankAccountNeedsPreview(current);
        await storePreviewedRows(
          m,
          {
            userId: link.userId,
            bankAccountId: link.id,
            accountId: account.id,
            currencyCode: view.currencyCode,
          },
          view.rows.flatMap((row) =>
            row.externalKey !== null &&
            row.transactionDate !== null &&
            row.amount !== null &&
            (row.outcome === "possible_duplicate" || row.outcome === "new")
              ? [
                  {
                    externalKey: row.externalKey,
                    transactionDate: row.transactionDate,
                    amount: Number(row.amount),
                    payeeText: row.payeeText,
                    description: row.description,
                    referenceNumber: row.referenceNumber,
                    possibleDuplicate: row.outcome === "possible_duplicate",
                  },
                ]
              : [],
          ),
          { holds, windowFor },
        );
      });
    } catch (error) {
      this.logger.warn(
        `Could not store the waiting rows of bank account ${link.id}: ${describeSyncFailure(error)}`,
      );
    }
  }

  /**
   * Take exceptions back (spec section 7b): delete the ledger rows with these
   * keys that are exceptions (`excluded_at` set and no transaction), so the next
   * sync shows those bank transactions as new again. A key that is not an
   * exception, such as an imported transaction's, is never touched, so this
   * cannot re-import anything or forget an import. It runs under the bank
   * account's row lock, the one a sync's write holds, so it waits for a write in
   * flight rather than racing it. Answers how many were removed.
   */
  async removeExceptions(
    userId: string,
    bankAccountId: string,
    keys: readonly string[],
  ): Promise<BankSyncRemovedExceptionsView> {
    return withScopedDb(this.dataSource, async (m) => {
      const link = await m.getRepository(BankSyncAccount).findOne({
        where: { id: bankAccountId, userId },
        lock: { mode: "pessimistic_write" },
      });
      if (!link) throw this.bankAccountNotFound(bankAccountId);
      if (link.accountId === null) {
        throw new ConflictException(
          tr(
            "errors.bankSync.notLinked",
            "This bank account is not linked to an account. Link it first.",
          ),
        );
      }
      const removed = returnedRows<{ id: string }>(
        await m.query(
          `DELETE FROM bank_sync_imported_transactions
            WHERE user_id = $1
              AND account_id = $2
              AND external_key = ANY($3::varchar[])
              AND excluded_at IS NOT NULL
              AND transaction_id IS NULL
        RETURNING id`,
          [userId, link.accountId, [...new Set(keys)]],
        ),
      );
      return { removed: removed.length };
    });
  }

  /**
   * The sync itself. A failure is recorded on the bank account and rethrown
   * as it happened, a provider failure still a `BankSyncProviderError`, so a
   * caller that reports failures as data (`syncConnection`) keeps the provider's
   * error kind and `syncAccount` maps it to HTTP.
   */
  private async attemptAccountSync(
    userId: string,
    bankAccountId: string,
    psu: PsuContext | null,
    expectedFingerprint?: string,
    selection?: BankSyncSelection,
    downloadedAt?: string,
  ): Promise<BankSyncResult> {
    return this.underLease(
      userId,
      bankAccountId,
      true,
      async ({ ctx, credentials }) => {
        const { account, link, connection } = ctx;
        if (
          connection.provider === "simplefin" &&
          bankAccountNeedsPreview(link) &&
          !expectedFingerprint
        )
          throw new BankSyncPlanChangedException(
            tr(
              "errors.bankSync.needsPreview",
              "Open the preview for this bank account and confirm the first import before it is synced automatically.",
            ),
          );
        // The confirmation of a preview's plan reads what the preview read (a
        // stored download, issue #3134), over the same dates; a sync without
        // one downloads. A decision can name a row that waited out the sync's
        // own window.
        const fetched = await this.fetchAndPlan(
          ctx,
          credentials,
          psu,
          expectedFingerprint
            ? { kind: "confirmation", downloadedAt }
            : { kind: selection === undefined ? "sync" : "decision" },
        );
        const { explained, balance } = fetched;
        const { plan } = explained;

        // Step 5: the one write transaction.
        const written = await this.writer.write({
          userId,
          bankAccountId,
          accountId: account.id,
          plannedSyncFromDate: link.syncFromDate,
          plannedCurrencyCode: account.currencyCode,
          plan,
          window: fetched.window,
          historyBatch: fetched.historyBatch,
          fetchedAt: fetched.download?.reused
            ? fetched.download.fetchedAt
            : null,
          balance,
          expectedFingerprint,
          tagOperationType: connection.tagOperationType,
          profile: resolveConnectionProfile(connection),
          selection,
        });

        // Step 6: after the commit, drop what depends on the balance, and
        // reprice the schedules a settlement rule claimed on (INV-CACHE-001).
        // A merge can move a row's date, and a replace deleted one.
        const ledgerChanged =
          written.imported > 0 || written.merged > 0 || written.replaced > 0;
        if (ledgerChanged) {
          this.netWorth.triggerDebouncedRecalc(account.id, userId);
        }
        // An account a rule moved money into (the loan of a settlement) has
        // its own derived state to refresh; the synced account was dispatched
        // above.
        const otherAccountIds = [...new Set(written.affectedAccountIds)].filter(
          (accountId) => accountId !== account.id,
        );
        for (const accountId of otherAccountIds) {
          this.netWorth.triggerDebouncedRecalc(accountId, userId);
        }
        // The rows a sync writes reach back to the account's sync start, which
        // can predate every stored rate of a foreign account currency: pull
        // that history as an import and a restore do (issues #2186, #2226), in
        // the background and after the commit. A fill that stored rates
        // invalidates the snapshots converted without them.
        if (ledgerChanged) {
          const syncedAccountIds = [account.id, ...otherAccountIds];
          this.rateHistoryCatchUp.start(
            userId,
            syncedAccountIds,
            "Post-sync",
            () => {
              for (const accountId of syncedAccountIds) {
                this.netWorth.triggerDebouncedRecalc(accountId, userId);
              }
            },
          );
        }
        await repriceSettledLoanTemplates(
          this.dataSource,
          written.settledScheduleIds,
        );
        await this.writer.dispatchAfterCommit(userId, written);
        this.logger.log(
          `Bank account ${bankAccountId} synced: ${written.imported} imported, ${written.skipped} already imported, ${written.excluded} added to the exceptions, ${written.merged} merged, ${written.kept} kept, ${written.replaced} replaced, ${written.heldDuplicates} possible duplicates held`,
        );
        return {
          bankAccountId,
          imported: written.imported,
          skipped: written.skipped,
          excluded: written.excluded,
          merged: written.merged,
          kept: written.kept,
          replaced: written.replaced,
          heldDuplicates: written.heldDuplicates,
          newlyHeldDuplicates: written.newlyHeldDuplicates,
          refused: plan.refused,
          pending: plan.pending,
          beforeCutoff: plan.beforeCutoff,
          bankBalance:
            balance === null
              ? null
              : {
                  amount: balance.amount.toFixed(BANK_SYNC_MONEY_DECIMALS),
                  currencyCode: balance.currencyCode,
                  referenceDate: balance.referenceDate,
                },
        };
      },
    );
  }

  /**
   * Steps 1 and 2 of a sync, around `run`: read the link, check it can be read
   * and resolve the credentials, take the lease, run, release the lease. A
   * failure of `run` is recorded on the bank account (step 7) when `record` is
   * set, except a plan the user confirmed that no longer matches, or a selection
   * that names a row the plan does not have: nothing was attempted then. The preview passes `record = false` and writes nothing.
   */
  private async underLease<T>(
    userId: string,
    bankAccountId: string,
    record: boolean,
    run: (ready: {
      ctx: SyncContext;
      credentials: BankSyncCredentials;
    }) => Promise<T>,
  ): Promise<T> {
    const ctx = await this.loadContext(userId, bankAccountId);
    const { link, connection } = ctx;

    // Step 1's refusals, and the credentials, before the lease: nothing has been
    // asked of the bank yet. Each is recorded on the bank account, so the daily
    // sync's failures are visible where the user looks.
    let credentials: BankSyncCredentials;
    try {
      this.assertSyncable(ctx);
      credentials = await this.credentials.resolveCredentials(
        userId,
        connection.provider,
      );
    } catch (error) {
      if (record) await this.recordFailure(userId, link, error, false);
      throw error;
    }

    // Step 2: the lease. Losing it is not a failure of the account, so it is not
    // recorded.
    const leaseToken = await this.jobClaims.claimLease(
      JobClaimType.BankSyncAccount,
      userId,
      bankAccountId,
      SYNC_LEASE_TTL_MS,
    );
    if (leaseToken === null) {
      throw new BankSyncAlreadyRunningException(
        tr(
          "errors.bankSync.syncRunning",
          "A sync of this account is already running. Try again in a moment.",
        ),
      );
    }

    try {
      return await run({ ctx, credentials });
    } catch (error) {
      // Step 7.
      if (
        record &&
        !(error instanceof BankSyncPlanChangedException) &&
        !(error instanceof BankSyncSelectionRefusedException)
      ) {
        const consentGone =
          isBankSyncProviderError(error) && error.kind === "session_expired";
        await this.recordFailure(userId, link, error, consentGone);
      }
      throw error;
    } finally {
      await this.releaseLease(userId, bankAccountId, leaseToken);
    }
  }

  /**
   * Steps 3 and 4 of a sync: read the bank outside any transaction, then plan.
   * A sync and a preview both come through here, so the preview lists exactly
   * the plan its confirmation writes. Every purpose but a sync that decides
   * nothing reads back to the rows that wait (`bankReadFor`).
   */
  private async fetchAndPlan(
    ctx: SyncContext,
    credentials: BankSyncCredentials,
    psu: PsuContext | null,
    purpose: ReadPurpose,
  ): Promise<PlannedRead> {
    const { link, connection, account, reviewRows } = ctx;
    const today = todayYMD();
    const waiting = [...new Set(reviewRows.map((row) => row.bookingDate))];
    const readFor = (waitingDates: readonly string[]) =>
      bankReadFor({
        provider: connection.provider,
        link,
        blocked: bankAccountNeedsPreview(link),
        hasRowsToReview:
          waitingDates.length > 0 || bankAccountRowsToReview(link) > 0,
        waitingDates,
        today,
      });
    const wanted = readFor(purpose.kind === "sync" ? [] : waiting);
    // What is asked for, not the narrower range a bank may serve instead: every
    // waiting row older than that range is one the bank refuses to list.
    const [window] = wanted.windows;
    const readBank = () => this.readBank(ctx, credentials, psu, wanted);
    const read =
      purpose.kind === "preview" || purpose.kind === "confirmation"
        ? await this.withStoredReads(
            this.storedReadUse(ctx, purpose, today),
            readBank,
          )
        : await readBank();
    if (
      read.currencyCode !== null &&
      read.currencyCode !== account.currencyCode.toUpperCase()
    )
      throw new BadRequestException(
        tr(
          "errors.bankSync.accountCurrencyMismatch",
          "The bank account is in {{ bankCurrency }} but the account is in {{ accountCurrency }}. Link an account in the same currency.",
          {
            bankCurrency: read.currencyCode,
            accountCurrency: account.currencyCode,
          },
        ),
      );
    if (read.balanceFailure !== undefined) {
      this.logger.warn(
        `Bank balance of bank account ${link.id} could not be read: ${describeSyncFailure(read.balanceFailure)}`,
      );
    }
    const rows = read.transactions;
    const pending = read.pending;
    const balance = normalizeBankBalance(read.balance);

    // Step 4: plan.
    let explained = explainBankImport(rows, {
      accountCurrencyCode: account.currencyCode,
      syncFromDate: link.syncFromDate ?? today,
      today,
    });
    let shownDownload: BankSyncPreviewDownload | null = read.download ?? null;
    if (read.download?.reused && read.storedDays) {
      const download = {
        dateFrom: read.storedDays.dateFrom,
        fetchedAt: read.download.fetchedAt,
      };
      if (
        purpose.kind === "preview" &&
        lacksNewerRow(explained, reviewRows, window, download)
      )
        return this.fetchAndPlan(ctx, credentials, psu, { kind: "refresh" });
      explained = withRowsBeforeDownload(
        explained,
        reviewRows,
        window,
        download,
      );
      if (download.dateFrom > window.dateFrom)
        shownDownload = { ...read.download, coversFrom: download.dateFrom };
    }
    explained.plan.pending += pending;
    if (connection.provider === "simplefin")
      explained.plan.review = {
        ...window,
        cursor: link.backfillThrough ?? null,
        remaining: window.dateTo < today,
        refused: explained.plan.refused,
      };
    return {
      explained,
      balance,
      download: shownDownload,
      window,
      windowFor: (waitingDates) => readFor(waitingDates).windows[0],
      historyBatch: wanted.historyBatch,
    };
  }

  /**
   * Which stored downloads may answer a preview or its confirmation. While rows
   * of a SimpleFIN account wait and all can be shown from what was stored about
   * them, a download needs to hold only the days no complete sync has read yet.
   */
  private storedReadUse(
    { link, connection, account, reviewRows }: SyncContext,
    purpose: ReadPurpose,
    today: string,
  ): StoredReadUse {
    const review =
      connection.provider === "simplefin" &&
      reviewRows.length > 0 &&
      unrecordedRowsThrough(link) === null &&
      canShowFromStore(reviewRows, account.currencyCode);
    return {
      ...(purpose.kind === "confirmation"
        ? { confirmation: true, shown: purpose.downloadedAt }
        : {}),
      ...(review
        ? { review: unreadWindow(link, bankAccountNeedsPreview(link), today) }
        : {}),
    };
  }

  /**
   * Ask the bank for the widest range; when it does not serve that period, for
   * the widest it does serve, found by halving (a bank that serves one start
   * serves every later one), so many waiting rows cost few requests. A refusal
   * of the narrowest is the caller's.
   */
  private async readBank(
    { link, connection }: SyncContext,
    credentials: BankSyncCredentials,
    psu: PsuContext | null,
    { windows }: BankRead,
  ) {
    const provider = this.registry.getReadProvider(connection.provider);
    const read = (window: DateWindow) =>
      provider.readAccount(
        link.userId,
        credentials,
        link.externalAccountId,
        window,
        psu,
      );
    type Read = Awaited<ReturnType<typeof read>>;
    const readIfServed = async (window: DateWindow): Promise<Read | null> => {
      try {
        return await read(window);
      } catch (error) {
        if (
          !isBankSyncProviderError(error) ||
          error.kind !== "period_unavailable"
        )
          throw error;
        this.logger.log(
          `Bank account ${link.id}: the bank does not serve transactions from ${window.dateFrom}; asking for a later start`,
        );
        return null;
      }
    };
    let served: Read | null = null;
    let first = 0;
    let last = windows.length - 1;
    // The widest is tried first: it is refused only for an old waiting row.
    let next = 0;
    while (first < last) {
      const answer = await readIfServed(windows[next]);
      if (answer === null) first = next + 1;
      else {
        served = answer;
        last = next;
      }
      next = Math.floor((first + last) / 2);
    }
    return served ?? read(windows[last]);
  }

  /**
   * Sync every linked bank account of one connection, in turn, and answer with
   * one entry per linked account, in the order they were synced: the result of
   * an account that synced, `{ bankAccountId, error: { code, message } }` for
   * one that did not. One account's failure is recorded on it and the loop goes
   * on, so a partial failure is reported as one instead of as the failure of
   * the whole call (the accounts that did import already moved their balances).
   *
   * A bank account that still needs its preview confirmed (spec section 7a) is
   * not synced: its entry is `{ bankAccountId, error: { code: "needs_preview",
   * message } }`, nothing is read from the bank, and nothing is written or
   * recorded on it. Only the person confirming the preview imports it.
   *
   * It throws only when the connection itself is unusable before any account
   * is attempted: not found, not `active`, its consent lapsed, or (when there
   * is an account to sync) no readable credentials. A connection with no linked
   * account answers `[]`.
   */
  async syncConnection(
    userId: string,
    connectionId: string,
    psu: PsuContext | null,
  ): Promise<BankSyncConnectionSyncEntry[]> {
    const { connection, usable, linked } = await withScopedDb(
      this.dataSource,
      async (m) => {
        const found = await m
          .getRepository(BankSyncConnection)
          .findOne({ where: { id: connectionId, userId } });
        if (!found) {
          throw new NotFoundException(
            tr(
              "errors.bankSync.connectionNotFound",
              `Bank connection with ID ${connectionId} not found`,
              { id: connectionId },
            ),
          );
        }
        const usable = await this.connectionUsability(m, userId, found);
        const rows = await m.getRepository(BankSyncAccount).find({
          where: { userId, connectionId },
          order: { createdAt: "ASC", id: "ASC" },
        });
        return {
          connection: found,
          usable,
          linked: linkedAccountsOf(rows),
        };
      },
    );
    // Outside the transaction, so a lapse it just recorded is kept.
    this.assertConnectionUsable(connection.status, usable);
    if (linked.length === 0) return [];
    // Unreadable credentials fail every account the same way: say so once. An
    // account that only needs its preview reads nothing, so it needs none.
    if (linked.some((account) => !account.needsPreview)) {
      await this.credentials.resolveCredentials(userId, connection.provider);
    }

    return this.syncLinkedAccounts(userId, linked, psu);
  }

  /**
   * Sync every linked bank account of every active connection, whichever
   * provider it came through, sharing one SimpleFIN read across them as the
   * daily sync does. Entries are those of `syncConnection`, an account that
   * needs its preview included. A connection that cannot be read (a lapsed
   * consent, unreadable credentials) fails its own accounts' entries and not the
   * other banks'; with nothing to sync the answer is `[]`.
   */
  async syncAll(
    userId: string,
    psu: PsuContext | null,
  ): Promise<BankSyncConnectionSyncEntry[]> {
    const linked = await withScopedDb(this.dataSource, async (m) => {
      const active = await m
        .getRepository(BankSyncConnection)
        .find({ where: { userId, status: "active" }, select: { id: true } });
      if (active.length === 0) return [];
      const rows = await m.getRepository(BankSyncAccount).find({
        where: { userId, connectionId: In(active.map((row) => row.id)) },
        order: { createdAt: "ASC", id: "ASC" },
      });
      return linkedAccountsOf(rows);
    });
    return this.syncLinkedAccounts(userId, linked, psu);
  }

  /** Every account in turn, one entry each, over one shared SimpleFIN read. */
  private syncLinkedAccounts(
    userId: string,
    linked: readonly LinkedAccount[],
    psu: PsuContext | null,
  ): Promise<BankSyncConnectionSyncEntry[]> {
    return this.withReadContext(
      userId,
      linked.filter((a) => !a.needsPreview).map((a) => a.id),
      async () => {
        const entries: BankSyncConnectionSyncEntry[] = [];
        for (const account of linked) {
          entries.push(
            account.needsPreview
              ? needsPreviewFailure(account.id)
              : await this.syncAccountEntry(userId, account.id, psu),
          );
        }
        return entries;
      },
    );
  }

  // ---------------------------------------------------------------------------

  /** Step 1: the link, its connection and the Monize account, in one transaction. */
  private async loadContext(
    userId: string,
    bankAccountId: string,
  ): Promise<SyncContext> {
    return withScopedDb(this.dataSource, async (m) => {
      const link = await m
        .getRepository(BankSyncAccount)
        .findOne({ where: { id: bankAccountId, userId } });
      if (!link) throw this.bankAccountNotFound(bankAccountId);
      const account =
        link.accountId === null
          ? null
          : await m
              .getRepository(Account)
              .findOne({ where: { id: link.accountId, userId } });
      if (!account) {
        throw new ConflictException(
          tr(
            "errors.bankSync.notLinked",
            "This bank account is not linked to an account. Link it first.",
          ),
        );
      }
      const connection = await m
        .getRepository(BankSyncConnection)
        .findOne({ where: { id: link.connectionId, userId } });
      if (!connection) throw this.bankAccountNotFound(bankAccountId);

      const usable = await this.connectionUsability(m, userId, connection);
      const reviewRows =
        link.waitingRowCount > 0
          ? await loadReviewRows(m, userId, link.id)
          : [];
      return { link, connection, account, usable, reviewRows };
    });
  }

  /**
   * Whether a connection can be read now. A lapsed consent is recorded as
   * `expired` in the caller's transaction, so the refusal that follows is backed
   * by the state it names; the UPDATE is conditional, so a re-authorization that
   * started meanwhile is not overwritten.
   */
  private async connectionUsability(
    m: EntityManager,
    userId: string,
    connection: BankSyncConnection,
  ): Promise<SyncContext["usable"]> {
    if (connection.status !== "active") return "inactive";
    if (
      connection.validUntil !== null &&
      connection.validUntil.getTime() <= Date.now()
    ) {
      await m.query(
        `UPDATE bank_sync_connections
            SET status = 'expired'
          WHERE id = $1 AND user_id = $2 AND status = 'active'`,
        [connection.id, userId],
      );
      return "expired";
    }
    return "ok";
  }

  /** Refuse a connection that cannot be read; the message says what to do. */
  private assertConnectionUsable(
    status: BankSyncConnectionStatus,
    usable: SyncContext["usable"],
  ): void {
    if (usable === "expired") {
      throw new ConflictException(
        tr(
          "errors.bankSync.consentExpired",
          "Your consent at the bank has expired or was withdrawn. Renew the connection to keep syncing.",
        ),
      );
    }
    if (usable === "inactive") {
      throw new ConflictException(
        tr(
          "errors.bankSync.connectionNotActive",
          `This bank connection is ${status}. Renew or reconnect it before syncing.`,
          { status },
        ),
      );
    }
  }

  /** Refuse a sync that cannot start; the message says what to do. */
  private assertSyncable(ctx: SyncContext): void {
    this.assertConnectionUsable(ctx.connection.status, ctx.usable);
    if (ctx.account.isClosed) {
      throw new BadRequestException(
        tr(
          "errors.bankSync.accountClosed",
          "The linked account is closed. Reopen it or link another account.",
        ),
      );
    }
    if (ctx.account.accountSubType === AccountSubType.INVESTMENT_BROKERAGE) {
      throw new BadRequestException(
        tr(
          "errors.bankSync.accountBrokerage",
          "An investment brokerage account cannot receive bank transactions. Link its cash account instead.",
        ),
      );
    }
    if (ctx.account.accountType === AccountType.CRYPTO) {
      throw new BadRequestException(
        tr(
          "errors.bankSync.accountCrypto",
          "A cryptocurrency wallet cannot receive bank transactions. Link a bank account instead.",
        ),
      );
    }
  }

  /**
   * Record a failed sync on the bank account, and (when the provider says the
   * consent is gone) mark the connection `expired`, in one transaction of its
   * own. Never throws: it runs on the way out of a failure and must not replace
   * it.
   */
  private async recordFailure(
    userId: string,
    link: Pick<BankSyncAccount, "id" | "connectionId">,
    error: unknown,
    consentGone: boolean,
  ): Promise<void> {
    const message = storedFailureMessage(error);
    if (!(error instanceof HttpException) && !isBankSyncProviderError(error)) {
      this.logger.error(
        `Bank account ${link.id} sync failed unexpectedly: ${describeSyncFailure(error)}`,
      );
    }
    try {
      await withScopedDb(this.dataSource, async (m) => {
        // While a release before issue #3488 left held rows nobody stored, the
        // day of that write is what tells them from new ones
        // (`unrecordedRowsThrough`), and a failed sync must not move it.
        await m.query(
          `UPDATE bank_sync_accounts
              SET last_synced_at = CASE
                    WHEN held_duplicate_count > waiting_row_count
                      THEN COALESCE(last_synced_at, CURRENT_TIMESTAMP)
                    ELSE CURRENT_TIMESTAMP
                  END,
                  last_sync_status = 'failed',
                  last_sync_error = $3
            WHERE id = $1 AND user_id = $2`,
          [link.id, userId, message],
        );
        if (consentGone) {
          await m.query(
            `UPDATE bank_sync_connections
                SET status = 'expired', last_error = $3
              WHERE id = $1 AND user_id = $2 AND status = 'active'`,
            [link.connectionId, userId, message],
          );
        }
      });
    } catch (recordError) {
      this.logger.error(
        `Could not record the failed sync of bank account ${link.id}: ${describeSyncFailure(recordError)}`,
      );
    }
  }

  private async releaseLease(
    userId: string,
    bankAccountId: string,
    leaseToken: string,
  ): Promise<void> {
    try {
      await this.jobClaims.releaseLease(
        JobClaimType.BankSyncAccount,
        userId,
        bankAccountId,
        leaseToken,
      );
    } catch (error) {
      // The lease lapses by itself after its TTL; a failed release costs a wait.
      this.logger.warn(
        `Could not release the sync lease of bank account ${bankAccountId}: ${describeSyncFailure(error)}`,
      );
    }
  }

  private bankAccountNotFound(bankAccountId: string): NotFoundException {
    return new NotFoundException(
      tr(
        "errors.bankSync.bankAccountNotFound",
        `Bank account with ID ${bankAccountId} not found`,
        { id: bankAccountId },
      ),
    );
  }

  private alreadyLinked(): BadRequestException {
    return new BadRequestException(
      tr(
        "errors.bankSync.accountAlreadyLinked",
        "That account is already linked to another bank account.",
      ),
    );
  }
}
