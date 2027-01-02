import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ConflictException,
  Logger,
  Inject,
  Optional,
  forwardRef,
} from "@nestjs/common";
import { I18nService } from "nestjs-i18n";
import { markSuperseded } from "../common/db/delete-audit";
import { DataSource, EntityManager, In, IsNull } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import {
  lockAccountRow,
  lockCategoryOwnerShared,
  lockHoldingScope,
} from "../common/db/locks";
import { holdDeliveriesOf } from "../deliveries/delivery-carry-over";
import { holdSharedLinkOf } from "../shared-expenses/shared-transaction-links";
import {
  Account,
  AccountType,
  AccountSubType,
} from "../accounts/entities/account.entity";
import { Category } from "../categories/entities/category.entity";
import { ImportColumnMapping } from "./entities/import-column-mapping.entity";
import {
  parseQif,
  parseQifFull,
  validateQifContent,
  DateFormat,
} from "./qif-parser";
import type {
  QifParseResult,
  QifFullParseResult,
  QifAccountBlock,
} from "./qif-parser";
import {
  accountsMissingType,
  applyAccountTypeChoices,
} from "./qif-account-type-choice";
import {
  parseOfxStatements,
  summarizeOfxFile,
  validateOfxContent,
  type OfxStatement,
} from "./ofx-parser";
import {
  ImportDestinationMissingException,
  ImportSourceAccountsService,
  ImportSourceRefusedException,
} from "./import-source-accounts.service";
import { maskAccountNumber } from "./ofx-statements";
import type { ParsedOfxResponseDto } from "./dto/import-source.dto";
import {
  parseCsv,
  parseCsvHeaders as parseCsvHeadersFn,
  validateCsvContent,
} from "./csv-parser";
import type { CsvColumnMappingConfig, CsvTransferRule } from "./csv-parser";
import {
  ImportQifDto,
  ImportQifMultiAccountDto,
  ImportOfxDto,
  ImportCsvDto,
  ParsedQifResponseDto,
  ParsedQifMultiAccountResponseDto,
  ImportResultDto,
  CategoryMappingDto,
  AccountMappingDto,
  SecurityMappingDto,
  CreateColumnMappingDto,
  UpdateColumnMappingDto,
  CsvHeadersResponseDto,
  ColumnMappingResponseDto,
  ImportDuplicateDecisionDto,
  ImportScheduledPostDto,
  ImportDuplicatesResponseDto,
  SKIPPED_ROWS_LIMIT,
} from "./dto/import.dto";
import {
  accountMoneyDecimals,
  assertImportAmountPrecision,
  ImportContext,
  loadMoneyDecimals,
  recordSkippedRow,
  restoreRowCounters,
  snapshotRowCounters,
  updateAccountBalance,
  closedAccountError,
  mappedSecurityIds,
} from "./import-context";
import { loadHeldExternalIds } from "./ofx-external-id";
import { MONEY_SCALE, roundMoney } from "../common/round.util";
import { isExternalIdConflict } from "../transactions/transaction-external-id";
import { ImportEntityCreatorService } from "./import-entity-creator.service";
import { ImportPostProcessingService } from "./import-post-processing.service";
import { ImportInvestmentProcessorService } from "./import-investment-processor.service";
import { indexInvestmentTransfers } from "./investment-transfer-match";
import {
  newSettledSplitLegs,
  splitTotalKey,
  type SettledSplitLegs,
} from "./import-transfer-dedupe";
import { pairFileTransfers } from "./qif-transfer-pairing";
import { ImportRegularProcessorService } from "./import-regular-processor.service";
import { orderByDateStable } from "../common/date-order.util";
import { Security } from "../securities/entities/security.entity";
import { HoldingsService } from "../securities/holdings.service";
import { Tag } from "../tags/entities/tag.entity";
import {
  Transaction,
  TransactionStatus,
} from "../transactions/entities/transaction.entity";
import { deletionBalanceEffect } from "../common/deletion-balance.util";
import { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import { tr } from "../i18n/translate";
import { TransactionRulesApplierService } from "../transaction-rules/transaction-rules-applier.service";
import { insertCategoryIfAbsent } from "./insert-category-if-absent";
import { splitCategoryPath } from "./category-path.util";
import { findPairCashHalf } from "./find-pair-cash-half";
import { QifCategoryTaxTarget, writeQifCategoryTax } from "./qif-category-tax";
import { storedLanguageTranslator } from "./stored-language-translator";
import { assertAccountCurrencyKindIn } from "../accounts/account-currency-kind.util";
import { TransactionsService } from "../transactions/transactions.service";
import {
  fileDuplicateRows,
  ImportDuplicateDecisionRefusedException,
  ImportDuplicatesChangedException,
  mergeFileRow,
  pairFileRows,
  planFileDuplicates,
  type FileDuplicatePlan,
} from "./import-duplicates";
import {
  ImportScheduledMatchService,
  newPostAfterCommit,
  NO_SCHEDULED_POSTS,
  assertEarlierPosted,
  scheduledMatchesChanged,
  type ScheduledPostPlan,
  type ScheduledPostPlans,
} from "./import-scheduled-match.service";
import {
  scheduledMatchCandidates,
  type ScheduledMatchFile,
} from "./scheduled-match-rows";
import type { MnyImportProgress } from "./mny/model/mny-import-job";
import type { PostAfterCommit } from "../scheduled-transactions/scheduled-transactions.service";

/** The account an import writes to, with its currency's money precision. */
interface ImportDestination {
  account: Account;
  moneyDecimals: number;
}

/** What one format adds to the import's own transaction. */
interface ImportTransactionHooks {
  /**
   * Before the first write: refuses the import by throwing, or answers the
   * destination as it is under its lock, which the rows are then written for.
   */
  beforeWrite?: (manager: EntityManager) => Promise<ImportDestination>;
  /** After the last row, with what the import did. */
  afterWrite?: (
    manager: EntityManager,
    importResult: ImportResultDto,
  ) => Promise<void>;
}

/** What a caller adds to a full-file QIF import it runs as a job. */
export interface QifMultiAccountRun {
  /** The file as `readQifMultiAccountFile` read it, so it is not read twice. */
  parsed?: QifFullParseResult;
  /** Called for every row; the caller rate-limits it. */
  onProgress?: (progress: MnyImportProgress) => Promise<void>;
  /** The last statement of the import's transaction; throwing rolls it back. */
  beforeCommit?: (manager: EntityManager) => Promise<void>;
}

@Injectable()
export class ImportService {
  private readonly logger = new Logger(ImportService.name);

  constructor(
    private dataSource: DataSource,
    private postProcessing: ImportPostProcessingService,
    private entityCreator: ImportEntityCreatorService,
    private investmentProcessor: ImportInvestmentProcessorService,
    private regularProcessor: ImportRegularProcessorService,
    private rulesApplier: TransactionRulesApplierService,
    private sourceAccounts: ImportSourceAccountsService,
    private scheduledMatches: ImportScheduledMatchService,
    @Inject(forwardRef(() => HoldingsService))
    private holdingsService: HoldingsService,
    @Inject(forwardRef(() => TransactionsService))
    private transactionsService: TransactionsService,
    // Global in the app; absent, a neutral tax form is named in English.
    @Optional()
    private readonly i18n?: I18nService,
  ) {}

  /**
   * Take the holdings advisory lock for every investment account this import
   * can reach, as the first lock of the import's transaction.
   *
   * Advisory locks come before row locks (`common/db/locks.ts`). An import
   * row-locks `accounts` on every balance write and only then reached
   * `rebuildImportedHoldings`, which takes the advisory lock -- the opposite
   * order from an investment write, so an import running beside a trade on
   * the same account could deadlock both (40P01).
   *
   * The scope is every investment account the user already has rather than
   * the set the import turns out to touch, because that set is discovered as
   * the file is read. Accounts the import creates inside this transaction are
   * covered by the rebuild's own re-entrant call: no other transaction can
   * see them, so nothing can be holding their lock.
   */
  private async lockImportedHoldingScopes(
    manager: EntityManager,
    userId: string,
  ): Promise<void> {
    const accounts = await manager.find(Account, {
      where: { userId, accountType: AccountType.INVESTMENT },
      select: ["id"],
    });
    await lockHoldingScope(
      manager,
      accounts.map((account) => account.id),
    );
  }

  /**
   * Re-derive the imported accounts' holdings from the ledger the import has
   * just written, inside the import's own transaction.
   *
   * An import arrives in file order, which is not date order. A per-row
   * incremental average cost therefore blended a later-dated purchase into a
   * position that, replayed, had already been sold down -- the stored figure
   * and `POST /holdings/rebuild` disagreed (issue #1388). The rebuild filters
   * non-investment accounts out itself, so the caller passes whatever it
   * touched.
   */
  private async rebuildImportedHoldings(
    manager: EntityManager,
    userId: string,
    accountIds: Iterable<string>,
  ): Promise<void> {
    const ids = Array.from(new Set(accountIds));
    if (ids.length === 0) return;
    await this.holdingsService.rebuildAccountsFromTransactions(
      userId,
      ids,
      manager,
    );
  }

  // --- QIF ---

  async parseQifFile(
    userId: string,
    content: string,
  ): Promise<ParsedQifResponseDto> {
    const validation = validateQifContent(content);
    if (!validation.valid) {
      throw new BadRequestException(validation.error);
    }

    const result = parseQif(content);
    return this.buildParsedResponse(result);
  }

  async importQifFile(
    userId: string,
    dto: ImportQifDto,
  ): Promise<ImportResultDto> {
    return this.importParsedTransactions(
      userId,
      this.parseQifForImport(dto),
      dto.accountId,
      dto.categoryMappings,
      dto.accountMappings,
      dto.securityMappings,
      dto.dateFormat as DateFormat,
      dto,
    );
  }

  /** The possible duplicates an import of this QIF file would find; writes nothing. */
  async findQifDuplicates(
    userId: string,
    dto: ImportQifDto,
  ): Promise<ImportDuplicatesResponseDto> {
    return this.findFileDuplicates(
      userId,
      this.parseQifForImport(dto),
      dto.accountId,
      dto,
    );
  }

  private parseQifForImport(dto: ImportQifDto): QifParseResult {
    const validation = validateQifContent(dto.content);
    if (!validation.valid) {
      throw new BadRequestException(validation.error);
    }
    return parseQif(dto.content, dto.dateFormat as DateFormat);
  }

  // --- Multi-account QIF ---

  async parseQifMultiAccountFile(
    userId: string,
    content: string,
  ): Promise<ParsedQifMultiAccountResponseDto> {
    const validation = validateQifContent(content);
    if (!validation.valid) {
      throw new BadRequestException(validation.error);
    }

    const result = parseQifFull(content);

    const accounts = result.accountBlocks.map((block) => {
      const dates = block.transactions
        .map((t) => t.date)
        .filter((d) => d)
        .sort();
      return {
        accountName: block.accountName,
        accountType: block.accountType,
        transactionCount: block.transactions.length,
        dateRange: {
          start: dates[0] || "",
          end: dates[dates.length - 1] || "",
        },
      };
    });

    const totalTransactionCount = result.accountBlocks.reduce(
      (sum, b) => sum + b.transactions.length,
      0,
    );

    // Collect unique securities across all investment account blocks
    const allSecurities = new Set<string>();
    for (const block of result.accountBlocks) {
      for (const sec of block.securities) {
        allSecurities.add(sec);
      }
    }

    const unreadable = result.accountBlocks
      .flatMap((block) => block.unreadableAmountRows ?? [])
      .sort((a, b) => a.rowNumber - b.rowNumber);
    const unreadableDates = result.accountBlocks
      .flatMap((block) => block.unreadableDateRows ?? [])
      .sort((a, b) => a.rowNumber - b.rowNumber);

    return {
      isMultiAccount: result.isMultiAccount,
      categoryDefs: result.categoryDefs.map((c) => ({
        name: c.name,
        description: c.description,
        // income-flag-ok: the parsed file's own flag
        isIncome: c.isIncome,
      })),
      tagDefs: result.tagDefs.map((t) => ({
        name: t.name,
        description: t.description,
      })),
      accounts,
      totalTransactionCount,
      securities: Array.from(allSecurities).sort(),
      detectedDateFormat: result.detectedDateFormat,
      sampleDates: result.sampleDates,
      ...(unreadableDates.length > 0
        ? {
            unreadableDates: {
              count: unreadableDates.length,
              rows: unreadableDates
                .slice(0, SKIPPED_ROWS_LIMIT)
                .map(({ rowNumber, rawDate }) => ({ rowNumber, rawDate })),
            },
          }
        : {}),
      ...(unreadable.length > 0
        ? {
            unreadableAmounts: {
              count: unreadable.length,
              rows: unreadable
                .slice(0, SKIPPED_ROWS_LIMIT)
                .map(({ rowNumber, rawAmount, field }) => ({
                  rowNumber,
                  rawAmount,
                  ...(field !== undefined ? { field } : {}),
                })),
            },
          }
        : {}),
    };
  }

  /**
   * Reads a full-file QIF for import and refuses what the person has to fix
   * first: a file that is not QIF, one with no accounts, an account whose type
   * neither the file nor the request gives. Writes nothing.
   */
  readQifMultiAccountFile(dto: ImportQifMultiAccountDto): QifFullParseResult {
    const validation = validateQifContent(dto.content);
    if (!validation.valid) {
      throw new BadRequestException(validation.error);
    }

    const parsed = parseQifFull(dto.content, dto.dateFormat as DateFormat);
    const result: QifFullParseResult = {
      ...parsed,
      accountBlocks: applyAccountTypeChoices(
        parsed.accountBlocks,
        dto.accountTypes,
      ),
    };

    if (result.accountBlocks.length === 0) {
      throw new BadRequestException(
        tr(
          "errors.import.noAccountBlocks",
          "No account blocks found in QIF file. This file may not be a multi-account export.",
        ),
      );
    }

    // An account the file gives no type is never created under an assumed
    // one; the review step asks, and the import refuses before writing.
    const untyped = accountsMissingType(result.accountBlocks);
    if (untyped.length > 0) {
      throw new BadRequestException(
        tr(
          "errors.import.accountTypeRequired",
          `Choose an account type for: ${untyped.join(", ")}`,
          { accounts: untyped.join(", ") },
        ),
      );
    }

    return result;
  }

  async importQifMultiAccountFile(
    userId: string,
    dto: ImportQifMultiAccountDto,
    run: QifMultiAccountRun = {},
  ): Promise<ImportResultDto> {
    const result = run.parsed ?? this.readQifMultiAccountFile(dto);
    const totalRows = result.accountBlocks.reduce(
      (sum, block) => sum + block.transactions.length,
      0,
    );
    let processedRows = 0;

    const affectedAccountIds = new Set<string>();
    const settledScheduleIds = new Set<string>();
    const importStartTime = new Date();
    let hasInvestment = false;
    // The securities this file named, mapped or created: the only ones the
    // post-import price backfill fetches history for (#2931).
    const importedSecurityIds = new Set<string>();

    const importResult: ImportResultDto = {
      imported: 0,
      skipped: 0,
      skippedRows: [],
      errors: 0,
      errorMessages: [],
      categoriesCreated: 0,
      accountsCreated: 0,
      payeesCreated: 0,
      securitiesCreated: 0,
      createdMappings: {
        categories: {},
        accounts: {},
        loans: {},
        securities: {},
      },
    };

    // One transaction for the whole multi-account import, exactly as the former
    // QueryRunner block was: per-transaction SAVEPOINTs inside it let a single
    // bad row roll back without discarding the rest of the file.
    try {
      await withScopedDb(this.dataSource, async (manager) => {
        // First locks of the transaction: advisory before row locks, the
        // holdings scope before the category owner's
        // (`docs/specs/investment-charges.md` section 7.5). The shared
        // category lock holds a type change off every category the rows take.
        await this.lockImportedHoldingScopes(manager, userId);
        await lockCategoryOwnerShared(manager, userId);

        // The user's import-trigger rules, once for the whole file (design 6.3).
        const importRules = await this.rulesApplier.loadRulesFor(
          manager,
          userId,
          "import",
        );

        await run.onProgress?.({ phase: "reference", processed: 0, total: 0 });

        // Step 1: Create categories from !Type:Cat definitions. `categoryMap`
        // is keyed by the full path a transaction names; `processedCategories`
        // by one level ("name|parentId"), shared so step 1b reuses step 1's.
        const categoryMap = new Map<string, string | null>();
        const processedCategories = new Map<string, string>();
        await this.createCategoriesFromDefs(
          manager,
          userId,
          result.categoryDefs,
          categoryMap,
          processedCategories,
          importResult,
        );

        // Step 1b: Also create categories referenced in transaction L-lines
        // that are not covered by !Type:Cat (common in Quicken exports)
        await this.createCategoriesFromBlocks(
          manager,
          userId,
          result.accountBlocks,
          categoryMap,
          processedCategories,
          importResult,
        );

        // Step 2: Create accounts from !Account blocks
        const accountNameToId = new Map<string, string>();
        await this.createAccountsFromBlocks(
          manager,
          userId,
          result.accountBlocks,
          dto.currencyCode,
          accountNameToId,
          importResult,
        );

        // Step 3: Build transfer account map from all known accounts
        // Include both newly created and pre-existing accounts so transfers resolve correctly
        const accountMap = new Map<string, string | null>();
        const allUserAccounts = await manager.find(Account, {
          where: { userId },
        });
        for (const acct of allUserAccounts) {
          accountMap.set(acct.name, acct.id);
        }
        // Override with newly created/resolved accounts (may have different target IDs for investment pairs)
        for (const [name, id] of accountNameToId) {
          accountMap.set(name, id);
        }

        // Step 4: Resolve tags from !Type:Tag definitions and transaction blocks
        const tagMap = new Map<string, string>();
        await this.createTagsFromDefs(manager, userId, result.tagDefs, tagMap);
        await this.resolveMultiAccountTags(
          manager,
          userId,
          result.accountBlocks,
          tagMap,
        );

        // Step 5: Build security map from user-provided security mappings
        const { securityMap, securitiesToCreate } = this.buildSecurityMappings(
          dto.securityMappings,
        );
        // The mapped ids come from the request; everything else this import
        // resolves was looked up for this user.
        await this.validateMappedEntities(
          userId,
          new Map(),
          new Map(),
          new Map(),
          securityMap,
        );

        // Create any new securities that the user requested
        if (securitiesToCreate.length > 0) {
          // Use the first investment account as the reference for security creation
          const firstInvestmentBlock = result.accountBlocks.find(
            (b) => b.accountType === "INVESTMENT",
          );
          const refAccountId = firstInvestmentBlock
            ? accountNameToId.get(firstInvestmentBlock.accountName)
            : undefined;
          const refAccount = refAccountId
            ? await manager.findOne(Account, {
                where: { id: refAccountId },
              })
            : undefined;

          if (refAccount) {
            await this.entityCreator.createSecurities(
              manager,
              userId,
              securitiesToCreate,
              securityMap,
              refAccount,
              importResult,
            );
          }
        }

        // Both sides of a transfer between two investment accounts may be in
        // this file, in blocks imported one after the other, so its cash
        // transfers are indexed before the first (issue #3302).
        const investmentTransfers = indexInvestmentTransfers(
          result.accountBlocks.flatMap((block) => {
            const cashAccountId = accountNameToId.get(block.accountName);
            return block.accountType === "INVESTMENT" && cashAccountId
              ? [{ cashAccountId, rows: block.transactions }]
              : [];
          }),
          accountMap,
        );

        const settledSplitLegs = newSettledSplitLegs();
        // Each account dates its own side of a transfer, so the two sides are
        // paired before the first row is written (issue #3336).
        const transferPairing = pairFileTransfers(
          result.accountBlocks.flatMap((block) => {
            const accountId = accountNameToId.get(block.accountName);
            return accountId
              ? [
                  {
                    accountId,
                    isInvestment: block.accountType === "INVESTMENT",
                    rows: block.transactions,
                  },
                ]
              : [];
          }),
          accountMap,
          new Map(allUserAccounts.map((a) => [a.id, a.currencyCode])),
        );

        // Step 6: Import transactions per account block
        for (const block of result.accountBlocks) {
          let accountId = accountNameToId.get(block.accountName);
          // Records the parse left out count with the rest of an unresolved block.
          const blockRecords =
            block.transactions.length +
            (block.unreadableAmountRows?.length ?? 0) +
            (block.unreadableDateRows?.length ?? 0);
          if (!accountId) {
            importResult.errors += blockRecords;
            importResult.errorMessages.push(
              `Skipped ${blockRecords} transactions: could not resolve account "${block.accountName}"`,
            );
            continue;
          }

          let account = await manager.findOne(Account, {
            where: { id: accountId },
          });
          if (!account) {
            importResult.errors += blockRecords;
            importResult.errorMessages.push(
              `Account "${block.accountName}" (${accountId}) not found in database`,
            );
            continue;
          }
          if (account.isClosed) throw closedAccountError();

          const isInvestment = block.accountType === "INVESTMENT";
          if (isInvestment) hasInvestment = true;

          // For investment blocks, the accountNameToId maps to the cash account
          // (for transfer resolution), but the investment processor needs the
          // brokerage account so that investment transactions and holdings are
          // recorded there, and the cash-side transaction is routed to the
          // linked cash account.
          if (
            isInvestment &&
            account.accountSubType === AccountSubType.INVESTMENT_CASH &&
            account.linkedAccountId
          ) {
            const brokerageAccount = await manager.findOne(Account, {
              where: { id: account.linkedAccountId },
            });
            if (
              brokerageAccount &&
              brokerageAccount.accountSubType ===
                AccountSubType.INVESTMENT_BROKERAGE
            ) {
              accountId = brokerageAccount.id;
              account = brokerageAccount;
            }
          }

          affectedAccountIds.add(accountId);

          const ctx: ImportContext = {
            manager,
            userId,
            accountId,
            account,
            moneyDecimals: await loadMoneyDecimals(
              manager,
              account.currencyCode,
            ),
            categoryMap,
            accountMap,
            loanCategoryMap: new Map(),
            securityMap,
            tagMap,
            importStartTime,
            dateCounters: new Map(),
            affectedAccountIds,
            settledScheduleIds,
            importResult,
            transferDupCounts: new Map(),
            // A QIF file carries no bank ids.
            heldExternalIds: new Map(),
            importRules,
            investmentTransfers,
            transferPairing,
            settledSplitLegs,
          };

          // The parse left these records out; the result names them.
          // In file order, as the single-account path lists them.
          const leftOut = [
            ...(block.unreadableDateRows ?? []).map((row) => ({
              row: {
                date: "",
                amount: row.amount,
                payee: row.payee,
                rowNumber: row.rowNumber,
                rawDate: row.rawDate,
                ...(row.rawAmount !== undefined
                  ? { rawAmount: row.rawAmount }
                  : {}),
              },
              reason: row.isTransfer
                ? ("unreadableDateTransfer" as const)
                : ("unreadableDate" as const),
            })),
            ...(block.unreadableAmountRows ?? []).map((row) => ({
              row: {
                date: row.date,
                amount: 0,
                payee: row.payee,
                rowNumber: row.rowNumber,
                rawAmount: row.rawAmount,
                field: row.field,
              },
              reason: row.isTransfer
                ? ("unreadableAmountTransfer" as const)
                : ("unreadableAmount" as const),
            })),
          ].sort((x, y) => x.row.rowNumber - y.row.rowNumber);
          for (const { row, reason } of leftOut) {
            recordSkippedRow(importResult, row, reason, account.currencyCode);
          }

          // Apply opening balance
          if (block.openingBalance !== null) {
            assertImportAmountPrecision(
              ctx,
              block.openingBalance,
              "opening balance",
            );
            affectedAccountIds.add(
              await this.entityCreator.applyOpeningBalance(
                manager,
                accountId,
                account,
                block.openingBalance,
              ),
            );
          }

          // Process transactions oldest first, and within a date in file
          // order, so a rule that settles loan installments folds forward
          // through time (INV-RULE-005). `txIndex` stays the row's place in
          // the file, which the messages name.
          for (const { row: qifTx, position: txIndex } of orderByDateStable(
            block.transactions,
            (row) => row.date,
          )) {
            try {
              const savepointName = `tx_import_${txIndex}`;
              await manager.query(`SAVEPOINT ${savepointName}`);
              const counters = snapshotRowCounters(importResult);
              try {
                if (isInvestment) {
                  await this.investmentProcessor.processTransaction(ctx, qifTx);
                } else {
                  await this.regularProcessor.processTransaction(ctx, qifTx);
                }
                await manager.query(`RELEASE SAVEPOINT ${savepointName}`);
              } catch (error) {
                await manager.query(`ROLLBACK TO SAVEPOINT ${savepointName}`);
                restoreRowCounters(importResult, counters);
                importResult.errors++;
                importResult.errorMessages.push(
                  `Error importing transaction ${txIndex}/${block.transactions.length} in "${block.accountName}" on ${qifTx.date}: ${error.message}`,
                );
                this.logger.warn(
                  `Error importing transaction in "${block.accountName}": ${error.message}`,
                );
              }
            } catch (savepointError) {
              importResult.errors++;
              importResult.errorMessages.push(
                `Error importing transaction ${txIndex}/${block.transactions.length} in "${block.accountName}" on ${qifTx.date}: ${savepointError.message}`,
              );
              this.logger.warn(
                `Savepoint error in "${block.accountName}": ${savepointError.message}`,
              );
            }
            processedRows++;
            await run.onProgress?.({
              phase: "transactions",
              processed: processedRows,
              total: totalRows,
            });
          }

          // An investment file after which a removal of a bond-program security
          // is not covered by the lots is refused as a whole (INV-BOND-007); the
          // rows are not in date order, so it is checked once, here.
          await ctx.bond?.guard.verify();
        }

        await run.onProgress?.({ phase: "finalizing", processed: 0, total: 0 });
        await this.rebuildImportedHoldings(manager, userId, affectedAccountIds);
        for (const securityId of mappedSecurityIds(securityMap)) {
          importedSecurityIds.add(securityId);
        }

        // Post-block cleanup: detect and remove Quicken merged split transfers
        // that were imported before their split counterparts (reverse block order).
        await this.cleanupMergedSplitTransfers(
          manager,
          userId,
          affectedAccountIds,
          importStartTime,
          importResult,
          settledSplitLegs,
        );

        await run.beforeCommit?.(manager);
      });
    } catch (error) {
      this.logger.error(
        `Multi-account import failed after ${importResult.imported} transactions`,
        error.stack,
      );
      throw new BadRequestException(
        tr(
          "errors.import.importFailed",
          `Import failed after ${importResult.imported} transactions: ${error.message}`,
          { imported: importResult.imported, message: error.message },
        ),
        { cause: error },
      );
    }

    // Post-import processing
    await this.postImportProcessing(
      userId,
      hasInvestment,
      affectedAccountIds,
      settledScheduleIds,
      importedSecurityIds,
    );

    // Detect loan/mortgage accounts needing payment setup
    importResult.loanAccountsNeedingSetup =
      await this.findLoanAccountsNeedingSetup(userId, affectedAccountIds);

    return importResult;
  }

  /**
   * Create categories from !Type:Cat definitions.
   * Every colon is a level (e.g., "Housing:Mortgage:Interest" is three
   * categories, each the parent of the next); see `splitCategoryPath`.
   * Sets isIncome based on QIF I/E flags.
   */
  private async createCategoriesFromDefs(
    manager: EntityManager,
    userId: string,
    categoryDefs: QifFullParseResult["categoryDefs"],
    categoryMap: Map<string, string | null>,
    processedCategories: Map<string, string>,
    importResult: ImportResultDto,
  ): Promise<void> {
    const taxTargets: QifCategoryTaxTarget[] = [];
    for (const def of categoryDefs) {
      // For Quicken categories starting with underscore, use description as name
      const effectiveName =
        def.name.startsWith("_") && def.description
          ? def.description
          : def.name;

      const leafId = await this.findOrCreateCategoryPath(
        manager,
        userId,
        splitCategoryPath(effectiveName),
        def.isIncome,
        processedCategories,
        importResult,
      );
      if (leafId === null) continue;

      // Map the full effective name for transaction category resolution
      categoryMap.set(effectiveName, leafId);
      // Also map the original QIF name if it differs (underscore substitution)
      if (def.name !== effectiveName) {
        categoryMap.set(def.name, leafId);
      }
      taxTargets.push({
        categoryId: leafId,
        taxRelated: def.taxRelated,
        taxSchedule: def.taxSchedule,
      });
    }

    // T and R: fill blanks only, so a category the user already set up keeps
    // its tax settings. A neutral form is named in the user's stored
    // language, as the Money import names it, so both find the same form.
    const tax = await writeQifCategoryTax(
      manager,
      userId,
      taxTargets,
      await storedLanguageTranslator(manager, this.i18n, userId),
    );
    if (tax.neutralLines > 0) {
      importResult.neutralTaxLines = tax.neutralLines;
    }
  }

  /**
   * Find or create every level of a category path, root first, and return the
   * id of the last one; null for a path with no segments.
   *
   * The caller maps the id to the full path. No level is mapped by its bare
   * name: "Interest" under "Housing:Mortgage" is not the top-level "Interest",
   * and a bare-name entry would file transactions and later paths under the
   * wrong branch.
   */
  private async findOrCreateCategoryPath(
    manager: EntityManager,
    userId: string,
    segments: readonly string[],
    isIncome: boolean,
    processedCategories: Map<string, string>,
    importResult: ImportResultDto,
  ): Promise<string | null> {
    let parentId: string | null = null;
    for (const segment of segments) {
      parentId = await this.findOrCreateCategoryDef(
        manager,
        userId,
        segment,
        parentId,
        isIncome,
        processedCategories,
        importResult,
      );
    }
    return parentId;
  }

  private async findOrCreateCategoryDef(
    manager: EntityManager,
    userId: string,
    name: string,
    parentId: string | null,
    isIncome: boolean,
    processedCategories: Map<string, string>,
    importResult: ImportResultDto,
  ): Promise<string> {
    const cacheKey = `${name}|${parentId || "null"}`;

    if (processedCategories.has(cacheKey)) {
      return processedCategories.get(cacheKey)!;
    }

    const whereClause: any = { userId, name };
    if (parentId) {
      whereClause.parentId = parentId;
    } else {
      whereClause.parentId = IsNull();
    }

    const existing = await manager.findOne(Category, {
      where: whereClause,
    });

    if (existing) {
      processedCategories.set(cacheKey, existing.id);
      return existing.id;
    }

    // Adopts a row another transaction created since the lookup above rather
    // than aborting the whole import on its unique violation (INV-IMPORT-003).
    const saved = await insertCategoryIfAbsent(manager, {
      userId,
      name,
      parentId,
      isIncome,
    });
    processedCategories.set(cacheKey, saved.id);
    if (saved.inserted) {
      importResult.categoriesCreated++;
    }
    return saved.id;
  }

  /**
   * Create categories referenced in transaction L-lines across all account blocks
   * that were not already created from !Type:Cat definitions.
   * This handles Quicken exports where some categories are used in transactions
   * but missing from the !Type:Cat section.
   */
  private async createCategoriesFromBlocks(
    manager: EntityManager,
    userId: string,
    blocks: QifFullParseResult["accountBlocks"],
    categoryMap: Map<string, string | null>,
    processedCategories: Map<string, string>,
    importResult: ImportResultDto,
  ): Promise<void> {
    // Collect all unique category names from all blocks
    const allCategories = new Set<string>();
    for (const block of blocks) {
      for (const cat of block.categories) {
        if (cat && !categoryMap.has(cat)) {
          allCategories.add(cat);
        }
      }
    }

    for (const categoryName of allCategories) {
      const leafId = await this.findOrCreateCategoryPath(
        manager,
        userId,
        splitCategoryPath(categoryName),
        false,
        processedCategories,
        importResult,
      );
      if (leafId !== null) {
        categoryMap.set(categoryName, leafId);
      }
    }
  }

  /**
   * Create accounts from QIF account blocks.
   * Uses find-or-create to avoid duplicates.
   */
  private async createAccountsFromBlocks(
    manager: EntityManager,
    userId: string,
    blocks: QifAccountBlock[],
    currencyCode: string,
    accountNameToId: Map<string, string>,
    importResult: ImportResultDto,
  ): Promise<void> {
    for (const block of blocks) {
      if (!block.accountName) continue;

      // Skip if already processed (duplicate account names)
      if (accountNameToId.has(block.accountName)) continue;

      // Check for existing account by name
      let existing = await manager.findOne(Account, {
        where: { userId, name: block.accountName },
      });

      // A pair is stored under its base name plus a suffix, in any language
      if (!existing && block.accountType === "INVESTMENT") {
        existing = await findPairCashHalf(manager, userId, block.accountName);
      }

      if (existing) {
        // For investment brokerage accounts, target the linked cash account
        const targetId =
          existing.accountSubType === AccountSubType.INVESTMENT_BROKERAGE
            ? existing.linkedAccountId!
            : existing.id;
        accountNameToId.set(block.accountName, targetId);
        continue;
      }

      // Create new account. Every named block has a type by now: the
      // import refused before its transaction began otherwise.
      const accountType = block.accountType as AccountType;
      // INV-CRYPTO-001, before this account's write; a refusal rolls the
      // whole import back.
      await assertAccountCurrencyKindIn(manager, accountType, currencyCode);

      if (accountType === AccountType.INVESTMENT) {
        // Create investment account pair
        const cashAccount = manager.create(Account, {
          userId,
          name: `${block.accountName} - Cash`,
          accountType: AccountType.INVESTMENT,
          accountSubType: AccountSubType.INVESTMENT_CASH,
          currencyCode,
          openingBalance: 0,
          currentBalance: 0,
        });
        const savedCash = await manager.save(cashAccount);

        const brokerageAccount = manager.create(Account, {
          userId,
          name: `${block.accountName} - Brokerage`,
          accountType: AccountType.INVESTMENT,
          accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
          currencyCode,
          openingBalance: 0,
          currentBalance: 0,
          linkedAccountId: savedCash.id,
        });
        const savedBrokerage = await manager.save(brokerageAccount);

        savedCash.linkedAccountId = savedBrokerage.id;
        await manager.save(savedCash);

        accountNameToId.set(block.accountName, savedCash.id);
        importResult.accountsCreated += 2;
      } else {
        const newAccount = manager.create(Account, {
          userId,
          name: block.accountName,
          accountType,
          currencyCode,
          openingBalance: 0,
          currentBalance: 0,
          creditLimit: block.creditLimit ?? null,
        });
        const saved = await manager.save(newAccount);
        accountNameToId.set(block.accountName, saved.id);
        importResult.accountsCreated++;
      }
    }
  }

  /**
   * Create tags from !Type:Tag definitions in QIF file.
   */
  private async createTagsFromDefs(
    manager: EntityManager,
    userId: string,
    tagDefs: QifFullParseResult["tagDefs"],
    tagMap: Map<string, string>,
  ): Promise<void> {
    if (tagDefs.length === 0) return;

    const existingTags = await manager.find(Tag, {
      where: { userId },
    });

    const existingByName = new Map<string, Tag>();
    for (const tag of existingTags) {
      existingByName.set(tag.name.toLowerCase(), tag);
    }

    for (const def of tagDefs) {
      const key = def.name.toLowerCase();
      const existing = existingByName.get(key);
      if (existing) {
        tagMap.set(key, existing.id);
      } else {
        const newTag = manager.create(Tag, {
          userId,
          name: def.name,
        });
        const saved = await manager.save(newTag);
        tagMap.set(key, saved.id);
        existingByName.set(key, saved);
      }
    }
  }

  /**
   * Resolve tags from all account blocks for multi-account import.
   */
  private async resolveMultiAccountTags(
    manager: EntityManager,
    userId: string,
    blocks: QifAccountBlock[],
    tagMap: Map<string, string>,
  ): Promise<void> {
    const tagNamesSet = new Set<string>();
    for (const block of blocks) {
      for (const tx of block.transactions) {
        for (const name of tx.tagNames ?? []) {
          tagNamesSet.add(name);
        }
        for (const split of tx.splits) {
          for (const name of split.tagNames ?? []) {
            tagNamesSet.add(name);
          }
        }
      }
    }

    if (tagNamesSet.size === 0) return;

    const existingTags = await manager.find(Tag, {
      where: { userId },
    });

    const existingByName = new Map<string, Tag>();
    for (const tag of existingTags) {
      existingByName.set(tag.name.toLowerCase(), tag);
    }

    for (const name of tagNamesSet) {
      const key = name.toLowerCase();
      const existing = existingByName.get(key);
      if (existing) {
        tagMap.set(key, existing.id);
      } else {
        const newTag = manager.create(Tag, { userId, name });
        const saved = await manager.save(newTag);
        tagMap.set(key, saved.id);
        existingByName.set(key, saved);
      }
    }
  }

  // --- OFX ---

  async parseOfxFile(
    userId: string,
    content: string,
  ): Promise<ParsedOfxResponseDto> {
    const validation = validateOfxContent(content);
    if (!validation.valid) {
      throw new BadRequestException(validation.error);
    }

    const file = parseOfxStatements(content);
    return {
      ...this.buildParsedResponse(summarizeOfxFile(file)),
      statements: file.statements.map(({ source, result }, statementIndex) => ({
        ...this.buildParsedResponse(result),
        statementIndex,
        institution: source.institution,
        accountMasked: maskAccountNumber(source.accountNumber),
        sourceKey: this.sourceAccounts.sourceKey(userId, source),
        currencyCode: source.currencyCode,
      })),
      investmentStatements: file.investmentStatements,
      rememberedSources: await this.sourceAccounts.list(userId),
    };
  }

  async importOfxFile(
    userId: string,
    dto: ImportOfxDto,
  ): Promise<ImportResultDto> {
    const { source, result } = this.ofxStatementForImport(dto);
    // The figures are read at the storage scale; the processor refuses any
    // that carry more places than the destination account's currency does.
    return this.importParsedTransactions(
      userId,
      result,
      dto.accountId,
      dto.categoryMappings,
      dto.accountMappings,
      [],
      dto.dateFormat as DateFormat,
      dto,
      {
        beforeWrite: async (manager) => {
          const destination = await this.lockDestination(
            manager,
            userId,
            dto.accountId,
          );
          await this.sourceAccounts.assertDestination(
            manager,
            userId,
            destination.account,
            source,
            dto,
          );
          return destination;
        },
        afterWrite: async (manager, importResult) => {
          // A statement none of whose rows could be read or written is no
          // confirmation that it belongs here; one whose rows are already in
          // the account is. Unreadable rows are the only others skipped.
          const unreadable =
            (result.unreadableDateRows?.length ?? 0) +
            (result.unreadableAmountRows?.length ?? 0);
          const inAccount =
            importResult.imported +
            (importResult.scheduledPosted ?? 0) +
            importResult.skipped -
            unreadable;
          if (dto.rememberAccount !== true || inAccount <= 0) return;
          await this.sourceAccounts.remember(
            manager,
            userId,
            dto.accountId,
            source,
          );
        },
      },
    );
  }

  /** The possible duplicates an import of this OFX file would find; writes nothing. */
  async findOfxDuplicates(
    userId: string,
    dto: ImportOfxDto,
  ): Promise<ImportDuplicatesResponseDto> {
    return this.findFileDuplicates(
      userId,
      this.ofxStatementForImport(dto).result,
      dto.accountId,
      dto,
    );
  }

  /**
   * The one statement a request imports. A file of several is refused unless
   * the request says which: they are different accounts, and merging them would
   * put one account's rows in another's.
   */
  private ofxStatementForImport(dto: ImportOfxDto): OfxStatement {
    const validation = validateOfxContent(dto.content);
    if (!validation.valid) {
      throw new BadRequestException(validation.error);
    }
    const { statements } = parseOfxStatements(dto.content);
    // A null is a client's unset field: it names no statement either.
    const statementIndex = dto.statementIndex ?? null;
    if (statementIndex === null && statements.length > 1) {
      throw new BadRequestException(
        tr(
          "errors.import.statementIndexRequired",
          `The file holds ${statements.length} statements. Import them one at a time, naming each with statementIndex.`,
          { count: statements.length },
        ),
      );
    }
    const statement = statements[statementIndex ?? 0];
    if (statement === undefined) {
      throw new BadRequestException(
        tr(
          "errors.import.statementNotFound",
          "The file has no statement at that statementIndex.",
        ),
      );
    }
    return statement;
  }

  /** The remembered account of a bank account's statements, forgotten. */
  async forgetSourceAccount(userId: string, id: string): Promise<void> {
    await this.sourceAccounts.forget(userId, id);
  }

  // --- CSV ---

  async parseCsvHeaders(
    userId: string,
    content: string,
    delimiter?: string,
  ): Promise<CsvHeadersResponseDto> {
    const validation = validateCsvContent(content);
    if (!validation.valid) {
      throw new BadRequestException(validation.error);
    }

    return parseCsvHeadersFn(content, delimiter);
  }

  async parseCsvFile(
    userId: string,
    content: string,
    columnMapping: CsvColumnMappingConfig,
    transferRules?: CsvTransferRule[],
  ): Promise<ParsedQifResponseDto> {
    const validation = validateCsvContent(content);
    if (!validation.valid) {
      throw new BadRequestException(validation.error);
    }

    const result = parseCsv(content, columnMapping, transferRules);
    return this.buildParsedResponse(result);
  }

  async importCsvFile(
    userId: string,
    dto: ImportCsvDto,
  ): Promise<ImportResultDto> {
    return this.importParsedTransactions(
      userId,
      this.parseCsvForImport(dto),
      dto.accountId,
      dto.categoryMappings,
      dto.accountMappings,
      dto.securityMappings || [],
      dto.dateFormat as DateFormat,
      dto,
    );
  }

  /** The possible duplicates an import of this CSV file would find; writes nothing. */
  async findCsvDuplicates(
    userId: string,
    dto: ImportCsvDto,
  ): Promise<ImportDuplicatesResponseDto> {
    return this.findFileDuplicates(
      userId,
      this.parseCsvForImport(dto),
      dto.accountId,
      dto,
    );
  }

  private parseCsvForImport(dto: ImportCsvDto): QifParseResult {
    const validation = validateCsvContent(dto.content);
    if (!validation.valid) {
      throw new BadRequestException(validation.error);
    }

    const csvConfig: CsvColumnMappingConfig = {
      date: dto.columnMapping.date,
      amount: dto.columnMapping.amount,
      debit: dto.columnMapping.debit,
      credit: dto.columnMapping.credit,
      payee: dto.columnMapping.payee,
      category: dto.columnMapping.category,
      subcategory: dto.columnMapping.subcategory,
      memo: dto.columnMapping.memo,
      referenceNumber: dto.columnMapping.referenceNumber,
      tags: dto.columnMapping.tags,
      reconciliationStatus: dto.columnMapping.reconciliationStatus,
      dateFormat: dto.columnMapping.dateFormat as DateFormat,
      reverseSign: dto.columnMapping.reverseSign,
      hasHeader: dto.columnMapping.hasHeader,
      delimiter: dto.columnMapping.delimiter,
      amountTypeColumn: dto.columnMapping.amountTypeColumn,
      incomeValues: dto.columnMapping.incomeValues,
      expenseValues: dto.columnMapping.expenseValues,
      transferOutValues: dto.columnMapping.transferOutValues,
      transferInValues: dto.columnMapping.transferInValues,
      transferAccountColumn: dto.columnMapping.transferAccountColumn,
      investmentMode: dto.columnMapping.investmentMode,
      actionColumn: dto.columnMapping.actionColumn,
      securityColumn: dto.columnMapping.securityColumn,
      quantityColumn: dto.columnMapping.quantityColumn,
      priceColumn: dto.columnMapping.priceColumn,
      commissionColumn: dto.columnMapping.commissionColumn,
      taxColumn: dto.columnMapping.taxColumn,
      actionKeywords: dto.columnMapping.actionKeywords,
    };

    const transferRules: CsvTransferRule[] | undefined = dto.transferRules?.map(
      (r) => ({
        type: r.type,
        pattern: r.pattern,
        accountName: r.accountName,
      }),
    );

    return parseCsv(dto.content, csvConfig, transferRules);
  }

  /**
   * The possible duplicates of a parsed file in its destination account
   * (docs/specs/import-duplicate-review.md section 5), paired by the functions
   * the import uses inside its transaction. Read-only. An investment file, or a
   * brokerage account, has none: its rows are not compared.
   */
  private async findFileDuplicates(
    userId: string,
    result: QifParseResult,
    accountId: string,
    {
      categoryMappings,
      accountMappings,
    }: Pick<ImportQifDto, "categoryMappings" | "accountMappings">,
  ): Promise<ImportDuplicatesResponseDto> {
    const checked = await withScopedDb(this.dataSource, async (manager) => {
      const account = await manager.getRepository(Account).findOne({
        where: { id: accountId, userId },
      });
      if (!account) {
        throw new NotFoundException(
          tr("errors.import.accountNotFound", "Account not found"),
        );
      }
      const answer = { account, moneyDecimals: 0, rows: [], comparable: [] };
      if (
        result.accountType === "INVESTMENT" ||
        account.accountSubType === AccountSubType.INVESTMENT_BROKERAGE
      ) {
        return answer;
      }
      const decimals = await loadMoneyDecimals(manager, account.currencyCode);
      const held = await loadHeldExternalIds(
        manager,
        accountId,
        result.transactions,
      );
      const pairs = await pairFileRows(
        manager,
        userId,
        account,
        result.transactions,
        held,
        { accountMappings: accountMappings ?? [], categoryMappings },
      );
      return {
        account,
        moneyDecimals: decimals,
        rows: fileDuplicateRows(result.transactions, pairs, decimals),
        comparable: await scheduledMatchCandidates(manager, userId, {
          accountId,
          accountType: account.accountType,
          rows: result.transactions,
          heldExternalIds: held,
          accountMappings: accountMappings ?? [],
          categoryMappings,
          pairs,
        }),
      };
    });
    const { account, moneyDecimals, rows, comparable } = checked;
    // Outside the read above: pricing an occurrence can fetch a rate.
    const scheduled = await this.scheduledMatches.review(
      userId,
      { id: account.id, currencyCode: account.currencyCode, moneyDecimals },
      result.transactions,
      comparable,
    );
    // A possible duplicate listed as a scheduled match is listed only there
    // (docs/specs/import-scheduled-match.md section 3).
    const matched = new Set(scheduled.scheduledMatches.map(({ row }) => row));
    return {
      accountId,
      currencyCode: account.currencyCode,
      rows: rows.filter(({ row }) => !matched.has(row)),
      ...scheduled,
    };
  }

  /**
   * The confirmed scheduled transactions of an import, held to the matches a
   * check would list now (docs/specs/import-scheduled-match.md section 5), and
   * which possible duplicates those matches take.
   * Before the import's transaction: see `ImportScheduledMatchService.plan`.
   */
  private async planScheduledPosts(
    userId: string,
    { account, moneyDecimals }: ImportDestination,
    rows: QifParseResult["transactions"],
    mappings: Pick<ScheduledMatchFile, "accountMappings" | "categoryMappings">,
    posts: readonly ImportScheduledPostDto[],
  ): Promise<ScheduledPostPlans> {
    const comparable = await withScopedDb(this.dataSource, async (manager) => {
      const held = await loadHeldExternalIds(manager, account.id, rows);
      const pairs = await pairFileRows(
        manager,
        userId,
        account,
        rows,
        held,
        mappings,
      );
      // With nothing confirmed and no possible duplicate, no schedule can
      // change what the import does.
      if (posts.length === 0 && pairs.size === 0) return null;
      return scheduledMatchCandidates(manager, userId, {
        ...mappings,
        accountId: account.id,
        accountType: account.accountType,
        rows,
        heldExternalIds: held,
        pairs,
      });
    });
    if (comparable === null) return NO_SCHEDULED_POSTS;
    return this.scheduledMatches.plan(
      userId,
      { id: account.id, currencyCode: account.currencyCode, moneyDecimals },
      rows,
      comparable,
      posts,
    );
  }

  // --- Column Mapping CRUD ---

  async getColumnMappings(userId: string): Promise<ColumnMappingResponseDto[]> {
    const mappings = await withScopedDb(this.dataSource, (manager) =>
      manager.getRepository(ImportColumnMapping).find({
        where: { userId },
        order: { name: "ASC" },
      }),
    );
    return mappings.map((m) => ({
      id: m.id,
      name: m.name,
      columnMappings: m.columnMappings,
      transferRules: m.transferRules,
      createdAt: m.createdAt,
      updatedAt: m.updatedAt,
    }));
  }

  async createColumnMapping(
    userId: string,
    dto: CreateColumnMappingDto,
  ): Promise<ColumnMappingResponseDto> {
    // Upsert by name: read and write in one transaction so two concurrent
    // saves of the same name cannot both take the insert branch.
    const saved = await withScopedDb(this.dataSource, async (manager) => {
      const repo = manager.getRepository(ImportColumnMapping);
      const existing = await repo.findOne({
        where: { userId, name: dto.name },
      });
      if (existing) {
        existing.columnMappings = dto.columnMappings as unknown as Record<
          string,
          unknown
        >;
        existing.transferRules = (dto.transferRules || []) as unknown as Record<
          string,
          unknown
        >[];
        return repo.save(existing);
      }

      const mapping = repo.create({
        userId,
        name: dto.name,
        columnMappings: dto.columnMappings as unknown as Record<
          string,
          unknown
        >,
        transferRules: (dto.transferRules || []) as unknown as Record<
          string,
          unknown
        >[],
      });
      return repo.save(mapping);
    });
    return {
      id: saved.id,
      name: saved.name,
      columnMappings: saved.columnMappings,
      transferRules: saved.transferRules,
      createdAt: saved.createdAt,
      updatedAt: saved.updatedAt,
    };
  }

  async updateColumnMapping(
    userId: string,
    id: string,
    dto: UpdateColumnMappingDto,
  ): Promise<ColumnMappingResponseDto> {
    // The load, the duplicate-name check and the save are one read-modify-write.
    const saved = await withScopedDb(this.dataSource, async (manager) => {
      const repo = manager.getRepository(ImportColumnMapping);
      const mapping = await repo.findOne({
        where: { id, userId },
      });
      if (!mapping) {
        throw new NotFoundException(
          tr("errors.import.columnMappingNotFound", "Column mapping not found"),
        );
      }

      if (dto.name !== undefined && dto.name !== mapping.name) {
        const duplicate = await repo.findOne({
          where: { userId, name: dto.name },
        });
        if (duplicate) {
          throw new ConflictException(
            tr(
              "errors.import.columnMappingDuplicate",
              `A column mapping named "${dto.name}" already exists`,
              { name: dto.name },
            ),
          );
        }
        mapping.name = dto.name;
      }

      if (dto.columnMappings !== undefined) {
        mapping.columnMappings = dto.columnMappings as unknown as Record<
          string,
          unknown
        >;
      }
      if (dto.transferRules !== undefined) {
        mapping.transferRules = dto.transferRules as unknown as Record<
          string,
          unknown
        >[];
      }

      return repo.save(mapping);
    });
    return {
      id: saved.id,
      name: saved.name,
      columnMappings: saved.columnMappings,
      transferRules: saved.transferRules,
      createdAt: saved.createdAt,
      updatedAt: saved.updatedAt,
    };
  }

  async deleteColumnMapping(userId: string, id: string): Promise<void> {
    await withScopedDb(this.dataSource, async (manager) => {
      const repo = manager.getRepository(ImportColumnMapping);
      const mapping = await repo.findOne({
        where: { id, userId },
      });
      if (!mapping) {
        throw new NotFoundException(
          tr("errors.import.columnMappingNotFound", "Column mapping not found"),
        );
      }
      await repo.remove(mapping);
    });
  }

  // --- Shared Import Pipeline ---

  private buildParsedResponse(result: QifParseResult): ParsedQifResponseDto {
    let startDate = "";
    let endDate = "";
    if (result.transactions.length > 0) {
      const dates = result.transactions
        .map((t) => t.date)
        .filter((d) => d)
        .sort();
      startDate = dates[0] || "";
      endDate = dates[dates.length - 1] || "";
    }

    return {
      accountType: result.accountType,
      accountName: result.accountName,
      transactionCount: result.transactions.length,
      categories: result.categories,
      transferAccounts: result.transferAccounts,
      securities: result.securities,
      dateRange: {
        start: startDate,
        end: endDate,
      },
      detectedDateFormat: result.detectedDateFormat,
      ...(result.dateFormatConclusive !== undefined
        ? { dateFormatConclusive: result.dateFormatConclusive }
        : {}),
      sampleDates: result.sampleDates,
      openingBalance: result.openingBalance,
      openingBalanceDate: result.openingBalanceDate,
      investmentSummary: result.investmentSummary,
      ...(result.unreadableDateRows
        ? {
            unreadableDates: {
              count: result.unreadableDateRows.length,
              rows: result.unreadableDateRows
                .slice(0, SKIPPED_ROWS_LIMIT)
                .map(({ rowNumber, rawDate }) => ({ rowNumber, rawDate })),
            },
          }
        : {}),
      ...(result.unreadableAmountRows
        ? {
            unreadableAmounts: {
              count: result.unreadableAmountRows.length,
              rows: result.unreadableAmountRows
                .slice(0, SKIPPED_ROWS_LIMIT)
                .map(({ rowNumber, rawAmount, field }) => ({
                  rowNumber,
                  rawAmount,
                  ...(field !== undefined ? { field } : {}),
                })),
            },
          }
        : {}),
    };
  }

  /** The user's account and its precision, or null when it is not theirs. */
  private async readDestination(
    manager: EntityManager,
    userId: string,
    accountId: string,
  ): Promise<ImportDestination | null> {
    const account = await manager.getRepository(Account).findOne({
      where: { id: accountId, userId },
    });
    if (!account) return null;
    return {
      account,
      moneyDecimals: await loadMoneyDecimals(manager, account.currencyCode),
    };
  }

  /**
   * The destination row-locked and read again under the lock, so what is
   * checked about it still holds when the rows are written: the first read is
   * a transaction of its own, and an account without transactions may change
   * currency after it. Accounts come before transactions and after the
   * advisory locks (docs/concurrency-and-idempotency.md section 5).
   */
  private async lockDestination(
    manager: EntityManager,
    userId: string,
    accountId: string,
  ): Promise<ImportDestination> {
    const locked = await lockAccountRow(manager, accountId, userId);
    const destination =
      locked && (await this.readDestination(manager, userId, accountId));
    if (!destination) {
      throw new ImportDestinationMissingException(
        tr("errors.import.accountNotFound", "Account not found"),
      );
    }
    if (destination.account.isClosed) {
      throw new ImportSourceRefusedException(closedAccountError().message);
    }
    return destination;
  }

  private async importParsedTransactions(
    userId: string,
    result: QifParseResult,
    accountId: string,
    categoryMappings: CategoryMappingDto[],
    accountMappings: AccountMappingDto[],
    securityMappings?: SecurityMappingDto[],
    _dateFormat?: DateFormat,
    {
      duplicateDecisions = [],
      scheduledPosts = [],
    }: {
      duplicateDecisions?: readonly ImportDuplicateDecisionDto[];
      scheduledPosts?: readonly ImportScheduledPostDto[];
    } = {},
    hooks: ImportTransactionHooks = {},
  ): Promise<ImportResultDto> {
    // The account currency's money precision is read with the account; the
    // processors refuse a file amount that carries more places than it.
    const firstRead = await withScopedDb(this.dataSource, (manager) =>
      this.readDestination(manager, userId, accountId),
    );
    if (!firstRead) {
      throw new NotFoundException(
        tr("errors.import.accountNotFound", "Account not found"),
      );
    }
    const { account } = firstRead;
    if (account.isClosed) throw closedAccountError();

    // Validate file type matches destination account type
    const isInvestment = result.accountType === "INVESTMENT";
    const isAccountBrokerage =
      account.accountSubType === AccountSubType.INVESTMENT_BROKERAGE;

    if (isInvestment && !isAccountBrokerage) {
      throw new BadRequestException(
        tr(
          "errors.import.investmentFileNeedsBrokerageAccount",
          "This file contains investment transactions but the selected account is not an investment brokerage account. " +
            "Please select a brokerage account for this import.",
        ),
      );
    }

    if (!isInvestment && isAccountBrokerage) {
      throw new BadRequestException(
        tr(
          "errors.import.regularFileNeedsCashAccount",
          "This file contains regular banking transactions but the selected account is an investment brokerage account. " +
            "Please select a cash account (including investment cash accounts) for this import.",
        ),
      );
    }

    // Build mapping lookups
    const {
      categoryMap,
      categoriesToCreate,
      loanCategoryMap,
      loanAccountsToCreate,
    } = this.buildCategoryMappings(categoryMappings);
    const { accountMap, accountsToCreate } =
      this.buildAccountMappings(accountMappings);
    const { securityMap, securitiesToCreate } =
      this.buildSecurityMappings(securityMappings);

    // Validate mapped entity IDs belong to user
    await this.validateMappedEntities(
      userId,
      accountMap,
      loanCategoryMap,
      categoryMap,
      securityMap,
    );

    // An investment file's rows are neither compared nor matched.
    const scheduledPlans = isInvestment
      ? NO_SCHEDULED_POSTS
      : await this.planScheduledPosts(
          userId,
          firstRead,
          result.transactions,
          { accountMappings: accountMappings ?? [], categoryMappings },
          scheduledPosts,
        );
    const postedAfterCommit = newPostAfterCommit();

    const affectedAccountIds = new Set<string>();
    affectedAccountIds.add(accountId);
    const settledScheduleIds = new Set<string>();
    const importStartTime = new Date();
    // What a "delete mine and import" deletion moved, dispatched after the
    // commit rather than inside the import's transaction.
    const deferredRecompute = {
      accountIds: new Set<string>(),
      securityIds: new Set<string>(),
    };

    const importResult: ImportResultDto = {
      imported: 0,
      skipped: 0,
      skippedRows: [],
      errors: 0,
      errorMessages: [],
      categoriesCreated: 0,
      accountsCreated: 0,
      payeesCreated: 0,
      securitiesCreated: 0,
      createdMappings: {
        categories: {},
        accounts: {},
        loans: {},
        securities: {},
      },
    };

    // The parse already left these rows out; the result names them in file
    // order, so the first SKIPPED_ROWS_LIMIT listed are the file's first.
    const leftOutRows = [
      ...(result.unreadableDateRows ?? []).map((row) => ({
        row: {
          date: "",
          amount: row.amount,
          payee: row.payee,
          rowNumber: row.rowNumber,
          rawDate: row.rawDate,
          ...(row.rawAmount !== undefined ? { rawAmount: row.rawAmount } : {}),
        },
        reason: row.isTransfer
          ? ("unreadableDateTransfer" as const)
          : ("unreadableDate" as const),
      })),
      ...(result.unreadableAmountRows ?? []).map((row) => ({
        row: {
          date: row.date,
          amount: 0,
          payee: row.payee,
          rowNumber: row.rowNumber,
          rawAmount: row.rawAmount,
          field: row.field,
        },
        reason: row.isTransfer
          ? ("unreadableAmountTransfer" as const)
          : ("unreadableAmount" as const),
      })),
      ...(result.rejectedInvestmentRows ?? []).map((row) => ({
        row: {
          date: row.date,
          amount: row.amount,
          payee: row.payee,
          rowNumber: row.rowNumber,
        },
        reason: row.reason,
      })),
    ].sort((a, b) => a.row.rowNumber - b.row.rowNumber);
    for (const { row, reason } of leftOutRows) {
      recordSkippedRow(importResult, row, reason, account.currencyCode);
    }

    // One transaction for the whole import, exactly as the former QueryRunner
    // block was: per-transaction SAVEPOINTs inside it let a single bad row roll
    // back without discarding the rest of the file.
    try {
      await withScopedDb(this.dataSource, async (manager) => {
        // First locks of the transaction: advisory before row locks, the
        // holdings scope before the category owner's
        // (`docs/specs/investment-charges.md` section 7.5). The shared
        // category lock holds a type change off every category the rows take.
        await this.lockImportedHoldingScopes(manager, userId);
        await lockCategoryOwnerShared(manager, userId);
        // The schedules to post, before the account rows, as `post` locks them.
        await this.scheduledMatches.lockAndVerify(
          manager,
          userId,
          scheduledPlans,
        );
        const { account, moneyDecimals } =
          (await hooks.beforeWrite?.(manager)) ?? firstRead;

        const ctx: ImportContext = {
          manager,
          userId,
          accountId,
          account,
          moneyDecimals,
          categoryMap,
          accountMap,
          loanCategoryMap,
          securityMap,
          tagMap: new Map<string, string>(),
          importStartTime,
          dateCounters: new Map<string, number>(),
          affectedAccountIds,
          settledScheduleIds,
          importResult,
          transferDupCounts: new Map<string, number>(),
          // One lookup for every bank id the file carries, not one per row.
          heldExternalIds: isInvestment
            ? new Map()
            : await loadHeldExternalIds(
                manager,
                accountId,
                result.transactions,
              ),
          // The user's import-trigger rules, once for the whole file (design
          // 6.3). An investment file has no regular rows to evaluate.
          importRules: isInvestment
            ? []
            : await this.rulesApplier.loadRulesFor(manager, userId, "import"),
        };

        // The possible duplicates and what the person decided about them
        // (docs/specs/import-duplicate-review.md section 5), before the first
        // write: a decision about a pair that is not the one checked refuses
        // the whole import here. An investment file's rows are not compared.
        const duplicatePlans = isInvestment
          ? new Map<number, FileDuplicatePlan>()
          : await planFileDuplicates(
              manager,
              userId,
              account,
              result.transactions,
              ctx.heldExternalIds,
              duplicateDecisions,
              { accountMappings: accountMappings ?? [], categoryMappings },
              scheduledPlans.takenFromDuplicates,
            );
        if (scheduledPlans.byRow.size > 0) {
          const candidates = await scheduledMatchCandidates(manager, userId, {
            accountId,
            accountType: account.accountType,
            rows: result.transactions,
            heldExternalIds: ctx.heldExternalIds,
            accountMappings: accountMappings ?? [],
            categoryMappings,
            pairs: new Map(
              [...duplicatePlans].map(([row, plan]) => [row, plan.existing]),
            ),
          });
          const free = new Set(candidates.map(({ row }) => row));
          // A confirmed row that is a possible duplicate now is not posted.
          if (
            [...scheduledPlans.byRow.keys()].some(
              (row) => !free.has(row) || duplicatePlans.has(row),
            )
          ) {
            throw scheduledMatchesChanged();
          }
        }

        // Create new entities
        await this.entityCreator.createCategories(
          manager,
          userId,
          categoriesToCreate,
          categoryMap,
          importResult,
        );
        await this.entityCreator.createAccounts(
          manager,
          userId,
          accountsToCreate,
          accountMap,
          account,
          importResult,
        );
        await this.entityCreator.createLoanAccounts(
          manager,
          userId,
          loanAccountsToCreate,
          loanCategoryMap,
          account,
          importResult,
        );
        await this.entityCreator.createSecurities(
          manager,
          userId,
          securitiesToCreate,
          securityMap,
          account,
          importResult,
        );

        // Every account a row can name is in `accountMap` by now.
        if (isInvestment) {
          ctx.investmentTransfers = indexInvestmentTransfers(
            [
              {
                cashAccountId: account.linkedAccountId ?? accountId,
                rows: result.transactions,
              },
            ],
            accountMap,
          );
        }

        // Create or resolve tags from QIF data
        await this.resolveImportTags(manager, userId, result, ctx.tagMap);

        // Apply opening balance
        if (result.openingBalance !== null) {
          assertImportAmountPrecision(
            ctx,
            result.openingBalance,
            "opening balance",
          );
          affectedAccountIds.add(
            await this.entityCreator.applyOpeningBalance(
              manager,
              accountId,
              account,
              result.openingBalance,
            ),
          );
        }

        // Import transactions oldest first, and within a date in file order,
        // so a rule that settles loan installments folds forward through time
        // (INV-RULE-005). `txIndex` stays the row's place in the file, which
        // the messages name.
        const totalTransactions = result.transactions.length;
        // Schedules with a posting that failed: the later ones wait for it.
        const heldUpSchedules = new Set<string>();
        for (const { row: qifTx, position: txIndex } of orderByDateStable(
          result.transactions,
          (row) => row.date,
        )) {
          try {
            const savepointName = `tx_import_${txIndex}`;
            await manager.query(`SAVEPOINT ${savepointName}`);
            const counters = snapshotRowCounters(importResult);
            // `txIndex` is 1-based; the decisions name 0-based positions.
            const duplicate = duplicatePlans.get(txIndex - 1);
            const scheduledPost = scheduledPlans.byRow.get(txIndex - 1);
            // A replace frees the deleted row's bank id in the map; a rolled
            // back row puts the delete back, so it puts the id back too.
            const replacedKey =
              duplicate?.action === "replace"
                ? duplicate.existing.externalId
                : null;
            const replacedHolder =
              replacedKey === null
                ? undefined
                : ctx.heldExternalIds.get(replacedKey);
            try {
              if (isInvestment) {
                await this.investmentProcessor.processTransaction(ctx, qifTx);
              } else if (scheduledPost !== undefined) {
                assertEarlierPosted(heldUpSchedules, scheduledPost);
                await this.postScheduledRow(
                  ctx,
                  scheduledPost,
                  qifTx,
                  postedAfterCommit,
                );
              } else if (
                duplicate === undefined ||
                (await this.applyDuplicatePlan(
                  ctx,
                  duplicate,
                  qifTx,
                  deferredRecompute,
                ))
              ) {
                ctx.supersedes =
                  duplicate?.action === "replace"
                    ? duplicate.existing.id
                    : undefined;
                try {
                  await this.regularProcessor.processTransaction(ctx, qifTx);
                } finally {
                  ctx.supersedes = undefined;
                  ctx.supersededDeliveries = undefined;
                  ctx.supersededSharedLink = undefined;
                }
                if (duplicate?.action === "replace") {
                  importResult.duplicatesReplaced =
                    (importResult.duplicatesReplaced ?? 0) + 1;
                }
              }
              await manager.query(`RELEASE SAVEPOINT ${savepointName}`);
            } catch (error) {
              await manager.query(`ROLLBACK TO SAVEPOINT ${savepointName}`);
              // The payee the row created and the rule change it counted were
              // rolled back with it, so their counters go back too.
              restoreRowCounters(importResult, counters);
              if (scheduledPost !== undefined) {
                heldUpSchedules.add(
                  scheduledPost.occurrence.scheduledTransactionId,
                );
              }
              if (replacedKey !== null && replacedHolder !== undefined) {
                ctx.heldExternalIds.set(replacedKey, replacedHolder);
              }
              if (isExternalIdConflict(error)) {
                // Another writer committed a row holding this row's bank id
                // after the processor's lookup missed it; the unique index
                // refused this insert, so the row is already in the account.
                recordSkippedRow(
                  importResult,
                  qifTx,
                  "alreadyImported",
                  account.currencyCode,
                );
              } else {
                importResult.errors++;
                importResult.errorMessages.push(
                  `Error importing transaction ${txIndex}/${totalTransactions} on ${qifTx.date}: ${error.message}`,
                );
                this.logger.warn(
                  `Error importing transaction ${txIndex}/${totalTransactions}: ${error.message}`,
                );
              }
            }
          } catch (savepointError) {
            importResult.errors++;
            importResult.errorMessages.push(
              `Error importing transaction ${txIndex}/${totalTransactions} on ${qifTx.date}: ${savepointError.message}`,
            );
            this.logger.warn(
              `Savepoint error for transaction ${txIndex}/${totalTransactions}: ${savepointError.message}`,
            );
          }
        }

        // See the multi-account import: checked once, after the whole file.
        await ctx.bond?.guard.verify();

        await this.rebuildImportedHoldings(manager, userId, affectedAccountIds);
        await hooks.afterWrite?.(manager, importResult);
      });
    } catch (error) {
      // A refused destination or set of duplicate decisions wrote nothing: it
      // is the answer.
      if (
        error instanceof ImportSourceRefusedException ||
        error instanceof ImportDestinationMissingException ||
        error instanceof ImportDuplicatesChangedException ||
        error instanceof ImportDuplicateDecisionRefusedException
      ) {
        throw error;
      }
      this.logger.error(
        `Import failed after ${importResult.imported} transactions`,
        error.stack,
      );
      throw new BadRequestException(
        tr(
          "errors.import.importFailed",
          `Import failed after ${importResult.imported} transactions: ${error.message}`,
          { imported: importResult.imported, message: error.message },
        ),
      );
    }

    // What each posted occurrence left for after the commit (INV-CACHE-001):
    // its accounts and settled schedules join the import's, and its own steps
    // (history entry, next installment, estimate) run now.
    for (const affected of postedAfterCommit.accountIds) {
      affectedAccountIds.add(affected);
    }
    for (const scheduleId of postedAfterCommit.settledScheduleIds) {
      settledScheduleIds.add(scheduleId);
    }
    for (const securityId of postedAfterCommit.securityIds) {
      deferredRecompute.securityIds.add(securityId);
    }
    for (const step of postedAfterCommit.steps.values()) await step();

    // A replaced transaction's deletion moved these; their balances and net
    // worth are recomputed with the rest, and its securities' bond prices here.
    for (const affected of deferredRecompute.accountIds) {
      affectedAccountIds.add(affected);
    }
    if (deferredRecompute.securityIds.size > 0) {
      await this.transactionsService.dispatchDeferredRecompute(userId, {
        accountIds: new Set(),
        securityIds: deferredRecompute.securityIds,
      });
    }

    // Post-import processing
    // The processor adds every security it auto-creates to `securityMap`, so
    // after the rows are written it names every security this file touched.
    await this.postImportProcessing(
      userId,
      isInvestment,
      affectedAccountIds,
      settledScheduleIds,
      mappedSecurityIds(securityMap),
    );

    // Detect loan/mortgage accounts needing payment setup
    importResult.loanAccountsNeedingSetup =
      await this.findLoanAccountsNeedingSetup(userId, affectedAccountIds);

    return importResult;
  }

  /**
   * What a paired row does (docs/specs/import-duplicate-review.md section 3),
   * inside the row's savepoint. True when the row is then written as new:
   * "import" and "replace" (after the existing transaction is deleted through
   * the one delete path); false when the row is done: merged into the
   * existing transaction, or kept (decided, or nobody decided) and listed
   * among the skipped rows.
   */
  private async applyDuplicatePlan(
    ctx: ImportContext,
    plan: FileDuplicatePlan,
    qifTx: QifParseResult["transactions"][number],
    deferredRecompute: { accountIds: Set<string>; securityIds: Set<string> },
  ): Promise<boolean> {
    switch (plan.action) {
      case "import":
        return true;
      case "replace":
        // An import records no history entry per row, so neither does the
        // delete; what it moved is dispatched after the commit. Its tracked
        // deliveries and its link to a shared expense are read under the
        // delete's row lock, and the processor carries them to the row
        // replacing it (`delivery-carry-over.ts`, `holdSharedLinkOf`).
        ctx.supersededDeliveries = undefined;
        ctx.supersededSharedLink = undefined;
        await this.transactionsService.remove(ctx.userId, plan.existing.id, {
          recordHistory: false,
          deferDerivedRecompute: deferredRecompute,
          beforeWrite: async (m) => {
            ctx.supersededDeliveries = await holdDeliveriesOf(
              m,
              ctx.userId,
              plan.existing.id,
            );
            ctx.supersededSharedLink =
              (await holdSharedLinkOf(m, ctx.userId, plan.existing.id)) ??
              undefined;
          },
        });
        // The deleted row no longer holds its bank id, so the row replacing
        // it may take that id (the processor looks it up here).
        if (plan.existing.externalId !== null) {
          ctx.heldExternalIds.delete(plan.existing.externalId);
        }
        return true;
      case "merge":
        await mergeFileRow(
          ctx.manager,
          ctx.userId,
          plan.existing,
          qifTx,
          ctx.heldExternalIds,
        );
        ctx.importResult.duplicatesMerged =
          (ctx.importResult.duplicatesMerged ?? 0) + 1;
        return false;
      case "keep":
      case null:
        recordSkippedRow(
          ctx.importResult,
          qifTx,
          plan.action === "keep" ? "keptExisting" : "possibleDuplicate",
          ctx.account.currencyCode,
        );
        return false;
    }
  }

  /**
   * Post the scheduled occurrence the person confirmed, in the row's place
   * and its savepoint. What it leaves for after the commit joins the import's
   * only once it has succeeded, so a rolled back row leaves nothing.
   */
  private async postScheduledRow(
    ctx: ImportContext,
    plan: ScheduledPostPlan,
    qifTx: QifParseResult["transactions"][number],
    importAfterCommit: PostAfterCommit,
  ): Promise<void> {
    const left = await this.scheduledMatches.post(ctx, plan, qifTx);
    for (const id of left.accountIds) importAfterCommit.accountIds.add(id);
    for (const id of left.securityIds) importAfterCommit.securityIds.add(id);
    for (const id of left.settledScheduleIds) {
      importAfterCommit.settledScheduleIds.add(id);
    }
    for (const [key, step] of left.steps) {
      importAfterCommit.steps.set(key, step);
    }
    ctx.importResult.scheduledPosted =
      (ctx.importResult.scheduledPosted ?? 0) + 1;
  }

  private buildCategoryMappings(mappings: CategoryMappingDto[]): {
    categoryMap: Map<string, string | null>;
    categoriesToCreate: CategoryMappingDto[];
    loanCategoryMap: Map<string, string>;
    loanAccountsToCreate: CategoryMappingDto[];
  } {
    const categoryMap = new Map<string, string | null>();
    const categoriesToCreate: CategoryMappingDto[] = [];
    const loanCategoryMap = new Map<string, string>();
    const loanAccountsToCreate: CategoryMappingDto[] = [];

    for (const mapping of mappings) {
      if (mapping.isLoanCategory) {
        if (mapping.loanAccountId) {
          loanCategoryMap.set(mapping.originalName, mapping.loanAccountId);
        } else if (mapping.createNewLoan) {
          loanAccountsToCreate.push(mapping);
        }
      } else if (mapping.categoryId) {
        categoryMap.set(mapping.originalName, mapping.categoryId);
      } else if (mapping.createNew) {
        categoriesToCreate.push(mapping);
      } else {
        categoryMap.set(mapping.originalName, null);
      }
    }

    return {
      categoryMap,
      categoriesToCreate,
      loanCategoryMap,
      loanAccountsToCreate,
    };
  }

  private buildAccountMappings(mappings: AccountMappingDto[]): {
    accountMap: Map<string, string | null>;
    accountsToCreate: AccountMappingDto[];
  } {
    const accountMap = new Map<string, string | null>();
    const accountsToCreate: AccountMappingDto[] = [];

    for (const mapping of mappings) {
      if (mapping.accountId) {
        accountMap.set(mapping.originalName, mapping.accountId);
      } else if (mapping.createNew) {
        accountsToCreate.push(mapping);
      } else {
        accountMap.set(mapping.originalName, null);
      }
    }

    return { accountMap, accountsToCreate };
  }

  private buildSecurityMappings(mappings?: SecurityMappingDto[]): {
    securityMap: Map<string, string | null>;
    securitiesToCreate: SecurityMappingDto[];
  } {
    const securityMap = new Map<string, string | null>();
    const securitiesToCreate: SecurityMappingDto[] = [];

    if (mappings) {
      for (const mapping of mappings) {
        if (mapping.securityId) {
          securityMap.set(mapping.originalName, mapping.securityId);
        } else if (mapping.createNew) {
          securitiesToCreate.push(mapping);
        } else {
          securityMap.set(mapping.originalName, null);
        }
      }
    }

    return { securityMap, securitiesToCreate };
  }

  private async validateMappedEntities(
    userId: string,
    accountMap: Map<string, string | null>,
    loanCategoryMap: Map<string, string>,
    categoryMap: Map<string, string | null>,
    securityMap: Map<string, string | null>,
  ): Promise<void> {
    // Batch-validate accounts
    const mappedAccountIds = [
      ...new Set(
        [
          ...accountMap.values(),
          ...Array.from(loanCategoryMap.values()),
        ].filter(Boolean) as string[],
      ),
    ];
    if (mappedAccountIds.length > 0) {
      const foundAccounts = await withScopedDb(this.dataSource, (manager) =>
        manager.getRepository(Account).find({
          where: { id: In(mappedAccountIds), userId },
          select: ["id"],
        }),
      );
      const foundAccountIdSet = new Set(foundAccounts.map((a) => a.id));
      for (const accId of mappedAccountIds) {
        if (!foundAccountIdSet.has(accId)) {
          throw new BadRequestException(
            tr(
              "errors.import.invalidAccountMapping",
              `Account mapping references an invalid account: ${accId}`,
              { accId },
            ),
          );
        }
      }
    }

    // Batch-validate categories
    const mappedCategoryIds = [
      ...new Set([...categoryMap.values()].filter(Boolean) as string[]),
    ];
    if (mappedCategoryIds.length > 0) {
      const foundCategories = await withScopedDb(this.dataSource, (manager) =>
        manager.getRepository(Category).find({
          where: { id: In(mappedCategoryIds), userId },
          select: ["id"],
        }),
      );
      const foundCategoryIdSet = new Set(foundCategories.map((c) => c.id));
      for (const catId of mappedCategoryIds) {
        if (!foundCategoryIdSet.has(catId)) {
          throw new BadRequestException(
            tr(
              "errors.import.invalidCategoryMapping",
              `Category mapping references an invalid category: ${catId}`,
              { catId },
            ),
          );
        }
      }
    }

    // Batch-validate securities
    const mappedSecurityIds = [
      ...new Set([...securityMap.values()].filter(Boolean) as string[]),
    ];
    if (mappedSecurityIds.length > 0) {
      const foundSecurities = await withScopedDb(this.dataSource, (manager) =>
        manager.getRepository(Security).find({
          where: { id: In(mappedSecurityIds), userId },
          select: ["id"],
        }),
      );
      const foundSecurityIdSet = new Set(foundSecurities.map((sec) => sec.id));
      for (const secId of mappedSecurityIds) {
        if (!foundSecurityIdSet.has(secId)) {
          throw new BadRequestException(
            tr(
              "errors.import.invalidSecurityMapping",
              `Security mapping references an invalid security: ${secId}`,
              { secId },
            ),
          );
        }
      }
    }
  }

  /**
   * Detect and remove Quicken merged split transfers.
   *
   * When Quicken exports a split transaction with multiple splits to the same
   * destination account, it merges them into a single transaction on the
   * receiving side. Since we create individual split-linked transactions for
   * each split, the merged transaction is a duplicate that inflates balances.
   *
   * This handles the case where the merged transfer was imported before its
   * split counterparts (i.e., the receiving account block appeared first in
   * the QIF file). The isDuplicateTransfer check in ImportRegularProcessorService
   * handles the reverse order. A split whose total is settled
   * (`SettledSplitLegs`) has no merged row left to find, so an equal transfer
   * beside it is kept.
   */
  private async cleanupMergedSplitTransfers(
    manager: EntityManager,
    userId: string,
    affectedAccountIds: Set<string>,
    importStartTime: Date,
    importResult: ImportResultDto,
    settled: SettledSplitLegs,
  ): Promise<void> {
    if (affectedAccountIds.size === 0) return;

    const accountIds = Array.from(affectedAccountIds);

    // Find transfer transactions created during this import that are NOT
    // referenced by any TransactionSplit (i.e., standalone transfers, not
    // individual split-linked transfers created by processSplitTransfer).
    const candidates: Array<{
      id: string;
      amount: string;
      transaction_date: string;
      account_id: string;
      linked_transaction_id: string | null;
      // Selected because the deletion below must not reverse a VOID row's
      // contribution -- it has none. A raw select that omits the column would
      // hand `deletionBalanceEffect` an `undefined` status and quietly reverse it.
      status: TransactionStatus;
    }> = await manager
      .createQueryBuilder(Transaction, "t")
      .leftJoin(TransactionSplit, "split", "split.linked_transaction_id = t.id")
      .where("t.user_id = :userId", { userId })
      .andWhere("t.account_id IN (:...accountIds)", { accountIds })
      .andWhere("t.is_transfer = true")
      .andWhere("t.is_split = false")
      .andWhere("t.created_at >= :importStartTime", { importStartTime })
      .andWhere("split.id IS NULL")
      .select([
        "t.id AS id",
        "t.amount AS amount",
        "t.transaction_date AS transaction_date",
        "t.account_id AS account_id",
        "t.linked_transaction_id AS linked_transaction_id",
        "t.status AS status",
      ])
      .getRawMany();

    if (candidates.length === 0) return;

    let mergedCount = 0;
    const warnings: string[] = [];

    for (const candidate of candidates) {
      // Determine which account is the transfer target (the other side)
      let transferAccountId: string | null = null;
      let sentOn: string | null = null;
      if (candidate.linked_transaction_id) {
        const linkedTx = await manager.findOne(Transaction, {
          where: { id: candidate.linked_transaction_id },
        });
        if (linkedTx) {
          transferAccountId = linkedTx.accountId;
          sentOn = linkedTx.transactionDate;
        }
      }
      if (!transferAccountId) continue;

      // Find split-linked transactions in the same account, same date,
      // whose split parent is in the transfer account and is a split transaction.
      // The merged row's other leg is dated like the split it repeats; a leg on
      // another date is a transfer of its own that arrived on the same day.
      const sameDateSplits: Array<{
        parentId: string;
        totalAmount: string;
        splitCount: string;
      }> = await manager
        .createQueryBuilder(Transaction, "st")
        .innerJoin(TransactionSplit, "s", "s.linked_transaction_id = st.id")
        .innerJoin(Transaction, "parent", "s.transaction_id = parent.id")
        .where("st.user_id = :userId", { userId })
        .andWhere("st.account_id = :accountId", {
          accountId: candidate.account_id,
        })
        .andWhere("st.transaction_date = :date", {
          date: candidate.transaction_date,
        })
        .andWhere("st.is_transfer = true")
        .andWhere("parent.account_id = :transferAccountId", {
          transferAccountId,
        })
        .andWhere("parent.transaction_date = :sentOn", { sentOn })
        .andWhere("parent.is_split = true")
        .select("parent.id", "parentId")
        .addSelect("SUM(st.amount)", "totalAmount")
        .addSelect("COUNT(*)", "splitCount")
        .groupBy("parent.id")
        .getRawMany();
      const splitGroups = sameDateSplits.filter(
        (group) =>
          !settled.totals.has(
            splitTotalKey(group.parentId, candidate.account_id),
          ),
      );

      let matched = false;
      for (const group of splitGroups) {
        // Compared at the storage scale, so the match holds at any currency's
        // precision.
        const total = roundMoney(Number(group.totalAmount), MONEY_SCALE);
        const expected = roundMoney(Number(candidate.amount), MONEY_SCALE);
        if (total === expected && Number(group.splitCount) >= 2) {
          // Reliable match: delete the merged transfer and its linked counterpart
          const linkedId = candidate.linked_transaction_id;

          // Reverse only what each row contributed: a VOID or future-dated row
          // was never in the balance, and reversing it would create money.
          // `needsRecalc` (the future-dated case) is deliberately subsumed
          // here rather than acted on: the import pipeline ends with
          // ImportPostProcessingService recomputing every account in
          // `affectedAccountIds` absolutely, so membership in that set is the
          // recalculation -- which is why each deleted row's account is added
          // to it below.
          const candidateDelta = deletionBalanceEffect({
            amount: candidate.amount,
            status: candidate.status,
            transactionDate: candidate.transaction_date,
          }).delta;
          if (candidateDelta !== 0) {
            await updateAccountBalance(
              manager,
              candidate.account_id,
              candidateDelta,
              await accountMoneyDecimals(manager, candidate.account_id),
            );
          }
          affectedAccountIds.add(candidate.account_id);

          if (linkedId) {
            const linkedTx = await manager.findOne(Transaction, {
              where: { id: linkedId },
            });
            if (linkedTx) {
              const linkedDelta = deletionBalanceEffect(linkedTx).delta;
              if (linkedDelta !== 0) {
                await updateAccountBalance(
                  manager,
                  linkedTx.accountId,
                  linkedDelta,
                  await accountMoneyDecimals(manager, linkedTx.accountId),
                );
              }
              // The counterpart can live in an account this import never
              // touched; without this the post-import recompute skips it.
              affectedAccountIds.add(linkedTx.accountId);
              await manager.delete(Transaction, linkedId);
              // Merged into the split parent: not a deletion.
              await markSuperseded(manager, userId, [
                { oldId: linkedId, newId: group.parentId },
              ]);
            }
          }

          await manager.delete(Transaction, candidate.id);
          await markSuperseded(manager, userId, [
            { oldId: candidate.id, newId: group.parentId },
          ]);
          mergedCount++;
          matched = true;
          settled.totals.add(
            splitTotalKey(group.parentId, candidate.account_id),
          );

          this.logger.log(
            `Deleted Quicken merged split transfer: ${candidate.amount} on ${candidate.transaction_date} ` +
              `(matched sum of ${group.splitCount} split transfers from parent ${group.parentId})`,
          );
          break;
        }
      }

      if (!matched && splitGroups.length > 0) {
        // There are split-linked transfers from the same source on the same date
        // but the amounts do not match exactly. Flag for manual review.
        const groupSummaries = splitGroups.map(
          (g) =>
            `parent ${g.parentId}: ${g.splitCount} splits totaling ${Number(g.totalAmount).toFixed(2)}`,
        );
        warnings.push(
          `Suspect merged transfer: ${Number(candidate.amount).toFixed(2)} on ${candidate.transaction_date} ` +
            `in account ${candidate.account_id}. ` +
            `Related split groups: ${groupSummaries.join("; ")}. ` +
            `This may be a Quicken merged split transfer that needs manual removal.`,
        );
      }
    }

    if (mergedCount > 0) {
      importResult.mergedTransfersDeleted = mergedCount;
      this.logger.log(
        `Cleaned up ${mergedCount} Quicken merged split transfer(s)`,
      );
    }

    if (warnings.length > 0) {
      importResult.warnings = [...(importResult.warnings || []), ...warnings];
    }
  }

  /**
   * Shared with the `.mny` pipeline: balance recalculation, price/FX backfill,
   * net-worth recalc and the delivery rematch live in
   * `ImportPostProcessingService` so both importers run one implementation.
   * See that file for why the balance query matters.
   */
  private async postImportProcessing(
    userId: string,
    isInvestment: boolean,
    affectedAccountIds: Set<string>,
    settledScheduleIds: ReadonlySet<string>,
    importedSecurityIds: ReadonlySet<string>,
  ): Promise<void> {
    await this.postProcessing.run(
      userId,
      isInvestment,
      affectedAccountIds,
      settledScheduleIds,
      importedSecurityIds,
    );
  }

  /**
   * Find loan/mortgage accounts among the affected accounts that do not yet
   * have a scheduled payment configured. Returns info for the frontend to
   * prompt the user to set up recurring payments.
   */
  private async findLoanAccountsNeedingSetup(
    userId: string,
    affectedAccountIds: Set<string>,
  ): Promise<
    Array<{
      accountId: string;
      accountName: string;
      accountType: string;
      currencyCode: string;
    }>
  > {
    if (affectedAccountIds.size === 0) return [];

    const accounts = await withScopedDb(this.dataSource, (manager) =>
      manager.getRepository(Account).find({
        where: { userId },
      }),
    );

    const loanTypes = new Set([AccountType.LOAN, AccountType.MORTGAGE]);

    return accounts
      .filter(
        (a) =>
          affectedAccountIds.has(a.id) &&
          loanTypes.has(a.accountType) &&
          !a.scheduledTransactionId,
      )
      .map((a) => ({
        accountId: a.id,
        accountName: a.name,
        accountType: a.accountType,
        currencyCode: a.currencyCode,
      }));
  }

  /**
   * Collect all unique tag names from parsed transactions (and splits),
   * then find or create each tag. Populates tagMap with lowercase name -> tag ID.
   */
  private async resolveImportTags(
    manager: EntityManager,
    userId: string,
    result: QifParseResult,
    tagMap: Map<string, string>,
  ): Promise<void> {
    // Collect all unique tag names
    const tagNamesSet = new Set<string>();
    for (const tx of result.transactions) {
      for (const name of tx.tagNames ?? []) {
        tagNamesSet.add(name);
      }
      for (const split of tx.splits) {
        for (const name of split.tagNames ?? []) {
          tagNamesSet.add(name);
        }
      }
    }

    if (tagNamesSet.size === 0) return;

    // Load existing tags for this user
    const existingTags = await manager.find(Tag, {
      where: { userId },
    });

    // Build case-insensitive lookup
    const existingByName = new Map<string, Tag>();
    for (const tag of existingTags) {
      existingByName.set(tag.name.toLowerCase(), tag);
    }

    // Find or create each tag
    for (const name of tagNamesSet) {
      const key = name.toLowerCase();
      const existing = existingByName.get(key);
      if (existing) {
        tagMap.set(key, existing.id);
      } else {
        const newTag = manager.create(Tag, {
          userId,
          name,
        });
        const saved = await manager.save(newTag);
        tagMap.set(key, saved.id);
        existingByName.set(key, saved);
      }
    }
  }

  async getExistingCategories(userId: string): Promise<Category[]> {
    return withScopedDb(this.dataSource, (manager) =>
      manager.getRepository(Category).find({
        where: { userId },
        order: { name: "ASC" },
      }),
    );
  }

  async getExistingAccounts(userId: string): Promise<Account[]> {
    return withScopedDb(this.dataSource, (manager) =>
      manager.getRepository(Account).find({
        where: { userId },
        order: { name: "ASC" },
      }),
    );
  }
}
