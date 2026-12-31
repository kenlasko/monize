import type { Account } from "../accounts/entities/account.entity";
import {
  InvestmentAction,
  type InvestmentTransaction,
} from "../securities/entities/investment-transaction.entity";
import type { Security } from "../securities/entities/security.entity";
import { TransactionStatus } from "../transactions/entities/transaction-status.enum";
import type { TermDeposit } from "./entities/term-deposit.entity";
import {
  buildTermDepositRegister,
  termDepositStatus,
} from "./term-deposit-register";

const today = "2026-12-31";
const account = (id: string, extra: Partial<Account> = {}) =>
  ({
    id,
    name: id,
    currencyCode: "CAD",
    institutionId: null,
    institution: "Bank",
    institutionRef: null,
    isClosed: false,
    ...extra,
  }) as Account;

const a1 = account("a1");
const a2 = account("a2");
const security = { id: "s1", name: "GIC", currencyCode: "USD" } as Security;
const term = (extra: Partial<TermDeposit> = {}) =>
  ({
    id: "t1",
    securityId: security.id,
    security,
    accountId: null,
    account: null,
    previousId: null,
    principal: null,
    closedOn: null,
    contractNumber: null,
    issueDate: "2025-01-01",
    maturityDate: "2027-01-01",
    annualRate: null,
    paymentFrequency: null,
    paymentDay: null,
    compounding: null,
    dayCount: null,
    ...extra,
  }) as TermDeposit;

let seq = 0;
function trade(
  action: InvestmentAction,
  quantity: number,
  date: string,
  extra: Partial<InvestmentTransaction> = {},
): InvestmentTransaction {
  return {
    id: `tx${++seq}`,
    accountId: a1.id,
    account: a1,
    securityId: security.id,
    security,
    action,
    quantity,
    price: 100,
    totalAmount: quantity * 100,
    commission: 0,
    exchangeRate: 1.35,
    transactionDate: date,
    createdAt: new Date(seq),
    ...extra,
  } as InvestmentTransaction;
}
const buy = (quantity: number, date: string) =>
  trade(InvestmentAction.BUY, quantity, date);
const redeem = (quantity: number, date: string) =>
  trade(InvestmentAction.REDEEM, quantity, date);
const register = (rows: InvestmentTransaction[]) =>
  buildTermDepositRegister([term()], rows, today);

describe("term deposit register", () => {
  it("distinguishes maturity from redemption and unknown terms", () => {
    expect(termDepositStatus(false, "2027-01-01", today)).toBe("ACTIVE");
    expect(termDepositStatus(false, today, today)).toBe("MATURED");
    expect(termDepositStatus(true, "2027-01-01", today)).toBe("CLOSED");
    expect(termDepositStatus(false, null, today)).toBe("UNKNOWN");
  });

  it("reports the security currency, not the settlement currency", () => {
    expect(register([buy(100, "2025-01-01")])[0]).toMatchObject({
      positionKey: "t1:a1",
      originalPrincipal: 10000,
      remainingPrincipal: 10000,
      currencyCode: "USD",
      status: "ACTIVE",
    });
  });

  it("retains the original principal after redemption", () => {
    expect(
      register([buy(100, "2025-01-01"), redeem(100, "2026-01-01")])[0],
    ).toMatchObject({
      originalPrincipal: 10000,
      remainingPrincipal: 0,
      status: "CLOSED",
    });
  });

  it("handles a partial redemption", () => {
    expect(
      register([buy(100, "2025-01-01"), redeem(20, "2026-01-01")])[0],
    ).toMatchObject({ originalPrincipal: 10000, remainingPrincipal: 8000 });
  });

  it("starts a new cycle after full redemption", () => {
    expect(
      register([
        buy(100, "2025-01-01"),
        redeem(100, "2026-01-01"),
        buy(120, "2026-01-02"),
      ])[0],
    ).toMatchObject({ originalPrincipal: 12000, remainingPrincipal: 12000 });
  });

  it("refuses to guess the original amount after a withdrawal and new purchase", () => {
    expect(
      register([
        buy(100, "2025-01-01"),
        redeem(20, "2026-01-01"),
        buy(10, "2026-01-02"),
      ])[0],
    ).toMatchObject({
      originalPrincipal: null,
      remainingPrincipal: 9000,
      originalPrincipalReason: "acquisition_after_partial_disposal",
    });
  });

  it("does not manufacture an acquisition value for unpriced units", () => {
    expect(
      register([
        trade(InvestmentAction.ADD_SHARES, 10, "2025-01-01", {
          price: null,
          totalAmount: 0,
        }),
      ])[0],
    ).toMatchObject({
      originalPrincipal: null,
      remainingPrincipal: null,
      status: "ACTIVE",
    });
  });

  it("keeps positions separate, and filters delegated accounts", () => {
    const transactions = [
      buy(100, "2025-01-01"),
      trade(InvestmentAction.BUY, 50, "2025-01-02", {
        accountId: a2.id,
        account: a2,
      }),
    ];
    expect(register(transactions)).toHaveLength(2);
    const visible = buildTermDepositRegister([term()], transactions, today, [
      a2.id,
    ]);
    expect(visible).toHaveLength(1);
    expect(visible[0]).toMatchObject({
      accountId: "a2",
      remainingPrincipal: 5000,
    });
    expect(buildTermDepositRegister([term()], transactions, today, [])).toEqual(
      [],
    );
  });

  it("excludes void and future transactions", () => {
    expect(
      register([
        buy(100, "2025-01-01"),
        trade(InvestmentAction.REDEEM, 100, "2026-01-01", {
          status: TransactionStatus.VOID,
        }),
        redeem(100, "2027-01-01"),
      ])[0],
    ).toMatchObject({ remainingPrincipal: 10000 });
  });

  it("does not show a prior term's redeemed position for a reused security", () => {
    expect(
      buildTermDepositRegister(
        [term({ issueDate: "2026-01-02" })],
        [buy(100, "2025-01-01"), redeem(100, "2026-01-01")],
        today,
      ),
    ).toEqual([]);
  });

  it("closes account-held terms only explicitly or with their account", () => {
    const deposit = term({
      securityId: null,
      security: null,
      accountId: a1.id,
      account: a1,
      principal: 1000,
    });
    expect(buildTermDepositRegister([deposit], [], today)[0]).toMatchObject({
      source: "ACCOUNT",
      status: "ACTIVE",
      remainingPrincipal: 1000,
    });
    expect(
      buildTermDepositRegister([{ ...deposit, closedOn: today }], [], today)[0],
    ).toMatchObject({
      status: "CLOSED",
      originalPrincipal: 1000,
      remainingPrincipal: 0,
    });
    expect(
      buildTermDepositRegister(
        [{ ...deposit, principal: null, maturityDate: null }],
        [],
        today,
      )[0],
    ).toMatchObject({
      status: "UNKNOWN",
      remainingPrincipal: null,
      remainingPrincipalReason: "unknown_principal",
    });
  });

  it("hides renewal links to terms with no readable position", () => {
    const previous = term({
      id: "old",
      securityId: null,
      security: null,
      accountId: a2.id,
      account: a2,
      principal: 800,
      closedOn: today,
    });
    const next = term({ previousId: previous.id });
    const transactions = [buy(100, "2025-01-01")];
    const all = buildTermDepositRegister([previous, next], transactions, today);
    expect(all.find((row) => row.id === "old")?.nextIds).toEqual(["t1"]);
    const visible = buildTermDepositRegister(
      [previous, next],
      transactions,
      today,
      [a1.id],
    );
    expect(visible).toHaveLength(1);
    expect(visible[0].previousId).toBeNull();
    expect(visible[0].nextIds).toEqual([]);
  });
});
