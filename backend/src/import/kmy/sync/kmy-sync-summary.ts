import { EntityManager } from "typeorm";
import {
  FIAT_MONEY_DECIMALS,
  roundToDecimals,
} from "../../../common/round.util";
import type { MnyParsedFile } from "../../mny/mny-parser.service";
import type {
  KmySyncConflictReason,
  KmySyncCounts,
  KmySyncOutcome,
} from "./kmy-sync-classify";
import {
  KmySyncDbRows,
  KmySyncRowIds,
  kmySyncGroupOf,
  readKmySyncRows,
} from "./kmy-sync-fingerprint";
import type { KmySyncMode } from "./kmy-sync-mode";
import type { KmySyncSession } from "./kmy-sync-session";
import { readKmySyncKeyRows } from "./kmy-sync-store";

/**
 * What a KMyMoney upload does to the profile, as the review step shows it
 * before the import and the result shows it after (docs/specs/kmymoney-sync.md
 * section 7). The preview and the commit build it from the same classifier;
 * the commit's is the one that was written.
 */

/** Lists are capped; the counts are exact. */
export const KMY_SYNC_LIST_LIMIT = 200;

export interface KmySyncRowSummary {
  readonly reason: KmySyncConflictReason | "deletedInKmy";
  /** What Monize has (YYYY-MM-DD, its account, amount and payee). */
  readonly date: string;
  readonly accountName: string;
  /** Null when Monize has no figure: every row gone, or no investment total. */
  readonly amount: number | null;
  readonly currencyCode: string;
  readonly payeeName: string | null;
  /** What KMyMoney now has; null for a transaction it deleted. */
  readonly kmyDate: string | null;
  readonly kmyAmount: number | null;
  readonly kmyPayeeName: string | null;
}

export interface KmySyncOpeningBalanceDiffers {
  readonly accountName: string;
  readonly kmyAmount: number;
  readonly monizeAmount: number;
  readonly currencyCode: string;
}

export interface KmySyncScheduleBehind {
  readonly name: string;
  readonly kmyNextDueDate: string;
  readonly monizeNextDueDate: string;
}

export interface KmySyncResult {
  readonly mode: KmySyncMode;
  /** ISO, sync mode only. */
  readonly lastSyncedAt: string | null;
  /** ISO: another KMyMoney file this profile synced (`kmySyncOtherFile`). */
  readonly otherFileSyncedAt: string | null;
  /** The keyless marker is present and the mode is not sync (spec 6.3). */
  readonly needsStartFresh: boolean;
  /**
   * Keys of the parsed accounts an earlier import of this file mapped: always
   * imported, in the Monize account's currency (6.4), so the review step shows
   * their box ticked and fixed.
   */
  readonly mappedAccountKeys: readonly string[];
  readonly counts: KmySyncCounts;
  readonly conflicts: readonly KmySyncRowSummary[];
  readonly deletedInKmy: readonly KmySyncRowSummary[];
  readonly openingBalanceDiffers: readonly KmySyncOpeningBalanceDiffers[];
  readonly schedulesBehind: readonly KmySyncScheduleBehind[];
}

type ReportedOutcome = Extract<
  KmySyncOutcome,
  { kind: "conflict" } | { kind: "deletedInKmy" }
>;

function byDateThenAccount(a: KmySyncRowSummary, b: KmySyncRowSummary): number {
  return (
    a.date.localeCompare(b.date) || a.accountName.localeCompare(b.accountName)
  );
}

/** The row a person recognises a group by: the first with splits, else the first. */
function summaryRow(
  rows: KmySyncDbRows,
  ids: KmySyncRowIds,
): {
  date: string;
  accountId: string;
  amount: number | null;
  currencyCode: string;
  payeeName: string | null;
} | null {
  const group = kmySyncGroupOf(rows, ids);
  const row =
    group.transactions.find((candidate) => candidate.splits.length > 0) ??
    group.transactions[0];
  if (row) {
    return {
      date: row.transactionDate,
      accountId: row.accountId,
      amount: Number(row.amount),
      currencyCode: row.currencyCode,
      payeeName: row.payeeName,
    };
  }
  const investment = group.investments[0];
  return investment
    ? {
        date: investment.transactionDate,
        accountId: investment.accountId,
        amount:
          investment.totalAmount === null
            ? null
            : Number(investment.totalAmount),
        currencyCode: "",
        payeeName: null,
      }
    : null;
}

export async function summarizeKmySync(
  manager: EntityManager,
  userId: string,
  parsed: MnyParsedFile,
  session: KmySyncSession,
): Promise<KmySyncResult> {
  const reported = session.classification.outcomes.filter(
    (outcome): outcome is ReportedOutcome =>
      outcome.kind === "conflict" || outcome.kind === "deletedInKmy",
  );
  const keyRows = await readKmySyncKeyRows(
    manager,
    reported.map((outcome) => outcome.stored.id),
  );
  const rows = await readKmySyncRows(manager, {
    transactionIds: [...keyRows.values()].flatMap((ids) => ids.transactionIds),
    investmentIds: [...keyRows.values()].flatMap((ids) => ids.investmentIds),
  });
  const accountIds = [
    ...new Set([
      ...[...rows.transactions.values()].map((row) => row.accountId),
      ...[...rows.investments.values()].map((row) => row.accountId),
    ]),
  ];
  const accounts =
    accountIds.length === 0
      ? []
      : ((await manager.query(
          `SELECT id, name, currency_code FROM accounts WHERE id = ANY($1) AND user_id = $2`,
          [accountIds, userId],
        )) as { id: string; name: string; currency_code: string }[]);
  const accountById = new Map(accounts.map((row) => [row.id, row]));

  const conflicts: KmySyncRowSummary[] = [];
  const deletedInKmy: KmySyncRowSummary[] = [];
  for (const outcome of reported) {
    const ids = keyRows.get(outcome.stored.id);
    const monize = ids ? summaryRow(rows, ids) : null;
    const account = monize ? accountById.get(monize.accountId) : undefined;
    const mapped = session.mappedGroups.get(outcome.key);
    // The KMyMoney row on the same account as the Monize row shown, so the
    // two figures side by side are one row's (a transfer's legs differ).
    const kmyRow =
      mapped?.transactions.find(
        (row) =>
          monize !== null &&
          session.mapped.accountIdByKey.get(row.accountKey) ===
            monize.accountId,
      ) ?? mapped?.transactions[0];
    const kmyInvestment = mapped?.investments[0];
    const summary: KmySyncRowSummary = {
      reason: outcome.kind === "conflict" ? outcome.reason : "deletedInKmy",
      date: monize?.date ?? "",
      accountName: account?.name ?? "",
      amount: monize?.amount ?? null,
      currencyCode: monize?.currencyCode || account?.currency_code || "",
      payeeName: monize?.payeeName ?? null,
      kmyDate:
        kmyRow?.transactionDate ?? kmyInvestment?.transactionDate ?? null,
      kmyAmount: kmyRow?.amount ?? kmyInvestment?.totalAmount ?? null,
      kmyPayeeName:
        kmyRow?.payeeHandle === null || kmyRow?.payeeHandle === undefined
          ? null
          : (parsed.payees.nameByHandle.get(kmyRow.payeeHandle) ?? null),
    };
    (outcome.kind === "conflict" ? conflicts : deletedInKmy).push(summary);
  }

  return {
    mode: session.resolution.mode,
    lastSyncedAt: session.resolution.lastSyncedAt,
    otherFileSyncedAt: session.resolution.otherFileSyncedAt,
    needsStartFresh: session.resolution.needsStartFresh,
    mappedAccountKeys: [...session.mapped.accountIdByKey.keys()],
    counts: session.classification.counts,
    conflicts: conflicts.sort(byDateThenAccount).slice(0, KMY_SYNC_LIST_LIMIT),
    deletedInKmy: deletedInKmy
      .sort(byDateThenAccount)
      .slice(0, KMY_SYNC_LIST_LIMIT),
    openingBalanceDiffers: await openingBalancesDiffering(
      manager,
      userId,
      parsed,
      session,
    ),
    schedulesBehind: await schedulesBehind(manager, userId, parsed, session),
  };
}

/**
 * Spec 6.5: a mapped account whose file opening balance differs from Monize's
 * is reported with both figures and not changed.
 */
async function openingBalancesDiffering(
  manager: EntityManager,
  userId: string,
  parsed: MnyParsedFile,
  session: KmySyncSession,
): Promise<KmySyncOpeningBalanceDiffers[]> {
  const mapped = session.mapped.accountIdByKey;
  if (mapped.size === 0) return [];
  const rows = (await manager.query(
    `SELECT id, opening_balance::text AS opening_balance
       FROM accounts WHERE id = ANY($1) AND user_id = $2`,
    [[...new Set(mapped.values())], userId],
  )) as { id: string; opening_balance: string | null }[];
  const openingById = new Map(
    rows.map((row) => [row.id, Number(row.opening_balance ?? 0)]),
  );
  return parsed.accounts.accounts.flatMap((account) => {
    const id = mapped.get(account.key);
    const monize = id === undefined ? undefined : openingById.get(id);
    if (monize === undefined) return [];
    const places =
      parsed.moneyPlaces?.get(account.currencyCode) ?? FIAT_MONEY_DECIMALS;
    return roundToDecimals(account.openingBalance - monize, places) === 0
      ? []
      : [
          {
            accountName: account.name,
            kmyAmount: account.openingBalance,
            monizeAmount: monize,
            currencyCode: account.currencyCode,
          },
        ];
  });
}

/**
 * Spec 6.4: a mapped bill is not advanced; one whose KMyMoney next due date is
 * later than Monize's is reported, so a person does not post an occurrence
 * KMyMoney already entered.
 */
async function schedulesBehind(
  manager: EntityManager,
  userId: string,
  parsed: MnyParsedFile,
  session: KmySyncSession,
): Promise<KmySyncScheduleBehind[]> {
  const mapped = session.mapped.billIdByHandle;
  if (mapped.size === 0) return [];
  // The next occurrence's date, its override's when it has one: the date the
  // schedule will actually post on (INV-OCCURRENCE-003), not the raw column.
  // The same rule ScheduledOccurrenceService applies to place the next
  // occurrence (the override whose original date is the cursor). Only the
  // date is read, never an amount, so the occurrence service's pricing and
  // provider dependencies are not pulled into the import for it.
  const rows = (await manager.query(
    `SELECT s.id, s.name,
            TO_CHAR(COALESCE(o.override_date, s.next_due_date), 'YYYY-MM-DD') AS next_due_date
       FROM scheduled_transactions s
       LEFT JOIN scheduled_transaction_overrides o
         ON o.scheduled_transaction_id = s.id AND o.original_date = s.next_due_date
      WHERE s.id = ANY($1) AND s.user_id = $2`,
    [[...new Set(mapped.values())], userId],
  )) as { id: string; name: string; next_due_date: string }[];
  const byId = new Map(rows.map((row) => [row.id, row]));
  return parsed.bills.bills.flatMap((bill) => {
    const id = mapped.get(bill.handle);
    const monize = id === undefined ? undefined : byId.get(id);
    return monize && bill.nextDueDate > monize.next_due_date
      ? [
          {
            name: monize.name,
            kmyNextDueDate: bill.nextDueDate,
            monizeNextDueDate: monize.next_due_date,
          },
        ]
      : [];
  });
}
