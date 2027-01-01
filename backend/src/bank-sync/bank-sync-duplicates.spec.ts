import type { EntityManager } from "typeorm";
import { AccountType } from "../accounts/entities/account.entity";
import { addDaysYMD } from "../common/date-utils";
import { NO_BANK_OPERATION } from "./bank-operation";
import { findBankRowDuplicates } from "./bank-sync-duplicates";
import type { PlannedBankRow } from "./bank-transaction-planner";

const week = (day: number) => addDaysYMD("2026-11-02", day);

function bankRow(day: number, amount = -42.5): PlannedBankRow {
  return {
    externalKey: `key-${day}`,
    legacyKeys: null,
    transactionDate: week(day),
    amount,
    payeeText: "Gym",
    description: null,
    referenceNumber: null,
    direction: amount < 0 ? "debit" : "credit",
    operation: { ...NO_BANK_OPERATION },
  };
}

/** What the candidate query answers for a register entry. */
const recorded = (day: number, amount = "-42.50000000") => ({
  id: `week-${day}`,
  transaction_date: week(day),
  amount,
  status: "CLEARED",
  is_transfer: false,
  is_split: false,
  external_id: null,
});

async function pair(
  rows: PlannedBankRow[],
  existing: object[],
  accountType: AccountType = AccountType.CHEQUING,
) {
  const query = jest.fn().mockResolvedValue(existing);
  const pairs = await findBankRowDuplicates(
    { query } as unknown as EntityManager,
    "user-1",
    { id: "acc-1", accountType },
    rows,
  );
  return {
    pairs: Object.fromEntries([...pairs].map(([key, { id }]) => [key, id])),
    params: query.mock.calls[0][1] as unknown[],
  };
}

describe("findBankRowDuplicates (docs/specs/import-duplicate-review.md section 2)", () => {
  // The bank books each one two days after the register's date.
  const series = [2, 9, 16, 23].map((day) => bankRow(day));

  it("pairs a weekly series with its own entries", async () => {
    const { pairs } = await pair(
      series,
      [0, 7, 14, 21].map((d) => recorded(d)),
    );
    expect(pairs).toEqual({
      "key-2": "week-0",
      "key-9": "week-7",
      "key-16": "week-14",
      "key-23": "week-21",
    });
  });

  it("leaves the newest new when the register does not have it", async () => {
    const { pairs } = await pair(
      series,
      [0, 7, 14].map((d) => recorded(d)),
    );
    expect(pairs).toEqual({
      "key-2": "week-0",
      "key-9": "week-7",
      "key-16": "week-14",
    });
  });

  it("reads and pairs a card refund 14 days after it was entered", async () => {
    const { pairs, params } = await pair(
      [bankRow(14, 42.5)],
      [recorded(0, "42.50000000")],
      AccountType.CREDIT_CARD,
    );
    expect(pairs).toEqual({ "key-14": "week-0" });
    expect(params.slice(2, 4)).toEqual([week(0), week(28)]);
  });

  it("does not pair a charge on the same card 11 days apart", async () => {
    const { pairs } = await pair(
      [bankRow(11)],
      [recorded(0)],
      AccountType.CREDIT_CARD,
    );
    expect(pairs).toEqual({});
  });
});
