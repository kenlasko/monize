import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import { Account } from "../accounts/entities/account.entity";
import { addDaysYMD } from "../common/date-utils";
import { withScopedDb } from "../common/db/scoped-db";
import { tr } from "../i18n/translate";
import {
  loadPairableTransactions,
  mergeMovesDate,
  NOT_BANK_SYNCED_SQL,
  PAIRABLE_TRANSACTION_SQL,
  toDuplicateExistingView,
  type PairableTransaction,
} from "../import-preview/possible-duplicates";
import { applyTransactionSearch } from "../transactions/apply-transaction-search";
import { Transaction } from "../transactions/entities/transaction.entity";
import { bankRowBalanceEffects } from "./bank-sync-balance-effects";
import { handPickActions, transactionVersion } from "./bank-sync-hand-picks";
import { BANK_SYNC_MONEY_DECIMALS } from "./bank-sync.constants";
import type {
  BankSyncRegisterEntriesView,
  BankSyncRegisterEntryView,
} from "./bank-sync.types";
import { BankSyncAccount } from "./entities/bank-sync-account.entity";

/** How many calendar days either side of the bank's date the list holds. */
export const REGISTER_ENTRY_WINDOW_DAYS = 14;

export const REGISTER_ENTRY_PAGE = 20;

export interface RegisterEntriesQuery {
  /** The bank row's date, `YYYY-MM-DD`. */
  date: string;
  /** The bank row's signed amount. */
  amount: number;
  search?: string;
  offset?: number;
  excludeTransactionIds?: readonly string[];
}

/**
 * "Find a match" (docs/specs/import-duplicate-review.md section 4a): the
 * transactions of the linked account a person can match a bank row to by hand.
 * It offers what the confirmation accepts (`checkHandPicks`), by the same
 * predicate, and filters, orders and pages in SQL, so a page is never short
 * while a later one holds entries. Read-only: it takes no lease and no lock and
 * asks nothing of the bank.
 */
@Injectable()
export class BankSyncRegisterEntriesService {
  constructor(private readonly dataSource: DataSource) {}

  async list(
    userId: string,
    bankAccountId: string,
    query: RegisterEntriesQuery,
  ): Promise<BankSyncRegisterEntriesView> {
    return withScopedDb(this.dataSource, async (m) => {
      const account = await this.linkedAccount(m, userId, bankAccountId);
      const searching = !!query.search?.trim();
      const window = searching
        ? null
        : {
            dateFrom: addDaysYMD(query.date, -REGISTER_ENTRY_WINDOW_DAYS),
            dateTo: addDaysYMD(query.date, REGISTER_ENTRY_WINDOW_DAYS),
          };
      const offset = query.offset ?? 0;
      const ids = await this.closestIds(m, userId, account.id, {
        ...query,
        offset,
        window,
      });
      const page = ids.slice(0, REGISTER_ENTRY_PAGE);
      const entries = await loadPairableTransactions(
        m,
        userId,
        account.id,
        page,
      );
      return {
        currencyCode: account.currencyCode,
        items: page.flatMap((id) => {
          const entry = entries.get(id);
          return entry === undefined ? [] : [toView(entry, query)];
        }),
        nextOffset:
          ids.length > REGISTER_ENTRY_PAGE
            ? offset + REGISTER_ENTRY_PAGE
            : null,
        window,
      };
    });
  }

  private async linkedAccount(
    m: EntityManager,
    userId: string,
    bankAccountId: string,
  ): Promise<Account> {
    const link = await m
      .getRepository(BankSyncAccount)
      .findOne({ where: { id: bankAccountId, userId } });
    if (!link) {
      throw new NotFoundException(
        tr(
          "errors.bankSync.bankAccountNotFound",
          `Bank account with ID ${bankAccountId} not found`,
          { id: bankAccountId },
        ),
      );
    }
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
    return account;
  }

  /** One page of ids and one more: the closest amount first, then the closest date. */
  private async closestIds(
    m: EntityManager,
    userId: string,
    accountId: string,
    query: RegisterEntriesQuery & {
      offset: number;
      window: BankSyncRegisterEntriesView["window"];
    },
  ): Promise<string[]> {
    const qb = m
      .getRepository(Transaction)
      .createQueryBuilder("t")
      .select("t.id", "id")
      .where("t.user_id = :userId", { userId })
      .andWhere("t.account_id = :accountId", { accountId })
      .andWhere(PAIRABLE_TRANSACTION_SQL)
      .andWhere(NOT_BANK_SYNCED_SQL);
    if (query.window !== null) {
      qb.andWhere("t.transaction_date BETWEEN :dateFrom AND :dateTo", {
        ...query.window,
      });
    }
    if (query.excludeTransactionIds?.length) {
      qb.andWhere("t.id <> ALL(CAST(:excluded AS uuid[]))", {
        excluded: [...query.excludeTransactionIds],
      });
    }
    await applyTransactionSearch(m, qb, query.search, {
      userId,
      transaction: "t",
      grain: "transaction",
      paramPrefix: "entrySrch",
    });
    const rows = await qb
      .orderBy("ABS(t.amount - CAST(:bankAmount AS numeric))", "ASC")
      .addOrderBy("ABS(t.transaction_date - CAST(:bankDate AS date))", "ASC")
      .addOrderBy("t.transaction_date", "DESC")
      .addOrderBy("t.id", "ASC")
      .setParameters({ bankAmount: query.amount, bankDate: query.date })
      .offset(query.offset)
      .limit(REGISTER_ENTRY_PAGE + 1)
      .getRawMany<{ id: string }>();
    return rows.map(({ id }) => id);
  }
}

function toView(
  entry: PairableTransaction,
  bank: Pick<RegisterEntriesQuery, "date" | "amount">,
): BankSyncRegisterEntryView {
  const { transaction } = entry;
  const actions = handPickActions(entry);
  const effects = bankRowBalanceEffects(
    {
      amount: bank.amount.toFixed(BANK_SYNC_MONEY_DECIMALS),
      transactionDate: bank.date,
    },
    transaction,
  );
  return {
    ...toDuplicateExistingView(transaction, BANK_SYNC_MONEY_DECIMALS),
    version: transactionVersion(entry),
    actions,
    mergeMovesDate: mergeMovesDate(transaction),
    mergeBalanceEffect: actions.includes("merge")
      ? (effects?.merge ?? null)
      : null,
  };
}
