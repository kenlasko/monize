import type { DuplicateCandidate } from "../import-preview/possible-duplicates";
import { sumMoney } from "../common/round.util";
import type { TransactionStatus } from "../transactions/entities/transaction.entity";
import cases from "./bank-sync-balance-cases.json";
import { bankRowBalanceEffects } from "./bank-sync-balance-effects";

/** A case row's existing transaction as the matcher hands it over. */
const candidate = (
  existing: NonNullable<(typeof cases.rows)[number]["existing"]>,
  amount: string,
): DuplicateCandidate => ({
  id: "tx-existing",
  transactionDate: existing.date,
  // The bank's own amount, unless the case is a pair picked by hand.
  amount: Number(existing.amount ?? amount),
  payeeName: null,
  categoryName: null,
  description: null,
  referenceNumber: null,
  status: existing.status as TransactionStatus,
  isTransfer: existing.isTransfer,
  isSplit: existing.isSplit,
  transferAccountName: null,
  transferAccountId: null,
  externalId: null,
});

describe("bankRowBalanceEffects", () => {
  beforeAll(() => {
    jest.useFakeTimers().setSystemTime(new Date(`${cases.today}T12:00:00`));
  });
  afterAll(() => {
    jest.useRealTimers();
  });

  it.each(cases.rows)("says what each decision about $key adds", (row) => {
    expect(
      bankRowBalanceEffects(
        { amount: row.amount, transactionDate: row.date },
        row.existing ? candidate(row.existing, row.amount) : undefined,
      ),
    ).toEqual(row.effects);
  });

  // The cases the dialog is held to add up from these same effects.
  it.each(cases.selections)("adds up: $name", (selection) => {
    const byKey = new Map(cases.rows.map((row) => [row.key, row.effects]));
    const effects = [
      ...selection.importKeys.map((key) => byKey.get(key)?.import),
      ...selection.mergeKeys.map(
        (key) => (byKey.get(key) as { merge?: string } | undefined)?.merge,
      ),
      ...selection.replaceKeys.map(
        (key) => (byKey.get(key) as { replace?: string } | undefined)?.replace,
      ),
    ];
    expect(effects).not.toContain(undefined);
    expect(
      sumMoney([cases.monizeBalance, ...effects].map(Number), 4).toFixed(4),
    ).toBe(selection.balanceAfter);
  });

  it("answers nothing for a row the sync would not write", () => {
    expect(
      bankRowBalanceEffects({ amount: null, transactionDate: "2026-09-10" }),
    ).toBeNull();
    expect(
      bankRowBalanceEffects({ amount: "-1.0000", transactionDate: null }),
    ).toBeNull();
  });
});
