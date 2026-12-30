import type { EntityManager } from "typeorm";
import { returnedRows } from "../common/db/query-result";
import {
  loadDuplicateCandidates,
  matchPossibleDuplicates,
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

/** A row of the file that may pay a scheduled transaction. */
export interface ScheduledMatchCandidate {
  /** Its position in the parsed file, 0-based. */
  row: number;
  /** The account the file says the money went to; null when it says none. */
  paysInto: string | null;
}

/** What the import would do with the file, as far as its rows' match goes. */
export interface ScheduledMatchFile {
  accountId: string;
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
  pairedIds: ReadonlyMap<number, string>;
}

/**
 * The rows that may pay a scheduled transaction
 * (docs/specs/import-scheduled-match.md section 3): not in the account yet, and
 * not the second copy of a bank row the file repeats. A transfer or a loan
 * payment is left out of the duplicate check, so it is held to the account
 * here, and has to pay the account the file names.
 */
export async function scheduledMatchCandidates(
  m: EntityManager,
  userId: string,
  file: ScheduledMatchFile,
): Promise<ScheduledMatchCandidate[]> {
  const { rows, pairedIds } = file;
  const { incoming, heldKeys } = fileDuplicateIncoming(
    rows,
    file.heldExternalIds,
    loanCategoryNames(file.categoryMappings),
  );
  const ordinary = incoming
    .filter(({ ref }) => !pairedIds.has(ref))
    .map(({ ref }) => ({ row: ref, paysInto: null }));
  const transfers = transferRows(file);
  const found = [
    ...ordinary,
    ...(transfers.length === 0
      ? []
      : await notInAccount(m, userId, file, transfers, heldKeys)),
  ].sort((a, b) => a.row - b.row);
  return withoutRepeats(rows, found);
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
 * date, and no estimated leg on the date, which the row would confirm
 * (`matchPendingTransfer`).
 */
async function notInAccount(
  m: EntityManager,
  userId: string,
  { accountId, rows, pairedIds }: ScheduledMatchFile,
  transfers: readonly ScheduledMatchCandidate[],
  heldKeys: ReadonlySet<string>,
): Promise<ScheduledMatchCandidate[]> {
  const incoming = transfers.map(({ row }) => ({
    ref: row,
    date: rows[row].date,
    amount: rows[row].amount,
  }));
  const candidates = await loadDuplicateCandidates(
    m,
    userId,
    accountId,
    incoming,
    { excludeBankSynced: false },
  );
  const taken = new Set(pairedIds.values());
  const recorded = matchPossibleDuplicates(
    incoming,
    candidates.filter(
      ({ id, externalId }) =>
        !taken.has(id) && (externalId === null || !heldKeys.has(externalId)),
    ),
  );
  const estimated = new Set(
    returnedRows<{ d: string }>(
      await m.query(
        `SELECT DISTINCT TO_CHAR(t.transaction_date, 'YYYY-MM-DD') AS d
           FROM transactions t
          WHERE t.user_id = $1
            AND t.account_id = $2
            AND t.is_transfer = true
            AND ${PROVISIONAL_LEG_SQL}
            AND t.transaction_date = ANY($3::date[])`,
        [userId, accountId, [...new Set(incoming.map((row) => row.date))]],
      ),
    ).map((row) => row.d),
  );
  return transfers.filter(
    ({ row }) => !recorded.has(row) && !estimated.has(rows[row].date),
  );
}

/** The import writes one of the rows that carry one bank id, the first. */
function withoutRepeats(
  rows: readonly QifTransaction[],
  found: readonly ScheduledMatchCandidate[],
): ScheduledMatchCandidate[] {
  const first = new Map<string, HeldBankRow>();
  return found.filter(({ row }) => {
    const key = ofxExternalId(rows[row].fitId);
    if (key === null) return true;
    const earlier = first.get(key);
    if (earlier !== undefined) return !isSameBankRow(earlier, rows[row]);
    const { date, amount } = rows[row];
    first.set(key, { transactionDate: date, amount });
    return true;
  });
}
