import { ConflictException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { TransactionStatus } from "./entities/transaction.entity";
import { lockTransactionRow } from "../common/db/locks";
import {
  lockedTransactionRow,
  stubLockedTransactions,
} from "../test-helpers/locks-testing";
import { assertReconciledRowsMutable } from "./reconciled-lock.util";
import {
  applyVoidTransitionToMirrorLeg,
  assertMirrorLegVoidTransitionMutable,
  assertInvestmentCashLegsNotSplit,
  assertSplitInvestmentCashLeg,
  assertNoInvestmentCashLeg,
  editChangesCashLegFigures,
  editReplacesSplits,
} from "./void-status-transition.util";

jest.mock("../common/db/locks", () =>
  jest.requireActual("../test-helpers/locks-testing").locksMockModule(),
);

jest.mock("./reconciled-lock.util", () => ({
  ...jest.requireActual("./reconciled-lock.util"),
  assertReconciledRowsMutable: jest.fn(),
}));

/**
 * Issue #2072: a VOID crossing writes the mirror transfer leg, so the mirror is
 * asked the strict reconciled lock, not only the leg the request named.
 */
describe("void-status-transition mirror leg and the strict lock", () => {
  const userId = "user-1";
  const assertMutable = assertReconciledRowsMutable as jest.Mock;
  let manager: { update: jest.Mock };
  let accounts: {
    updateBalance: jest.Mock;
    recalculateCurrentBalance: jest.Mock;
  };

  const stageCounterpart = (status: TransactionStatus, isSplit = false) =>
    stubLockedTransactions(
      {
        lockTransactionRow: lockTransactionRow as jest.Mock,
        lockTransactionRows: jest.fn(),
      },
      [
        lockedTransactionRow({
          id: "leg-2",
          accountId: "account-2",
          amount: 100,
          transactionDate: "2026-01-15",
          status,
          isSplit,
          linkedTransactionId: "leg-1",
        }),
      ],
    );

  beforeEach(() => {
    assertMutable.mockReset().mockResolvedValue({ undoWindowOpen: false });
    (lockTransactionRow as jest.Mock).mockReset();
    manager = { update: jest.fn().mockResolvedValue(undefined) };
    accounts = {
      updateBalance: jest.fn().mockResolvedValue(undefined),
      recalculateCurrentBalance: jest.fn().mockResolvedValue(undefined),
    };
  });

  describe("assertMirrorLegVoidTransitionMutable", () => {
    const m = () => manager as unknown as EntityManager;

    it("asks the lock of a counterpart the VOID would write", async () => {
      stageCounterpart(TransactionStatus.RECONCILED);

      await assertMirrorLegVoidTransitionMutable(
        m(),
        userId,
        { linkedTransactionId: "leg-2" },
        TransactionStatus.VOID,
      );

      expect(assertMutable).toHaveBeenCalledWith(m(), userId, [
        expect.objectContaining({
          id: "leg-2",
          status: TransactionStatus.RECONCILED,
        }),
      ]);
    });

    it("does not ask for a row with no counterpart", async () => {
      await assertMirrorLegVoidTransitionMutable(
        m(),
        userId,
        { linkedTransactionId: null },
        TransactionStatus.VOID,
      );

      expect(lockTransactionRow).not.toHaveBeenCalled();
      expect(assertMutable).not.toHaveBeenCalled();
    });

    it("does not ask for a counterpart that does not lock or is a split parent", async () => {
      (lockTransactionRow as jest.Mock).mockResolvedValueOnce(null);
      await assertMirrorLegVoidTransitionMutable(
        m(),
        userId,
        { linkedTransactionId: "leg-2" },
        TransactionStatus.VOID,
      );

      stageCounterpart(TransactionStatus.RECONCILED, true);
      await assertMirrorLegVoidTransitionMutable(
        m(),
        userId,
        { linkedTransactionId: "leg-2" },
        TransactionStatus.VOID,
      );

      expect(assertMutable).not.toHaveBeenCalled();
    });

    it("does not ask for a counterpart already on the target side", async () => {
      stageCounterpart(TransactionStatus.VOID);

      await assertMirrorLegVoidTransitionMutable(
        m(),
        userId,
        { linkedTransactionId: "leg-2" },
        TransactionStatus.VOID,
      );

      expect(assertMutable).not.toHaveBeenCalled();
    });
  });

  describe("applyVoidTransitionToMirrorLeg", () => {
    it("refuses before writing a counterpart the lock holds", async () => {
      stageCounterpart(TransactionStatus.RECONCILED);
      assertMutable.mockRejectedValue(new ConflictException("locked"));

      await expect(
        applyVoidTransitionToMirrorLeg(
          manager as unknown as EntityManager,
          accounts,
          userId,
          { linkedTransactionId: "leg-2" },
          TransactionStatus.VOID,
        ),
      ).rejects.toThrow(ConflictException);

      expect(manager.update).not.toHaveBeenCalled();
      expect(accounts.updateBalance).not.toHaveBeenCalled();
      expect(accounts.recalculateCurrentBalance).not.toHaveBeenCalled();
    });

    it("voids a counterpart the lock lets through, by its own amount", async () => {
      stageCounterpart(TransactionStatus.CLEARED);

      await expect(
        applyVoidTransitionToMirrorLeg(
          manager as unknown as EntityManager,
          accounts,
          userId,
          { linkedTransactionId: "leg-2" },
          TransactionStatus.VOID,
        ),
      ).resolves.toEqual(["account-2"]);

      expect(manager.update).toHaveBeenCalledWith(expect.anything(), "leg-2", {
        status: TransactionStatus.VOID,
      });
      expect(accounts.updateBalance).toHaveBeenCalledWith("account-2", -100);
    });
  });
});

/**
 * The one judgement an investment cash leg's edit and its card share
 * (TransactionsService.update and previewUpdate): a value difference in a
 * figure the trade owns, then whether the row is a cash leg.
 */
describe("the investment cash-leg checks", () => {
  const row = {
    amount: "-1000.00000000",
    accountId: "account-1",
    transactionDate: "2026-01-15",
    status: TransactionStatus.UNRECONCILED,
  };

  it.each([
    ["an amount", { amount: -900 }],
    ["an account", { accountId: "account-2" }],
    ["a date", { transactionDate: "2026-01-16" }],
    ["a VOID crossing", { status: TransactionStatus.VOID }],
    ["a split set", { replacesSplits: true }],
  ])("counts %s as a change", (_label, edit) => {
    expect(editChangesCashLegFigures(row, edit, 4)).toBe(true);
  });

  it("does not count resent figures or a non-VOID status as a change", () => {
    expect(
      editChangesCashLegFigures(
        row,
        {
          amount: -1000,
          accountId: "account-1",
          transactionDate: "2026-01-15T00:00:00.000Z",
          status: TransactionStatus.CLEARED,
          replacesSplits: false,
        },
        4,
      ),
    ).toBe(false);
  });

  it("reads only split lines given as a split change, never an emptying", () => {
    expect(editReplacesSplits(undefined)).toBe(false);
    expect(editReplacesSplits(null)).toBe(false);
    expect(editReplacesSplits([])).toBe(false);
    expect(editReplacesSplits([{}])).toBe(true);
  });

  it("refuses when any named row is a cash leg, skipping absent ids", async () => {
    const query = jest.fn(async (_sql: string, [id]: string[]) =>
      id === "leg" ? [{ id: "inv-1" }] : [],
    );
    const m = { query } as unknown as EntityManager;

    await expect(
      assertNoInvestmentCashLeg(m, ["plain", null, undefined]),
    ).resolves.toBeUndefined();
    await expect(
      assertNoInvestmentCashLeg(m, ["plain", "leg"]),
    ).rejects.toThrow(/cash side of an investment transaction/);
    expect(query).toHaveBeenCalledTimes(3);
  });
});

describe("assertInvestmentCashLegsNotSplit", () => {
  it("refuses a trade whose cash leg carries split lines, skipping absent ids", async () => {
    const query = jest.fn(async (_sql: string, [ids]: string[][]) =>
      ids.includes("split-leg") ? [{ id: "split-leg" }] : [],
    );
    const m = { query } as unknown as EntityManager;

    await expect(
      assertInvestmentCashLegsNotSplit(m, [null, undefined]),
    ).resolves.toBeUndefined();
    expect(query).not.toHaveBeenCalled();
    await expect(
      assertInvestmentCashLegsNotSplit(m, ["plain-leg"]),
    ).resolves.toBeUndefined();
    await expect(
      assertInvestmentCashLegsNotSplit(m, ["plain-leg", "split-leg"]),
    ).rejects.toThrow(/split into lines/);
  });
});

describe("assertSplitInvestmentCashLeg", () => {
  const managerOwnedBy = (owner: string | null) =>
    ({
      query: jest.fn(async () => (owner ? [{ id: owner }] : [])),
    }) as unknown as EntityManager;

  it("passes a split cash leg", async () => {
    await expect(
      assertSplitInvestmentCashLeg(managerOwnedBy("inv-1"), "leg", true),
    ).resolves.toBeUndefined();
  });

  it("refuses a row no investment owns, split or not", async () => {
    await expect(
      assertSplitInvestmentCashLeg(managerOwnedBy(null), "row", true),
    ).rejects.toThrow(/Only the cash side of an investment transaction/);
  });

  it("refuses a cash leg with no lines to remove", async () => {
    await expect(
      assertSplitInvestmentCashLeg(managerOwnedBy("inv-1"), "leg", false),
    ).rejects.toThrow(/no split lines to remove/);
  });

  it("names the leg and a code in the refusal of its trade", async () => {
    const m = {
      query: jest.fn(async () => [{ id: "split-leg" }]),
    } as unknown as EntityManager;
    await expect(
      assertInvestmentCashLegsNotSplit(m, ["split-leg"]),
    ).rejects.toMatchObject({
      response: {
        errorCode: "INVESTMENT_CASH_LEG_SPLIT",
        cashTransactionId: "split-leg",
        cashTransactionIds: ["split-leg"],
      },
    });
  });

  it("names every split leg of a write that touches two, in the caller's order", async () => {
    const query = jest.fn(async (sql: string) => {
      // The refusal must not stop at the first split leg it finds.
      expect(sql).not.toMatch(/LIMIT/i);
      return [{ id: "leg-b" }, { id: "leg-a" }];
    });
    const m = { query } as unknown as EntityManager;
    await expect(
      assertInvestmentCashLegsNotSplit(m, ["leg-b", "plain", "leg-a"]),
    ).rejects.toMatchObject({
      response: {
        cashTransactionId: "leg-b",
        cashTransactionIds: ["leg-b", "leg-a"],
      },
    });
    expect(query.mock.calls[0][0]).toMatch(/array_position/);
  });
});
