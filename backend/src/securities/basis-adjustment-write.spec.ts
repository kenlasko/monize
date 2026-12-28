import { BadRequestException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { TransactionStatus } from "../transactions/entities/transaction.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import {
  assertBasisAdjustmentAction,
  assertBasisAdjustmentRestorable,
  basisAdjustmentPreviewFields,
  basisAdjustmentWriteFields,
  readPositionBasisBefore,
  resolveBasisAdjustmentWrite,
  resolveEditedBasisAdjustment,
} from "./basis-adjustment-write";
import {
  InvestmentAction,
  InvestmentTransaction,
} from "./entities/investment-transaction.entity";
import { Security } from "./entities/security.entity";

const USER = "user-1";
const ACCOUNT = "acc-1";
const SECURITY = "sec-1";

type LedgerRow = Partial<InvestmentTransaction> & { id: string };

let seq = 0;
/** A ledger row; each is entered a second after the one before it. */
function row(
  action: InvestmentAction,
  transactionDate: string,
  extra: Partial<InvestmentTransaction> = {},
): LedgerRow {
  seq += 1;
  return {
    id: `t${seq}`,
    userId: USER,
    accountId: ACCOUNT,
    securityId: SECURITY,
    action,
    transactionDate,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, seq)),
    quantity: 0,
    price: null,
    commission: 0,
    totalAmount: 0,
    exchangeRate: 1,
    basisAdjustment: null,
    linkedTransactionId: null,
    transactionSplitId: null,
    status: TransactionStatus.UNRECONCILED,
    ...extra,
  } as LedgerRow;
}
const buy = (quantity: number, price: number, date: string) =>
  row(InvestmentAction.BUY, date, {
    quantity,
    price,
    totalAmount: quantity * price,
  });

/**
 * A manager answering this module's three reads from a ledger, in the order
 * PostgreSQL would. The ledger read must ask for the rows that take effect,
 * so a VOID row is served only by its own id.
 */
function managerOver(ledger: LedgerRow[]): EntityManager {
  const byReplayOrder = [...ledger].sort(
    (a, b) =>
      a.transactionDate!.localeCompare(b.transactionDate!) ||
      a.createdAt!.getTime() - b.createdAt!.getTime(),
  );
  const repositories = new Map<unknown, unknown>([
    [
      Security,
      {
        findOne: async ({ where }: { where: { id: string } }) =>
          where.id === SECURITY
            ? { id: SECURITY, symbol: "XEQT", currencyCode: "CAD" }
            : null,
      },
    ],
    [
      InvestmentTransaction,
      {
        find: async ({ where }: { where: Record<string, unknown> }) => {
          expect(where).toMatchObject({ userId: USER, securityId: SECURITY });
          expect(where.status).toBeDefined();
          return byReplayOrder.filter(
            (r) => r.status !== TransactionStatus.VOID,
          );
        },
        findOne: async ({ where }: { where: { id: string } }) =>
          ledger.find((r) => r.id === where.id) ?? null,
      },
    ],
    [UserPreference, { findOne: async () => null }],
  ]);
  return {
    getRepository: (entity: unknown) => repositories.get(entity),
  } as unknown as EntityManager;
}

const resolve = (
  ledger: LedgerRow[],
  statement: Record<string, unknown>,
  transactionDate = "2026-03-31",
) =>
  resolveBasisAdjustmentWrite(managerOver(ledger), USER, {
    accountId: ACCOUNT,
    securityId: SECURITY,
    transactionDate,
    commission: 0,
    ...statement,
  });

// docs/specs/adjust-cost-basis.md sections 3 to 5.
describe("basis-adjustment-write", () => {
  describe("resolveBasisAdjustmentWrite", () => {
    const bought = [buy(1000, 10.5, "2026-01-10")];

    it.each([
      [
        { basisAdjustment: -500 },
        {
          basisAdjustment: -500,
          costBasisBefore: 10500,
          costBasisAfter: 10000,
        },
      ],
      [
        { targetCostBasis: 10000 },
        {
          basisAdjustment: -500,
          targetCostBasis: 10000,
          costBasisBefore: 10500,
          costBasisAfter: 10000,
        },
      ],
      [
        { targetCostBasis: "10800.5" },
        {
          basisAdjustment: 300.5,
          targetCostBasis: 10800.5,
          costBasisBefore: 10500,
          costBasisAfter: 10800.5,
        },
      ],
      [
        { targetCostBasis: 0 },
        {
          basisAdjustment: -10500,
          targetCostBasis: 0,
          costBasisBefore: 10500,
          costBasisAfter: 0,
        },
      ],
      [
        // A confirmed card: the change it showed and the figure it came from.
        { basisAdjustment: -500, targetCostBasis: 10000 },
        {
          basisAdjustment: -500,
          targetCostBasis: 10000,
          costBasisBefore: 10500,
          costBasisAfter: 10000,
        },
      ],
    ])("resolves %j", async (statement, expected) => {
      expect(await resolve(bought, statement)).toEqual(expected);
    });

    it("rounds a target's difference to the stored four decimals and can write off the whole basis", async () => {
      // Three for 100: selling one leaves a basis of 66.666...
      const ledger = [
        buy(3, 100 / 3, "2026-01-10"),
        row(InvestmentAction.SELL, "2026-02-10", {
          quantity: 1,
          price: 40,
          totalAmount: 40,
        }),
      ];
      expect(await resolve(ledger, { targetCostBasis: 0 })).toEqual({
        basisAdjustment: -66.6667,
        targetCostBasis: 0,
        costBasisBefore: 66.6667,
        costBasisAfter: 0,
      });
      // The form shows 66.67, so a statement that says 66.67 agrees with it;
      // the fraction of a cent between them is nobody's correction.
      await expect(resolve(ledger, { targetCostBasis: 66.67 })).rejects.toThrow(
        "would not change it",
      );
      await expect(
        resolve(ledger, { targetCostBasis: 66.68 }),
      ).resolves.toMatchObject({ basisAdjustment: 0.0133 });
    });

    it("keeps a stated target to the four decimals the request accepts", async () => {
      expect(await resolve(bought, { targetCostBasis: 10000.12345 })).toEqual({
        basisAdjustment: -499.8765,
        targetCostBasis: 10000.1235,
        costBasisBefore: 10500,
        costBasisAfter: 10000.1235,
      });
    });

    it("refuses a change that no longer gives the figure it was worked out from", async () => {
      // The card said 10,500 and -500; another entry has since taken 200 off.
      const ledger = [
        ...bought,
        row(InvestmentAction.ADJUST_COST_BASIS, "2026-02-01", {
          basisAdjustment: -200,
        }),
      ];
      const card = { basisAdjustment: -500, targetCostBasis: 10000 };
      await expect(resolve(ledger, card)).rejects.toThrow(
        "The cost basis of XEQT on 2026-03-31 is $10,300.00, so this change no longer gives the cost basis you entered.",
      );
      // A change that was stated on its own is still what was asked for.
      await expect(
        resolve(ledger, { basisAdjustment: -500 }),
      ).resolves.toMatchObject({ costBasisAfter: 9800 });
    });

    it.each([
      ["neither", {}],
      ["an empty string", { basisAdjustment: "" }],
      ["no number", { basisAdjustment: "abc" }],
    ])("refuses %s stated", async (_label, statement) => {
      await expect(resolve(bought, statement)).rejects.toThrow(
        "Enter one of the two",
      );
    });

    it.each([
      ["a quantity", { quantity: 1 }],
      ["a price", { price: "2.5" }],
      ["a commission", { commission: 1 }],
      ["a funding account", { fundingAccountId: "acc-2" }],
    ])("refuses %s beside the change", async (_label, extra) => {
      await expect(
        resolve(bought, { basisAdjustment: -1, ...extra }),
      ).rejects.toThrow("changes the cost basis only");
    });

    it("takes the zeros a form resends for the fields it does not use", async () => {
      await expect(
        resolve(bought, { basisAdjustment: -1, quantity: 0, price: null }),
      ).resolves.toMatchObject({ basisAdjustment: -1 });
    });

    it("refuses a change of nothing and one below zero, naming the basis", async () => {
      await expect(resolve(bought, { basisAdjustment: 0 })).rejects.toThrow(
        "The cost basis of XEQT on 2026-03-31 is $10,500.00, and this would not change it.",
      );
      await expect(resolve(bought, { targetCostBasis: 10500 })).rejects.toThrow(
        "would not change it",
      );
      await expect(
        resolve(bought, { basisAdjustment: -10500.01 }),
      ).rejects.toThrow(
        "This would take the cost basis of XEQT below zero. It is $10,500.00 on 2026-03-31.",
      );
    });

    it("refuses a position that is not held or is short on the date", async () => {
      await expect(
        resolve(bought, { basisAdjustment: 5 }, "2026-01-09"),
      ).rejects.toThrow("This account holds no XEQT on 2026-01-09");
      await expect(
        resolve(
          [
            row(InvestmentAction.SHORT_SELL, "2026-01-10", {
              quantity: 5,
              price: 10,
              totalAmount: 50,
            }),
          ],
          { basisAdjustment: 5 },
        ),
      ).rejects.toThrow("The position in XEQT is short on 2026-03-31");
    });

    it("refuses an unknown basis, naming the first entry of the unbroken run", async () => {
      const ledger = [
        row(InvestmentAction.ADD_SHARES, "2026-01-05", { quantity: 1 }),
        row(InvestmentAction.SELL, "2026-01-06", {
          quantity: 1,
          price: 1,
          totalAmount: 1,
        }),
        buy(10, 5, "2026-01-10"),
        row(InvestmentAction.ADD_SHARES, "2026-02-01", { quantity: 1 }),
        row(InvestmentAction.ADD_SHARES, "2026-02-02", { quantity: 1 }),
      ];
      await expect(resolve(ledger, { targetCostBasis: 60 })).rejects.toThrow(
        "The cost basis of XEQT is unknown since 2026-02-01",
      );
      // Before the first of them the basis is known.
      await expect(
        resolve(ledger, { targetCostBasis: 60 }, "2026-01-31"),
      ).resolves.toMatchObject({ basisAdjustment: 10 });
    });

    it("needs a security of the person's own", async () => {
      for (const securityId of [null, undefined, "someone-elses"]) {
        await expect(
          resolve(bought, { basisAdjustment: -1, securityId }),
        ).rejects.toThrow("Security ID is required");
      }
    });
  });

  describe("readPositionBasisBefore", () => {
    const place = (extra: Record<string, unknown> = {}) => ({
      accountId: ACCOUNT,
      securityId: SECURITY,
      transactionDate: "2026-03-31",
      ...extra,
    });

    it("comes after a new row's whole date, and before an edited row's own place", async () => {
      const first = buy(10, 10, "2026-03-31");
      const adjustment = row(InvestmentAction.ADJUST_COST_BASIS, "2026-03-31", {
        basisAdjustment: -20,
      });
      const later = buy(10, 20, "2026-03-31");
      const manager = managerOver([first, adjustment, later]);

      expect(await readPositionBasisBefore(manager, USER, place())).toEqual({
        quantity: 20,
        costBasis: 280,
        basisGap: null,
        basisUnknownSince: null,
        currencyCode: "CAD",
        symbol: "XEQT",
      });
      expect(
        await readPositionBasisBefore(
          manager,
          USER,
          place({ rowId: adjustment.id }),
        ),
      ).toMatchObject({ quantity: 10, costBasis: 100 });
    });

    it("keeps a VOID row's own place, which the ledger read does not return", async () => {
      const first = buy(10, 10, "2026-03-31");
      const adjustment = row(InvestmentAction.ADJUST_COST_BASIS, "2026-03-31", {
        basisAdjustment: -20,
        status: TransactionStatus.VOID,
      });
      const later = buy(10, 20, "2026-03-31");
      expect(
        await readPositionBasisBefore(
          managerOver([first, adjustment, later]),
          USER,
          place({ rowId: adjustment.id }),
        ),
      ).toMatchObject({ quantity: 10, costBasis: 100 });
    });

    it("reads the account asked for, and nothing where it holds nothing", async () => {
      const ledger = [buy(10, 10, "2026-01-10")];
      expect(
        await readPositionBasisBefore(
          managerOver(ledger),
          USER,
          place({ accountId: "acc-2" }),
        ),
      ).toMatchObject({ quantity: 0, costBasis: 0, basisGap: null });
    });
  });

  describe("resolveEditedBasisAdjustment", () => {
    const purchase = buy(10, 10, "2026-01-10");
    const adjustment = row(InvestmentAction.ADJUST_COST_BASIS, "2026-03-31", {
      basisAdjustment: -20,
    });
    const edit = (
      ledger: LedgerRow[],
      stored: LedgerRow,
      changes: Record<string, unknown>,
    ) =>
      resolveEditedBasisAdjustment(
        managerOver(ledger),
        USER,
        stored as InvestmentTransaction,
        { commission: 0, ...changes },
      );
    const kept = {
      basisAdjustment: -20,
      costBasisBefore: null,
      costBasisAfter: null,
    };

    it("keeps the stored change of a row whose surroundings are gone, resent or not", async () => {
      for (const changes of [
        {},
        { description: "note" },
        {
          basisAdjustment: -20,
          accountId: ACCOUNT,
          securityId: SECURITY,
          transactionDate: "2026-03-31",
          quantity: 0,
          price: null,
        },
      ]) {
        expect(await edit([adjustment], adjustment, changes)).toEqual(kept);
      }
    });

    it.each([
      ["another amount", { basisAdjustment: -10 }],
      ["a target", { targetCostBasis: 80 }],
      ["another date", { transactionDate: "2026-04-01" }],
      ["a quantity beside it", { quantity: 5 }],
    ])("judges %s again", async (_label, changes) => {
      await expect(edit([adjustment], adjustment, changes)).rejects.toThrow(
        BadRequestException,
      );
    });

    it("resolves a target against the basis without the row itself", async () => {
      expect(
        await edit([purchase, adjustment], adjustment, { targetCostBasis: 95 }),
      ).toEqual({
        basisAdjustment: -5,
        targetCostBasis: 95,
        costBasisBefore: 100,
        costBasisAfter: 95,
      });
    });

    it("judges the return from VOID, and not an edit that stays VOID", async () => {
      const voided = { ...adjustment, status: TransactionStatus.VOID };
      expect(await edit([voided], voided, { description: "x" })).toEqual(kept);
      await expect(
        edit([voided], voided, { status: TransactionStatus.CLEARED }),
      ).rejects.toThrow("holds no XEQT");
    });

    it("never takes over the figure an exercise's stock leg carries", async () => {
      const leg = { ...buy(10, 10, "2026-02-10"), basisAdjustment: 30 };
      await expect(edit([purchase, leg], leg, {})).rejects.toThrow(
        "Enter one of the two",
      );
    });
  });

  it("assertBasisAdjustmentRestorable judges the stored change where the row stands", async () => {
    const adjustment = row(InvestmentAction.ADJUST_COST_BASIS, "2026-03-31", {
      basisAdjustment: -80,
      status: TransactionStatus.VOID,
    });
    const restore = (ledger: LedgerRow[]) =>
      assertBasisAdjustmentRestorable(
        managerOver([...ledger, adjustment]),
        USER,
        adjustment as InvestmentTransaction,
      );
    await expect(restore([buy(10, 10, "2026-01-10")])).resolves.toBeUndefined();
    await expect(restore([buy(10, 7, "2026-01-10")])).rejects.toThrow(
      "below zero",
    );
  });

  it("assertBasisAdjustmentAction refuses a statement on every other action", () => {
    for (const action of Object.values(InvestmentAction)) {
      const stating = (statement: Record<string, unknown>) => () =>
        assertBasisAdjustmentAction(action, statement);
      expect(stating({})).not.toThrow();
      expect(
        stating({ basisAdjustment: null, targetCostBasis: null }),
      ).not.toThrow();
      if (action === InvestmentAction.ADJUST_COST_BASIS) {
        expect(stating({ basisAdjustment: 5 })).not.toThrow();
      } else {
        expect(stating({ basisAdjustment: 5 })).toThrow(
          "Only an Adjust Cost Basis",
        );
        // Stated, though it is zero: only the server may write the column.
        expect(stating({ basisAdjustment: 0 })).toThrow();
        expect(stating({ targetCostBasis: 0 })).toThrow();
      }
    }
  });

  it("shows a card the basis before and after, and states to the commit what the card was asked for", () => {
    const preview = {
      basisAdjustment: -5,
      costBasisBefore: 100,
      costBasisAfter: 95,
      quantity: 3,
    };
    expect(basisAdjustmentPreviewFields(preview)).toEqual({
      basisAdjustment: -5,
      costBasisBefore: 100,
      costBasisAfter: 95,
    });
    expect(basisAdjustmentWriteFields(preview)).toEqual({
      basisAdjustment: -5,
    });
    expect(
      basisAdjustmentWriteFields({ ...preview, targetCostBasis: 95 }),
    ).toEqual({ basisAdjustment: -5, targetCostBasis: 95 });
    expect(basisAdjustmentPreviewFields({})).toEqual({});
    expect(basisAdjustmentWriteFields({})).toEqual({});
  });
});
