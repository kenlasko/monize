import { TransactionStatus } from "./entities/transaction-status.enum";
import {
  isLinkableForDelivery,
  rematchDatesForCreate,
  rematchDatesForUpdate,
  type DeliveryMatchedValues,
} from "./delivery-rematch-dates";

const row = (over: Partial<DeliveryMatchedValues> = {}) => ({
  transactionDate: "2026-01-15",
  payeeId: "payee-1",
  payeeName: "Shop",
  referenceNumber: null,
  status: TransactionStatus.UNRECONCILED,
  isTransfer: false,
  ...over,
});

describe("delivery rematch dates", () => {
  it("names a plain row linkable, and neither a transfer nor a VOID row", () => {
    expect(isLinkableForDelivery(row())).toBe(true);
    expect(isLinkableForDelivery(row({ isTransfer: true }))).toBe(false);
    expect(isLinkableForDelivery(row({ status: TransactionStatus.VOID }))).toBe(
      false,
    );
  });

  it("rematches a create around the new row's date, only when it is linkable", () => {
    expect(rematchDatesForCreate(row())).toEqual(["2026-01-15"]);
    expect(rematchDatesForCreate(row({ isTransfer: true }))).toEqual([]);
    expect(
      rematchDatesForCreate(row({ status: TransactionStatus.VOID })),
    ).toEqual([]);
  });

  it.each([
    ["the payee", { payeeId: "payee-2" }],
    ["the payee name", { payeeName: "Other shop" }],
    ["the Ref #", { referenceNumber: "ORDER-1234" }],
  ])("rematches an edit of %s around the row's date", (_label, after) => {
    expect(rematchDatesForUpdate(row(), row(after))).toEqual(["2026-01-15"]);
  });

  it("rematches a date change around both dates", () => {
    expect(
      rematchDatesForUpdate(row(), row({ transactionDate: "2026-02-20" })),
    ).toEqual(["2026-01-15", "2026-02-20"]);
  });

  it("rematches a VOID crossing around the date the row was linkable on, either way", () => {
    const voided = row({ status: TransactionStatus.VOID });
    expect(rematchDatesForUpdate(row(), voided)).toEqual(["2026-01-15"]);
    expect(rematchDatesForUpdate(voided, row())).toEqual(["2026-01-15"]);
  });

  it("does not rematch a status change that keeps the row linkable, or values matching never reads", () => {
    expect(
      rematchDatesForUpdate(row(), row({ status: TransactionStatus.CLEARED })),
    ).toEqual([]);
    expect(
      rematchDatesForUpdate(row(), { ...row(), amount: 10 } as never),
    ).toEqual([]);
  });

  it("does not rematch an edit of a row linkable on neither side", () => {
    const transfer = row({ isTransfer: true });
    expect(
      rematchDatesForUpdate(transfer, {
        ...transfer,
        referenceNumber: "X1234",
      }),
    ).toEqual([]);
  });

  it("compares by value: a date resent with a time is no change", () => {
    expect(
      rematchDatesForUpdate(
        row(),
        row({ transactionDate: "2026-01-15T00:00:00" }),
      ),
    ).toEqual([]);
  });
});
