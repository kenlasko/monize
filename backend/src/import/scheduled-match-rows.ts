import type { EntityManager } from "typeorm";
import type { AccountType } from "../accounts/entities/account.entity";
import { returnedRows } from "../common/db/query-result";
import {
  daysApart,
  loadDuplicateCandidates,
  matchPossibleDuplicates,
  type DuplicateCandidate,
} from "../import-preview/possible-duplicates";
import type { AccountMappingDto, CategoryMappingDto } from "./dto/import.dto";
import { fileDuplicateIncoming, loanCategoryNames } from "./import-duplicates";
import { PROVISIONAL_LEG_SQL } from "./import-provisional-leg";
import {
  isSameBankRow,
  ofxExternalId,
  type HeldBankRow,
} from "./ofx-external-id";
import type { QifTransaction } from "./qif-parser";

/**
 * How many days from a row a transaction may be dated and be taken for the row
 * itself without asking the schedules: under half a week, narrower than the
 * possible-duplicate window, so a weekly or fortnightly row is not taken for
 * the previous one and left out of the matching while its schedule stays due.
 * A transfer or a loan payment is recorded only this close. Another row paired
 * farther off may still pay an occurrence dated nearer than that transaction.
 */
const OWN_ENTRY_WINDOW_DAYS = 3;

/** A row of the file that may pay a scheduled transaction. */
export interface ScheduledMatchCandidate {
  /** Its position in the parsed file, 0-based. */
  row: number;
  /** The account the file says the money went to; null when it says none. */
  paysInto: string | null;
  /**
   * Set for a possible duplicate: the row pays an occurrence only when that is
   * dated fewer than this many days from it, and is then no possible duplicate.
   */
  closerThanDays?: number;
}

/** What the import would do with the file, as far as its rows' match goes. */
export interface ScheduledMatchFile {
  accountId: string;
  /** That account's type, which the duplicate window depends on. */
  accountType: AccountType;
  rows: readonly QifTransaction[];
  heldExternalIds: ReadonlyMap<string, HeldBankRow>;
  accountMappings: readonly Pick<
    AccountMappingDto,
    "originalName" | "accountId" | "createNew"
  >[];
  categoryMappings: readonly Pick<
    CategoryMappingDto,
    "originalName" | "isLoanCategory" | "loanAccountId"
  >[];
  /** The transaction each possible duplicate looks like, by row. */
  pairs: ReadonlyMap<
    number,
    Pick<DuplicateCandidate, "id" | "transactionDate">
  >;
}

/**
 * The rows that may pay a scheduled transaction
 * (docs/specs/import-scheduled-match.md section 3): not in the account yet, or
 * paired with a transaction far enough off that an occurrence may be nearer,
 * and not the second copy of a bank row the file repeats. A transfer or a loan
 * payment is left out of the duplicate check, so it is held to the account
 * here, and has to pay the account the file names.
 */
export async function scheduledMatchCandidates(
  m: EntityManager,
  userId: string,
  file: ScheduledMatchFile,
): Promise<ScheduledMatchCandidate[]> {
  const { rows, pairs } = file;
  const { incoming } = fileDuplicateIncoming(
    rows,
    file.heldExternalIds,
    loanCategoryNames(file.categoryMappings),
  );
  // Of the whole file, so a copy is one even when its first is in the account.
  const repeats = repeatedRows(rows);
  const ordinary = incoming
    .filter(({ ref }) => !repeats.has(ref))
    .flatMap(({ ref }): ScheduledMatchCandidate[] => {
      const pair = pairs.get(ref);
      if (pair === undefined) return [{ row: ref, paysInto: null }];
      const days = daysApart(rows[ref].date, pair.transactionDate);
      return days > OWN_ENTRY_WINDOW_DAYS
        ? [{ row: ref, paysInto: null, closerThanDays: days }]
        : [];
    });
  const transfers = transferRows(file).filter(({ row }) => !repeats.has(row));
  return [
    ...ordinary,
    ...(transfers.length === 0
      ? []
      : await notInAccount(m, userId, file, transfers)),
  ].sort((a, b) => a.row - b.row);
}

/** The transfers and loan payments that name no account still to be created. */
function transferRows(file: ScheduledMatchFile): ScheduledMatchCandidate[] {
  const loans = new Map(
    file.categoryMappings
      .filter((mapping) => mapping.isLoanCategory)
      .map((mapping) => [mapping.originalName, mapping.loanAccountId ?? null]),
  );
  const accounts = new Map(
    file.accountMappings.map((mapping) => [
      mapping.originalName.toLowerCase(),
      mapping,
    ]),
  );
  return file.rows.flatMap((row, position) => {
    if (row.void || isHeld(file, row)) return [];
    if (row.isTransfer) {
      const named = accounts.get((row.transferAccount ?? "").toLowerCase());
      // No schedule can pay an account that does not exist yet.
      if (named?.createNew) return [];
      return [{ row: position, paysInto: named?.accountId ?? null }];
    }
    const loan = row.splits?.length ? undefined : loans.get(row.category);
    return loan ? [{ row: position, paysInto: loan }] : [];
  });
}

function isHeld(file: ScheduledMatchFile, row: QifTransaction): boolean {
  const key = ofxExternalId(row.fitId);
  const holder = key === null ? undefined : file.heldExternalIds.get(key);
  return holder !== undefined && isSameBankRow(holder, row);
}

/**
 * The transfers the account does not record: none of the same amount near the
 * date, and no estimated leg the row would confirm (`matchPendingTransfer`).
 */
async function notInAccount(
  m: EntityManager,
  userId: string,
  file: ScheduledMatchFile,
  transfers: readonly ScheduledMatchCandidate[],
): Promise<ScheduledMatchCandidate[]> {
  const { accountId, accountType, rows, pairs } = file;
  const incoming = transfers.map(({ row }) => ({
    ref: row,
    date: rows[row].date,
    amount: rows[row].amount,
  }));
  const candidates = await loadDuplicateCandidates(
    m,
    userId,
    { id: accountId, accountType },
    incoming,
    { excludeBankSynced: false },
    OWN_ENTRY_WINDOW_DAYS,
  );
  // A transaction another row pairs with is that row's only this close: a
  // possible duplicate farther off leaves the leg to the transfer it records.
  const taken = new Set(
    [...pairs]
      .filter(
        ([row, pair]) =>
          daysApart(rows[row].date, pair.transactionDate) <=
          OWN_ENTRY_WINDOW_DAYS,
      )
      .map(([, pair]) => pair.id),
  );
  // A transaction that is a row imported before is that row, no other.
  const heldKeys = new Set(
    rows
      .filter((row) => isHeld(file, row))
      .map((row) => ofxExternalId(row.fitId)),
  );
  const recorded = matchPossibleDuplicates(
    incoming,
    candidates.filter(
      ({ id, externalId }) =>
        !taken.has(id) && (externalId === null || !heldKeys.has(externalId)),
    ),
    accountType,
    OWN_ENTRY_WINDOW_DAYS,
  );
  const legs = returnedRows<{ d: string; into: string; out: boolean }>(
    await m.query(
      `SELECT TO_CHAR(t.transaction_date, 'YYYY-MM-DD') AS d,
              linked.account_id AS into,
              t.amount < 0 AS out
         FROM transactions t
         JOIN transactions linked ON linked.id = t.linked_transaction_id
        WHERE t.user_id = $1
          AND t.account_id = $2
          AND t.is_transfer = true
          AND ${PROVISIONAL_LEG_SQL}
          AND t.transaction_date = ANY($3::date[])`,
      [userId, accountId, [...new Set(incoming.map((row) => row.date))]],
    ),
  );
  const estimated = new Set(
    legs.map((leg) => legKey(leg.d, leg.into, leg.out)),
  );
  return transfers.filter(({ row, paysInto }) => {
    if (recorded.has(row)) return false;
    const { date, amount, isTransfer } = rows[row];
    return !(
      isTransfer &&
      paysInto !== null &&
      estimated.has(legKey(date, paysInto, amount < 0))
    );
  });
}

const legKey = (date: string, accountId: string, out: boolean) =>
  `${date}|${accountId}|${out}`;

/** The rows whose bank id, date and amount an earlier row has: the import skips them. */
function repeatedRows(rows: readonly QifTransaction[]): ReadonlySet<number> {
  const first = new Map<string, HeldBankRow>();
  const repeats = new Set<number>();
  for (const [position, row] of rows.entries()) {
    const key = ofxExternalId(row.fitId);
    if (key === null) continue;
    const earlier = first.get(key);
    if (earlier === undefined) {
      first.set(key, { transactionDate: row.date, amount: row.amount });
    } else if (isSameBankRow(earlier, row)) {
      repeats.add(position);
    }
  }
  return repeats;
}
