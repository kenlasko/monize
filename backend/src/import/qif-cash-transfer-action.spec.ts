import { parseCsv } from "./csv-parser";
import { qifCashTransferAmount } from "./qif-cash-transfer-action";

/** Which way a cash transfer row's money goes (issue #3302). */
describe("qifCashTransferAmount", () => {
  const naming = { isTransfer: true, transferAccount: "Savings" };

  it.each([
    ["XOut", 100, -100],
    ["XOut", -135, 135],
    ["WithdrwX", 100, -100],
    ["Withdrw", -135, 135],
    ["XIn", 100, 100],
    ["XIn", -135, -135],
    ["Cash", -100, -100],
    ["ContribX", 100, 100],
  ])("signs a %s of %d naming an account as %d", (action, amount, expected) => {
    expect(qifCashTransferAmount({ action, amount, ...naming })).toBe(expected);
  });

  it.each([100, -100])(
    "takes an XOut of %d out of the account when it names no other",
    (amount) => {
      const row = { action: "XOut", amount };
      expect(qifCashTransferAmount(row)).toBe(-100);
      expect(
        qifCashTransferAmount({
          ...row,
          isTransfer: false,
          transferAccount: "",
        }),
      ).toBe(-100);
    },
  );

  it.each([0, null, undefined])("reads an amount of %p as zero", (amount) => {
    expect(qifCashTransferAmount({ action: "XOut", amount, ...naming })).toBe(
      0,
    );
  });

  it("leaves a CSV withdrawal a withdrawal: the parser has already signed it", () => {
    const { transactions } = parseCsv(
      "Date,Action,Amount\n02/12/2024,Withdrawal,-100.00\n",
      {
        date: 0,
        amount: 2,
        dateFormat: "MM/DD/YYYY",
        hasHeader: true,
        delimiter: ",",
        investmentMode: true,
        actionColumn: 1,
      },
    );
    expect(transactions[0]).toMatchObject({ action: "xout", amount: -100 });
    expect(qifCashTransferAmount(transactions[0])).toBe(-100);
  });
});
