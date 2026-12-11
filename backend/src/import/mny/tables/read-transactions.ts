import {
  MnyTransaction,
  MnyTransactionSplit,
  MnyTransfer,
} from "../model/mny-rows";
import {
  toAmount,
  toDate,
  toHandle,
  toInteger,
  toOptionalText,
} from "../model/mny-values";
import { MNY_TRANSACTION_FLAG } from "../model/mny-model";
import { MnyFileFormat } from "../model/mny-money99";
import { MONEY2000_CASH_PAIR_ACTIONS } from "../model/mny-money2000";
import { MnyActionCodes } from "../model/mny-actions";
import { MnyDatabase } from "../msisam/open-mny";
import {
  adaptMoney99Transactions,
  collapseCashPairs,
} from "./money99-transactions";
import {
  keepsSeriesInTransactions,
  pendingInstanceHandles,
} from "./template-bills";
import { RowSpec, TableAvailability, readTableByName } from "./table-reader";

/**
 * Readers for `TRN`, `TRN_SPLIT` and `TRN_XFER`.
 *
 * The version aliases live here: Money Plus moved the payee handle from `hpay`
 * to `lHpay`, and the classification handles from `hcls1` / `hcls2` to
 * `lHcls1` / `lHcls2`. A file has exactly one of each pair, so reading only the
 * old name silently drops every payee on a Money Plus file -- the newest name
 * is therefore listed first.
 *
 * A Money 97-99 file differs by more than names, and its rows are rewritten
 * into the Money 2001+ shape here (`adaptMoney99Transactions`), so no mapper
 * has to know which format it is reading -- except for the action table, which
 * the mappers look up by `format`.
 *
 * A Money 2000 / 2001 MSISAM file has no `BILL` table either, and keeps each
 * series' pending instance in `TRN` beside the postings, as Money 99 does. Its
 * `grftt` bits for that are not Money 99's or Money Plus's, so the instance is
 * found by the template's `htrnSrc` link instead (`markPendingInstances`).
 */

const TRANSACTION_SPEC: RowSpec<MnyTransaction> = {
  handle: { from: "htrn", as: toHandle },
  account: { from: "hacct", as: toHandle },
  linkedAccount: { from: "hacctLink", as: toHandle },
  payee: { from: ["lHpay", "hpay"], as: toHandle },
  category: { from: "hcat", as: toHandle },
  security: { from: "hsec", as: toHandle },
  date: { from: "dt", as: toDate },
  amount: { from: "amt", as: toAmount },
  clearedStatus: { from: "cs", as: toInteger },
  flags: { from: "grftt", as: toInteger },
  action: { from: "act", as: (value) => toInteger(value, -1) },
  frequency: { from: "frq", as: (value) => toInteger(value, -1) },
  reference: { from: "szId", as: toOptionalText },
  memo: { from: "mMemo", as: toOptionalText },
  billSeries: { from: "hbillHead", as: toHandle },
  // Money writes -1 for "no classification", which `toHandle` reads as null.
  classification1: { from: ["lHcls1", "hcls1"], as: toHandle },
  classification2: { from: ["lHcls2", "hcls2"], as: toHandle },
};

const SPLIT_SPEC: RowSpec<MnyTransactionSplit> = {
  child: { from: "htrn", as: toHandle },
  parent: { from: "htrnParent", as: toHandle },
  position: { from: "iSplit", as: toInteger },
};

const TRANSFER_SPEC: RowSpec<MnyTransfer> = {
  from: { from: "htrnFrom", as: toHandle },
  to: { from: "htrnLink", as: toHandle },
};

export interface MnyTransactionData {
  /** The file's on-disk format: Money 97-99's Jet 3, or MSISAM. */
  readonly format: MnyFileFormat;
  /** Which numbering `TRN.act` is in; see `mapInvestmentAction`. */
  readonly actionCodes: MnyActionCodes;
  readonly transactions: MnyTransaction[];
  readonly splits: MnyTransactionSplit[];
  readonly transfers: MnyTransfer[];
  readonly availability: readonly TableAvailability[];
}

/**
 * Which numbering the file's `TRN.act` codes are in. Money 97-99 is its own;
 * an MSISAM file without `BILL` is Money 2000 or 2001, numbered as Money 99
 * is (`mny-money2000.ts` has the evidence); every other MSISAM file is Money
 * Plus numbered. The same `BILL` test that tells Money 2002 from 2001
 * (`detectEra`, `keepsSeriesInTransactions`).
 */
export function actionCodesOf(db: MnyDatabase): MnyActionCodes {
  if (db.format === "jet3") {
    return "money99";
  }
  return keepsSeriesInTransactions(db) ? "money2000" : "moneyPlus";
}

export function readTransactionData(db: MnyDatabase): MnyTransactionData {
  const transactions = readTableByName(db, "TRN", TRANSACTION_SPEC);
  const splits = readTableByName(db, "TRN_SPLIT", SPLIT_SPEC);
  const transfers = readTableByName(db, "TRN_XFER", TRANSFER_SPEC);
  const actionCodes = actionCodesOf(db);

  const rows =
    db.format === "jet3"
      ? adaptMoney99Transactions(transactions.rows, transfers.rows)
      : actionCodes === "money2000"
        ? collapseCashPairs(
            markPendingInstances(
              transactions.rows,
              splits.rows,
              transfers.rows,
              pendingInstanceHandles(db),
            ),
            transfers.rows,
            MONEY2000_CASH_PAIR_ACTIONS,
          )
        : { transactions: transactions.rows, transfers: transfers.rows };

  return {
    format: db.format,
    actionCodes,
    transactions: rows.transactions,
    splits: splits.rows,
    transfers: rows.transfers,
    availability: [
      transactions.availability,
      splits.availability,
      transfers.availability,
    ],
  };
}

/**
 * Flags each series' pending instance as unposted, in the Money Plus layout
 * `isUnpostedRow` reads, so no mapper imports it as a posting. The rest of the
 * same unposted occurrence is flagged with it, as Money Plus flags every row
 * of one itself: the `TRN_SPLIT` children of every flagged row, and the other
 * side of every `TRN_XFER` pair a flagged row is in (a scheduled transfer's
 * receiving leg, a split payment's loan-account leg), repeated until nothing
 * new is reached, so a receiving leg that is itself split, and its children's
 * own transfer legs, go with it. The walk only goes down a split, never up to
 * a parent, so it cannot reach a posted row through a shared ancestor.
 */
export function markPendingInstances(
  transactions: readonly MnyTransaction[],
  splits: readonly MnyTransactionSplit[],
  transfers: readonly MnyTransfer[],
  pending: ReadonlySet<number>,
): MnyTransaction[] {
  if (pending.size === 0) {
    return [...transactions];
  }
  const unposted = new Set(pending);
  const links: Array<readonly [number, number]> = [];
  for (const split of splits) {
    if (split.parent !== null && split.child !== null) {
      links.push([split.parent, split.child]);
    }
  }
  for (const transfer of transfers) {
    if (transfer.from !== null && transfer.to !== null) {
      links.push([transfer.from, transfer.to], [transfer.to, transfer.from]);
    }
  }
  for (let grew = true; grew;) {
    grew = false;
    for (const [from, to] of links) {
      if (unposted.has(from) && !unposted.has(to)) {
        unposted.add(to);
        grew = true;
      }
    }
  }
  return transactions.map((row) =>
    row.handle !== null && unposted.has(row.handle)
      ? { ...row, flags: row.flags | MNY_TRANSACTION_FLAG.UNPOSTED }
      : row,
  );
}
