import { MnyDatabase } from "../msisam/open-mny";
import { MnyBillData, readBillData } from "./read-bills";
import { MnyInvestmentData, readInvestmentData } from "./read-investments";
import { MnyReferenceData, readReferenceData } from "./read-reference";
import { MnyTransactionData, readTransactionData } from "./read-transactions";
import { TableAvailability } from "./table-reader";
import { recogniseUnflaggedWatchAccounts } from "./watch-accounts";

/**
 * Reads every table the import needs out of an open Money file.
 *
 * This is the last layer that knows about Jet: mappers take `MnyTables` and
 * produce Monize entities without touching `mdb-reader`.
 */
export interface MnyTables {
  readonly reference: MnyReferenceData;
  readonly transactions: MnyTransactionData;
  readonly investments: MnyInvestmentData;
  readonly bills: MnyBillData;
  /** What each table supplied, for the preview's "this file lacks X" notices. */
  readonly availability: readonly TableAvailability[];
}

export function readMnyTables(db: MnyDatabase): MnyTables {
  const read = readReferenceData(db);
  const transactions = readTransactionData(db);
  const investments = readInvestmentData(db);
  const bills = readBillData(db);
  const reference: MnyReferenceData = {
    ...read,
    accounts: recogniseUnflaggedWatchAccounts(
      read.accounts,
      transactions.transactions,
      investments.lots,
      recordsColumn(read.availability, "ACCT", "watch"),
    ),
  };

  return {
    reference,
    transactions,
    investments,
    bills,
    availability: [
      ...reference.availability,
      ...transactions.availability,
      ...investments.availability,
      bills.availability,
    ],
  };
}

/** Whether the file has `table` and a column for `field` in it. */
function recordsColumn(
  availability: readonly TableAvailability[],
  table: string,
  field: string,
): boolean {
  const entry = availability.find((candidate) => candidate.table === table);
  return entry?.present === true && !entry.missingFields.includes(field);
}

/** Tables this Money version does not have at all. */
export function missingTables(tables: MnyTables): string[] {
  // Two readers can read one table (`TRN` for transactions and, in a file
  // without `BILL`, for its series), so a table is named once.
  return [
    ...new Set(
      tables.availability
        .filter((entry) => !entry.present)
        .map((entry) => entry.table),
    ),
  ];
}

/** Fields that fell back to a default because no source column was present. */
export function missingFields(tables: MnyTables): string[] {
  return [
    ...new Set(
      tables.availability
        .filter((entry) => entry.present)
        .flatMap((entry) =>
          entry.missingFields.map((field) => `${entry.table}.${field}`),
        ),
    ),
  ];
}
