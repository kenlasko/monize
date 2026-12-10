import { BadRequestException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { AccountType } from "./entities/account.entity";
import { assertOffsetLoanAccount } from "./loan-offset-account";

describe("assertOffsetLoanAccount", () => {
  const loan = {
    id: "loan-1",
    userId: "user-1",
    accountType: AccountType.MORTGAGE,
    currencyCode: "AUD",
    isClosed: false,
  };
  const managerFinding = (row: unknown) =>
    ({ findOne: jest.fn().mockResolvedValue(row) }) as unknown as EntityManager;
  const savings = {
    id: "acc-1",
    accountType: AccountType.SAVINGS,
    currencyCode: "AUD",
  };

  it("accepts a savings or transaction account offsetting an open loan in its currency", async () => {
    await expect(
      assertOffsetLoanAccount(
        managerFinding(loan),
        "user-1",
        savings,
        "loan-1",
      ),
    ).resolves.toBeUndefined();
    await expect(
      assertOffsetLoanAccount(
        managerFinding({ ...loan, accountType: AccountType.LOAN }),
        "user-1",
        { ...savings, accountType: AccountType.CHEQUING },
        "loan-1",
      ),
    ).resolves.toBeUndefined();
  });

  it.each([
    [
      "a credit card as the offset",
      { ...savings, accountType: AccountType.CREDIT_CARD },
      loan,
    ],
    ["a loan the caller does not own", savings, null],
    ["a closed loan", savings, { ...loan, isClosed: true }],
    [
      "a line of credit as the loan",
      savings,
      { ...loan, accountType: AccountType.LINE_OF_CREDIT },
    ],
    ["a loan in another currency", savings, { ...loan, currencyCode: "USD" }],
  ])("refuses %s", async (_label, offset, found) => {
    await expect(
      assertOffsetLoanAccount(
        managerFinding(found),
        "user-1",
        offset,
        "loan-1",
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("refuses the account offsetting itself without reading it", async () => {
    const m = managerFinding(loan);
    await expect(
      assertOffsetLoanAccount(
        m,
        "user-1",
        { ...savings, id: "loan-1" },
        "loan-1",
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(m.findOne).not.toHaveBeenCalled();
  });
});
