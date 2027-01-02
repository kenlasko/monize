import { ConflictException, Injectable } from "@nestjs/common";
import { I18nService } from "nestjs-i18n";
import { DataSource, EntityManager } from "typeorm";
import { Account } from "../accounts/entities/account.entity";
import { withScopedDb } from "../common/db/scoped-db";
import { emailTranslator } from "../i18n/email-translator";
import { resolveUserEmailLocale } from "../i18n/resolve-user-email-locale";
import { tr } from "../i18n/translate";
import { PayeeAlias } from "../payees/entities/payee-alias.entity";
import { PayeesService } from "../payees/payees.service";
import {
  emptyImportPreviewLabels,
  matchedRuleViews,
  mergeImportPreviewLabels,
} from "../import-preview/rule-trace";
import {
  matchedAliasPattern,
  reportPayeeResolution,
} from "../import-preview/payee-resolution";
import type { RuleEffects } from "../transaction-rules/rule-effects";
import type { RuleEffectsLabels } from "../transaction-rules/transaction-rules-applier.service";
import {
  TransactionRulesApplierService,
  ruleRowInputFromStored,
  type RuleRowInput,
} from "../transaction-rules/transaction-rules-applier.service";
import { TransactionStatus } from "../transactions/entities/transaction.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import { MONEY_SCALE, roundMoney, sumMoney } from "../common/round.util";
import { operationTagLabel } from "./bank-operation";
import { BANK_SYNC_MONEY_DECIMALS } from "./bank-sync.constants";
import { findTagId } from "./bank-sync-operation-tags";
import type { BankSyncProfile } from "./bank-sync-profiles";
import {
  findExistingPayee,
  NO_PAYEE,
  type ResolvedPayee,
} from "./bank-sync-payee-lookup";
import {
  findHeldRows,
  newPlannedRows,
  planFingerprint,
} from "./bank-sync-plan-fingerprint";
import { findBankRowDuplicates } from "./bank-sync-duplicates";
import { bankRowBalanceEffects } from "./bank-sync-balance-effects";
import {
  allowedDuplicateActions,
  toDuplicateExistingView,
  type DuplicateCandidate,
} from "../import-preview/possible-duplicates";
import {
  loadPayeeDefaultCategories,
  payeeGivingDefaultCategory,
  type PayeeDefaultCategory,
} from "./bank-sync-rule-payee-category";
import { bankAccountNeedsPreview } from "./bank-sync-views";
import {
  loadWaitingRows,
  unrecordedRowsThrough,
  waitingRowsAbsent,
} from "./bank-sync-waiting-rows";
import type { DateWindow } from "./bank-sync-window";
import type { NormalizedBankBalance } from "./bank-sync-writer.service";
import type {
  BankSyncPreviewDownload,
  BankSyncPreviewLabels,
  BankSyncPreviewRowView,
  BankSyncPreviewView,
} from "./bank-sync.types";
import type {
  ExplainedBankImport,
  PlanEntry,
} from "./bank-transaction-planner";
import type { TransactionRule } from "../transaction-rules/transaction-rule.entity";
import { BankSyncAccount } from "./entities/bank-sync-account.entity";

export interface BuildBankSyncPreviewInput {
  userId: string;
  bankAccountId: string;
  /** The Monize account the sync read for. */
  accountId: string;
  /** The cut-off the plan was made against (as read at step 1); null when none. */
  plannedSyncFromDate: string | null;
  /** The account currency the plan was made against. */
  plannedCurrencyCode: string;
  explained: ExplainedBankImport;
  balance: NormalizedBankBalance | null;
  /** When the data was downloaded and whether it was reused; null when read live. */
  download?: BankSyncPreviewDownload | null;
  /** The dates the plan answers for, which its confirmation writes with. */
  window: DateWindow;
  /** The connection's `tag_operation_type`: whether the preview shows the operation-type tag. */
  tagOperationType: boolean;
  /**
   * The profile of the connection's institution, resolved once for the preview
   * (`resolveProfile`); the sync resolves the same one, so the tag shown is the
   * tag written.
   */
  profile: BankSyncProfile;
}

/** What one preview needs at every `new` row, read once. */
interface RowContext {
  m: EntityManager;
  userId: string;
  account: Account;
  /** The account's currency, upper-cased, as the writer derives it for the rows it stores. */
  currencyCode: string;
  /** The `import` rules, loaded once for the whole preview. */
  rules: readonly TransactionRule[];
  /** The operation-type tag's translator; null when the connection does not tag. */
  t: ReturnType<typeof emailTranslator> | null;
  /** The institution's profile, which names the operation-type tag. */
  profile: BankSyncProfile;
  payeeCache: Map<string, ResolvedPayee | null>;
  /** The id of an existing tag by lower-cased name; null when there is none. */
  tagIds: Map<string, string | null>;
  labels: BankSyncPreviewLabels;
  /** The user's aliases, read the first time a row resolves through one. */
  aliases: () => Promise<PayeeAlias[]>;
  /** The default category of a payee a rule chose, by payee id; null when it has none. */
  payeeDefaults: Map<string, PayeeDefaultCategory | null>;
}

/**
 * The read-only half of step 5 of a sync (docs/specs/bank-sync.md section 7a).
 *
 * It is handed the same `ExplainedBankImport` a sync plans from, so the rows,
 * keys and amounts are the planner's own; it asks the ledger which keys exist
 * (`findHeldRows`, the question the sync asks), resolves the
 * payee through the lookup the writer uses (`findExistingPayee`) and plans the
 * `import` rules through `TransactionRulesApplierService.previewForRow`, the
 * planning path `applyToNew` shares. Nothing is inserted, updated or locked: a
 * preview that wrote would not be a preview.
 *
 * The balance after the import is the current balance plus what each `new` row
 * adds to it, added as scaled integers. Each row also carries what every other
 * decision about it would add (`bankRowBalanceEffects`), which the dialog sums
 * as the person chooses.
 *
 * **The details of spec section 7b.** The `import` rules are loaded once and
 * planned per row through `planForRow`, the planning path `applyToNew` shares;
 * the operation-type tag is given to the rules as the writer gives it (before
 * them), so a rule that reads the tag sees what it would see at the commit. Each
 * `new` row reports how its payee resolves and the trace of every rule that
 * matched; an exception is told apart from an imported row.
 */
@Injectable()
export class BankSyncPreviewService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly rulesApplier: TransactionRulesApplierService,
    private readonly payeesService: PayeesService,
    private readonly i18n: I18nService,
  ) {}

  async build(input: BuildBankSyncPreviewInput): Promise<BankSyncPreviewView> {
    const { userId, bankAccountId, accountId, explained } = input;
    const { plan, entries } = explained;

    return withScopedDb(this.dataSource, async (m) => {
      // The read the plan stands on must still describe the link: a re-link or a
      // new cut-off during the fetch makes the listing someone else's.
      const link = await m
        .getRepository(BankSyncAccount)
        .findOne({ where: { id: bankAccountId, userId } });
      const account = await m
        .getRepository(Account)
        .findOne({ where: { id: accountId, userId } });
      if (!link || link.accountId !== accountId || !account) {
        throw new ConflictException(
          tr(
            "errors.bankSync.linkChanged",
            "The bank account was linked to a different account while it was being read. Nothing was imported; sync again.",
          ),
        );
      }
      if (link.syncFromDate !== input.plannedSyncFromDate) {
        throw new ConflictException(
          tr(
            "errors.bankSync.cutoffChanged",
            "The cut-off date of the bank account changed while it was being read. Nothing was imported; sync again.",
          ),
        );
      }
      const currencyCode = account.currencyCode.trim().toUpperCase();
      if (currencyCode !== input.plannedCurrencyCode.trim().toUpperCase()) {
        throw new ConflictException(
          tr(
            "errors.bankSync.accountCurrencyChanged",
            "The currency of the linked account changed while it was being read. Nothing was imported; sync again.",
          ),
        );
      }

      const ledger = await findHeldRows(m, userId, accountId, plan.planned);
      const newRows = newPlannedRows(plan.planned, ledger);
      // The new rows that look like a transaction already in the account
      // (docs/specs/import-duplicate-review.md): resolved like a new row, but
      // written only by a decision, so left out of `new` and of the balance.
      const duplicates = await findBankRowDuplicates(
        m,
        userId,
        account,
        newRows,
      );

      // Which new rows wait for the person already, by the two questions the
      // write asks (INV-BANKSYNC-005); the others are imported by any sync. No
      // sync imports one of a blocked account, so each needs the person: a page
      // opened before the account was linked anew can still ask for a review.
      const blocked = bankAccountNeedsPreview(link);
      const waiting = await loadWaitingRows(m, userId, bankAccountId);
      const unrecordedThrough = unrecordedRowsThrough(link);
      const needsDecision = (entry: PlanEntry) =>
        blocked ||
        waiting.has(entry.externalKey as string) ||
        (unrecordedThrough !== null &&
          entry.transactionDate !== null &&
          entry.transactionDate <= unrecordedThrough);
      const absent = waitingRowsAbsent({
        before: waiting,
        planned: new Set(plan.planned.map((row) => row.externalKey)),
        confirmedWindow: input.window,
        fetchedAt: input.download?.reused
          ? new Date(input.download.fetchedAt)
          : null,
      });

      // Rules are read once for the whole preview.
      const labels = emptyImportPreviewLabels();
      let aliases: Promise<PayeeAlias[]> | null = null;
      const context: RowContext = {
        m,
        userId,
        account,
        currencyCode,
        rules: await this.rulesApplier.loadRulesFor(m, userId, "import"),
        t: input.tagOperationType
          ? emailTranslator(
              this.i18n,
              await resolveUserEmailLocale(
                m.getRepository(UserPreference),
                userId,
              ),
            )
          : null,
        profile: input.profile,
        payeeCache: new Map(),
        tagIds: new Map(),
        labels,
        aliases: () => (aliases ??= this.payeesService.getAllAliases(userId)),
        payeeDefaults: new Map(),
      };

      const rows: BankSyncPreviewRowView[] = [];
      let excluded = 0;
      for (const entry of entries) {
        if (entry.outcome !== "planned") {
          rows.push(this.plainRow(entry, entry.outcome));
          continue;
        }
        const held = ledger.get(entry.externalKey as string);
        if (held === undefined) {
          const pair = duplicates.get(entry.externalKey as string);
          rows.push(
            pair === undefined
              ? {
                  ...(await this.newRow(context, entry)),
                  needsDecision: needsDecision(entry),
                }
              : this.asPossibleDuplicate(
                  await this.newRow(context, entry),
                  pair,
                ),
          );
          continue;
        }
        if (held.excluded) {
          // An exception carries the key the ledger stores it under, so one
          // written under an earlier planner's key is taken back by that key.
          excluded += 1;
          rows.push(
            await this.heldRow(
              context,
              { ...entry, externalKey: held.key },
              "excluded",
            ),
          );
        } else {
          rows.push(await this.heldRow(context, entry, "duplicate"));
        }
      }

      const refused = Object.values(plan.refused).reduce(
        (sum, count) => sum + count,
        0,
      );
      const newTotal = sumMoney(
        rows.flatMap((row) =>
          row.outcome === "new" && row.balanceEffects !== null
            ? [Number(row.balanceEffects.import)]
            : [],
        ),
        BANK_SYNC_MONEY_DECIMALS,
      );
      const monizeBalance = roundMoney(
        Number(account.currentBalance),
        BANK_SYNC_MONEY_DECIMALS,
      );
      const balanceAfter = sumMoney(
        [monizeBalance, newTotal],
        BANK_SYNC_MONEY_DECIMALS,
      );
      const bank = input.balance;
      const comparable =
        bank !== null && bank.currencyCode.toUpperCase() === currencyCode;

      return {
        bankAccountId,
        currencyCode,
        rows,
        labels,
        waitingAbsent: {
          notListed: absent.unlisted.length,
          later: absent.missing.length - absent.unlisted.length,
        },
        summary: {
          new: newRows.length - duplicates.size,
          possibleDuplicate: duplicates.size,
          duplicate: plan.planned.length - newRows.length - excluded,
          excluded,
          refused,
          refusedByReason: plan.refused,
          pending: plan.pending,
          beforeCutoff: plan.beforeCutoff,
        },
        monizeBalance: monizeBalance.toFixed(BANK_SYNC_MONEY_DECIMALS),
        balanceAfter: balanceAfter.toFixed(BANK_SYNC_MONEY_DECIMALS),
        bankBalance:
          bank === null
            ? null
            : {
                amount: bank.amount.toFixed(BANK_SYNC_MONEY_DECIMALS),
                currencyCode: bank.currencyCode,
                referenceDate: bank.referenceDate,
              },
        difference: comparable
          ? sumMoney(
              [bank.amount, -balanceAfter],
              BANK_SYNC_MONEY_DECIMALS,
            ).toFixed(BANK_SYNC_MONEY_DECIMALS)
          : null,
        planFingerprint: planFingerprint(newRows, plan.review, duplicates),
        download: input.download ?? null,
        history: plan.review
          ? {
              dateFrom: plan.review.dateFrom,
              dateTo: plan.review.dateTo,
              remaining: plan.review.remaining,
            }
          : undefined,
      };
    });
  }

  /** A row with nothing resolved: duplicate, exception, refused, pending or before the cut-off. */
  private plainRow(
    entry: PlanEntry,
    outcome: BankSyncPreviewRowView["outcome"],
  ): BankSyncPreviewRowView {
    return {
      outcome,
      needsDecision: false,
      externalKey: entry.externalKey,
      refusalReason: entry.reason,
      transactionDate: entry.transactionDate,
      amount:
        entry.amount === null
          ? null
          : entry.amount.toFixed(BANK_SYNC_MONEY_DECIMALS),
      currencyCode: entry.currencyCode,
      payeeText: entry.payeeText,
      description: entry.description,
      referenceNumber: entry.referenceNumber,
      payeeName: null,
      categoryName: null,
      tagNames: [],
      payee: null,
      rules: [],
      operationTag: null,
      ruleInput: null,
      existingTransaction: null,
      duplicateActions: [],
      balanceEffects: null,
    };
  }

  /**
   * A new row that pairs with a transaction already in the account: resolved
   * as the import would write it ("import anyway" writes it so), with the
   * transaction it looks like and what the person may decide.
   */
  private asPossibleDuplicate(
    row: BankSyncPreviewRowView,
    existing: DuplicateCandidate,
  ): BankSyncPreviewRowView {
    return {
      ...row,
      outcome: "possible_duplicate",
      needsDecision: true,
      existingTransaction: toDuplicateExistingView(
        existing,
        BANK_SYNC_MONEY_DECIMALS,
      ),
      duplicateActions: allowedDuplicateActions(existing),
      balanceEffects: bankRowBalanceEffects(row, existing),
    };
  }

  /**
   * A row the ledger already holds (imported before, or an exception): nothing
   * of it is resolved for the screen, but it carries the rule input a sync
   * would hand the rules for it now, so a person can ask why a rule would or
   * would not have applied.
   */
  private async heldRow(
    context: RowContext,
    entry: PlanEntry,
    outcome: "duplicate" | "excluded",
  ): Promise<BankSyncPreviewRowView> {
    const { ruleInput } = await this.resolveRow(context, entry);
    return { ...this.plainRow(entry, outcome), ruleInput };
  }

  /**
   * What the sync would give a planned row before the rules run: the payee its
   * counterparty resolves to (or the counterparty's own text when the payee
   * would be created), that payee's default category, the operation-type tag
   * (attached before the rules, as the writer does) and the exact input the
   * `import` rules are planned over. The input is built by
   * `ruleRowInputFromStored`, the function the writer's `applyToNew` reads each
   * stored row through, from the row the writer would store (the columns of its
   * `m.create(Transaction, ...)`), so the preview and the sync cannot hand the
   * rules different facts.
   *
   * A tag that does not exist yet has no id for a rule to name, so the row's
   * tag set stays empty until the commit creates it.
   */
  private async resolveRow(context: RowContext, entry: PlanEntry) {
    const { account } = context;
    const payee = await this.lookUpPayee(context, entry.payeeText);
    const operationTag =
      context.t === null
        ? null
        : operationTagLabel(
            entry.operation,
            context.profile,
            context.t,
            entry.direction,
          );
    const operationTagId =
      operationTag === null
        ? null
        : await this.tagId(context, operationTag.label);
    const ruleInput: RuleRowInput = ruleRowInputFromStored(
      {
        accountId: account.id,
        currencyCode: context.currencyCode,
        // The column's own text form, which the writer's stored row carries:
        // `NUMERIC(24,8)` reads back at the storage scale, not at the four
        // places a bank amount is rounded to.
        amount:
          entry.amount === null ? null : entry.amount.toFixed(MONEY_SCALE),
        payeeId: payee?.payeeId ?? null,
        payeeName: payee?.payeeName ?? entry.payeeText,
        categoryId: payee?.defaultCategoryId ?? null,
        description: entry.description,
        isSplit: false,
        isTransfer: false,
        referenceNumber: entry.referenceNumber,
        transactionDate: entry.transactionDate,
        status: TransactionStatus.CLEARED,
      },
      {
        tagIds: operationTagId === null ? [] : [operationTagId],
        payeeText: entry.payeeText,
      },
    );
    return { payee, operationTag, operationTagId, ruleInput };
  }

  /**
   * A row the sync would write: the payee its counterparty resolves to (or the
   * counterparty's own text when the payee would be created), the payee's
   * default category, the operation-type tag, and what the `import` rules change
   * on top, with how the payee was found and which rules matched.
   */
  private async newRow(
    context: RowContext,
    entry: PlanEntry,
  ): Promise<BankSyncPreviewRowView> {
    const { m, userId } = context;
    const { payee, operationTag, operationTagId, ruleInput } =
      await this.resolveRow(context, entry);
    let payeeName = payee?.payeeName ?? entry.payeeText;
    let categoryId = payee?.defaultCategoryId ?? null;
    let categoryName = payee?.defaultCategoryName ?? null;

    const effects: RuleEffects | null =
      context.rules.length > 0
        ? await this.rulesApplier.planForRow(
            m,
            userId,
            ruleInput,
            context.rules,
          )
        : null;
    const trace = effects?.trace ?? [];
    const labels: RuleEffectsLabels | null =
      effects !== null && trace.some((traced) => traced.matched)
        ? await this.rulesApplier.labelsFor(m, userId, effects, context.rules)
        : null;
    if (labels !== null) mergeImportPreviewLabels(context.labels, labels);

    // How the payee was found: an existing payee by name or alias (the alias
    // pattern is looked up among the user's aliases, read once per preview).
    const found =
      payee !== null && payee.via !== null && payee.payeeId !== null
        ? { payeeId: payee.payeeId, via: payee.via }
        : null;
    const aliasPattern =
      found?.via === "alias" && entry.payeeText !== null
        ? matchedAliasPattern(
            await context.aliases(),
            found.payeeId,
            entry.payeeText,
          )
        : null;
    let rulePayee: { payeeId: string | null } | null = null;

    const tagNames: string[] =
      operationTag === null ? [] : [operationTag.label];
    if (effects !== null && labels !== null) {
      const { changes } = effects;
      if (changes.createPayee !== undefined) {
        payeeName = changes.createPayee;
        rulePayee = { payeeId: null };
      } else if (changes.payeeId !== undefined) {
        payeeName =
          changes.payeeId === null
            ? null
            : (changes.payeeName ??
              labels.payees[changes.payeeId] ??
              payeeName);
        rulePayee = { payeeId: changes.payeeId };
      }
      if (changes.categoryId !== undefined) {
        categoryId = changes.categoryId;
        categoryName =
          changes.categoryId === null
            ? null
            : (labels.categories[changes.categoryId] ?? null);
      }
      // A payee the rules chose brings its default category, as the writer
      // gives it after the rules (`payeeGivingDefaultCategory`).
      const rulePayeeId = payeeGivingDefaultCategory(effects);
      const payeeDefault =
        rulePayeeId === null
          ? null
          : await this.payeeDefaultCategory(context, rulePayeeId);
      if (payeeDefault !== null) {
        categoryId = payeeDefault.categoryId;
        categoryName = payeeDefault.categoryName;
      }
      const removed = new Set(changes.removeTagIds);
      if (operationTagId !== null && removed.has(operationTagId)) {
        tagNames.length = 0;
      }
      for (const id of changes.addTagIds) {
        const name = labels.tags[id];
        if (
          name !== undefined &&
          !removed.has(id) &&
          !tagNames.some((known) => known.toLowerCase() === name.toLowerCase())
        ) {
          tagNames.push(name);
        }
      }
    }

    const plain = this.plainRow(entry, "new");
    return {
      ...plain,
      balanceEffects: bankRowBalanceEffects(plain),
      payeeName,
      categoryName: categoryId === null ? null : categoryName,
      tagNames,
      payee: reportPayeeResolution({
        original: entry.payeeText,
        name: payeeName,
        found,
        aliasPattern,
        rule: rulePayee,
      }),
      rules: matchedRuleViews(trace, labels?.rules ?? null),
      operationTag: operationTag?.label ?? null,
      ruleInput,
    };
  }

  /** The id of the user's tag called `name` if there is one; never creates (a preview writes nothing). */
  private async tagId(
    context: RowContext,
    name: string,
  ): Promise<string | null> {
    const key = name.toLowerCase();
    if (context.tagIds.has(key)) return context.tagIds.get(key) ?? null;
    const id = await findTagId(context.m, context.userId, name);
    context.tagIds.set(key, id);
    return id;
  }

  private async lookUpPayee(
    context: RowContext,
    text: string | null,
  ): Promise<ResolvedPayee | null> {
    if (text === null) return NO_PAYEE;
    if (context.payeeCache.has(text))
      return context.payeeCache.get(text) ?? null;
    const found = await findExistingPayee(
      this.payeesService,
      context.userId,
      text,
    );
    context.payeeCache.set(text, found);
    return found;
  }

  private async payeeDefaultCategory(
    context: RowContext,
    payeeId: string,
  ): Promise<PayeeDefaultCategory | null> {
    if (context.payeeDefaults.has(payeeId))
      return context.payeeDefaults.get(payeeId) ?? null;
    const found =
      (
        await loadPayeeDefaultCategories(context.m, context.userId, [payeeId])
      ).get(payeeId) ?? null;
    context.payeeDefaults.set(payeeId, found);
    return found;
  }
}
