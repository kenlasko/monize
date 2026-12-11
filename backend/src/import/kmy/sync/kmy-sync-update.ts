import { EntityManager } from "typeorm";
import { todayYMD } from "../../../common/date-utils";
import { roundFxRate } from "../../../common/fx-entry.util";
import { applyAccountBalanceDelta } from "../../../accounts/accounts.service";
import { LEDGER_MOVEMENT_PREDICATE } from "../../../common/ledger-balance.sql";
import { FIAT_MONEY_DECIMALS, roundMoney } from "../../../common/round.util";
import { Transaction } from "../../../transactions/entities/transaction.entity";
import { TransactionSplit } from "../../../transactions/entities/transaction-split.entity";
import { SplitKind } from "../../../transactions/entities/split-kind.enum";
import type { CategoryHolder } from "../../../categories/category-fit";
import type { MappedTransaction } from "../../mny/model/mny-import-model";
import {
  MnyCategoryInput,
  fitMnyCategory,
} from "../../mny/writers/fit-mny-category";
import {
  TagLink,
  tagIdsFor,
  writeSplitTagLinks,
  writeTransactionTagLinks,
} from "../../mny/writers/write-tags";
import type { KmySyncUpdatePlan } from "./kmy-sync-shape";

/**
 * In-place updates of the groups KMyMoney changed and Monize did not
 * (docs/specs/kmymoney-sync.md 6.2), under the locks `lockKmySyncGroups` took.
 *
 * Only the columns 5.3 lets differ are written, with `repo.update` (CONC-008).
 * A row's balance moves by its change in contribution: its amount when it
 * moves the ledger (`LEDGER_MOVEMENT_PREDICATE`, so a VOID row moves nothing,
 * INV-TRANSFER-001) and is dated on or before the user's today (`todayYMD()`,
 * the cut-off the post-commit recompute uses), else zero. The contribution is
 * read by the database before and after the write, so the predicate is the
 * shared one, and the delta goes through the atomic `UPDATE accounts ... +
 * $1`, rounded at the row's currency places (INV-BALANCE-001).
 */

export interface KmySyncUpdateInput extends MnyCategoryInput {
  readonly payeeIdByHandle: ReadonlyMap<number, string>;
  readonly payeeNameByHandle: ReadonlyMap<number, string>;
  readonly tagIdByHandle: ReadonlyMap<number, string>;
  /** Currency code -> places (`MnyParsedFile.moneyPlaces`); absent, four. */
  readonly moneyPlaces?: ReadonlyMap<string, number>;
}

export interface KmySyncUpdated {
  /** The new mapped rows, carrying the Monize row's id: the rules pass input. */
  readonly rows: readonly MappedTransaction[];
  /** Accounts whose balance moved or whose rows changed. */
  readonly affectedAccountIds: ReadonlySet<string>;
}

async function contribution(
  manager: EntityManager,
  id: string,
  today: string,
): Promise<number> {
  const rows = (await manager.query(
    `SELECT (CASE WHEN ${LEDGER_MOVEMENT_PREDICATE} AND t.transaction_date <= $2::date
                  THEN t.amount ELSE 0 END)::text AS contribution
       FROM transactions t
      WHERE t.id = $1`,
    [id, today],
  )) as { contribution: string }[];
  return rows.length === 0 ? 0 : Number(rows[0].contribution);
}

function rowHolder(row: MappedTransaction): CategoryHolder {
  return row.isTransfer ? "transfer" : "category";
}

export async function applyKmySyncUpdates(
  manager: EntityManager,
  plans: readonly KmySyncUpdatePlan[],
  input: KmySyncUpdateInput,
): Promise<KmySyncUpdated> {
  const repo = manager.getRepository(Transaction);
  const splitRepo = manager.getRepository(TransactionSplit);
  const today = todayYMD();
  const rows: MappedTransaction[] = [];
  const affectedAccountIds = new Set<string>();
  const rowTags: TagLink[] = [];
  const splitTags: TagLink[] = [];
  const rowIds: string[] = [];
  const splitIds: string[] = [];

  for (const plan of plans) {
    for (const pair of plan.rows) {
      const { db, mapped } = pair;
      const places =
        input.moneyPlaces?.get(db.currencyCode) ?? FIAT_MONEY_DECIMALS;
      const before = await contribution(manager, db.id, today);
      await repo.update(
        { id: db.id },
        {
          transactionDate: mapped.transactionDate,
          amount: roundMoney(mapped.amount, places),
          exchangeRate:
            mapped.exchangeRate === null
              ? null
              : roundFxRate(mapped.exchangeRate),
          status: mapped.status,
          reconciledDate: mapped.reconciledDate ?? null,
          payeeId:
            mapped.payeeHandle === null
              ? null
              : (input.payeeIdByHandle.get(mapped.payeeHandle) ?? null),
          payeeName:
            mapped.payeeHandle === null
              ? null
              : (input.payeeNameByHandle.get(mapped.payeeHandle) ?? null),
          categoryId: fitMnyCategory(
            input,
            mapped.categoryHandle,
            rowHolder(mapped),
          ),
          description: mapped.description,
          referenceNumber: mapped.referenceNumber,
        },
      );
      const after = await contribution(manager, db.id, today);
      const delta = roundMoney(after - before, places);
      if (delta !== 0) {
        // The import holds the account (lockKmySyncGroups) and writes into it
        // whatever its state, as the import's own balance writes do.
        await applyAccountBalanceDelta(manager, db.accountId, delta, {
          openOnly: false,
          decimals: places,
        });
      }
      affectedAccountIds.add(db.accountId);
      rowIds.push(db.id);
      rowTags.push(
        ...tagIdsFor(mapped.tagHandles, input.tagIdByHandle).map((tagId) => ({
          rowId: db.id,
          tagId,
        })),
      );

      for (const split of pair.splits) {
        const holder: CategoryHolder =
          split.db.kind === SplitKind.TRANSFER ? "transfer" : "category";
        await splitRepo.update(
          { id: split.db.id },
          {
            categoryId:
              split.db.kind === SplitKind.INVESTMENT
                ? null
                : fitMnyCategory(input, split.mapped.categoryHandle, holder),
            amount: roundMoney(split.mapped.amount, places),
            memo: split.mapped.memo,
          },
        );
        if (split.db.transferAccountId) {
          affectedAccountIds.add(split.db.transferAccountId);
        }
        splitIds.push(split.db.id);
        splitTags.push(
          ...tagIdsFor(split.mapped.tagHandles, input.tagIdByHandle).map(
            (tagId) => ({ rowId: split.db.id, tagId }),
          ),
        );
      }

      // The mapped row as the rules pass sees it: the Monize row it now is.
      rows.push({
        ...mapped,
        id: db.id,
        linkedTransactionId: db.linkedTransactionId,
      });
    }
  }

  // Tags are replaced with the file's, on the rows and on their splits.
  if (rowIds.length > 0) {
    await manager.query(
      `DELETE FROM transaction_tags WHERE transaction_id = ANY($1)`,
      [rowIds],
    );
    await writeTransactionTagLinks(manager, rowTags);
  }
  if (splitIds.length > 0) {
    await manager.query(
      `DELETE FROM transaction_split_tags WHERE transaction_split_id = ANY($1)`,
      [splitIds],
    );
    await writeSplitTagLinks(manager, splitTags);
  }

  return { rows, affectedAccountIds };
}
