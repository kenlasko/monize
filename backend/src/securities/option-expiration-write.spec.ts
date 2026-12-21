import { BadRequestException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { UserPreference } from "../users/entities/user-preference.entity";
import {
  InvestmentAction,
  InvestmentTransaction,
} from "./entities/investment-transaction.entity";
import { Security } from "./entities/security.entity";
import {
  isExpirationAction,
  resolveExpirationWrite,
} from "./option-expiration-write";

const USER = "11111111-1111-1111-1111-111111111111";

interface LedgerRow {
  id: string;
  action: InvestmentAction;
  quantity: number;
  transactionDate: string;
  createdAt: Date;
}

const ledgerRow = (
  id: string,
  action: InvestmentAction,
  quantity: number,
  transactionDate: string,
  createdAt = `${transactionDate}T12:00:00Z`,
): LedgerRow => ({
  id,
  action,
  quantity,
  transactionDate,
  createdAt: new Date(createdAt),
});

/** A manager answering the three reads the resolver makes. */
function managerWith(options: {
  security?: { id: string; symbol: string; securityType: string } | null;
  rows?: LedgerRow[];
  numberFormat?: string;
}) {
  const securityRepo = {
    findOne: jest
      .fn()
      .mockResolvedValue(
        options.security === undefined
          ? { id: "sec-opt", symbol: "AAPL C150", securityType: "OPTION" }
          : options.security,
      ),
  };
  const txRepo = {
    find: jest.fn().mockResolvedValue(options.rows ?? []),
    findOne: jest.fn().mockResolvedValue(null),
  };
  const prefRepo = {
    findOne: jest
      .fn()
      .mockResolvedValue(
        options.numberFormat
          ? { userId: USER, numberFormat: options.numberFormat, language: "en" }
          : null,
      ),
  };
  const manager = {
    getRepository: jest.fn((entity: unknown) => {
      if (entity === Security) return securityRepo;
      if (entity === InvestmentTransaction) return txRepo;
      if (entity === UserPreference) return prefRepo;
      throw new Error("unexpected repository");
    }),
  } as unknown as EntityManager;
  return { manager, securityRepo, txRepo };
}

const input = {
  securityId: "sec-opt",
  accountId: "acc-1",
  transactionDate: "2025-03-21",
  commission: 0,
};

describe("resolveExpirationWrite (stock-options spec 7)", () => {
  it("derives the quantity as the long position open before the row", async () => {
    const { manager } = managerWith({
      rows: [
        ledgerRow("a", InvestmentAction.BUY_TO_OPEN, 200, "2025-01-01"),
        ledgerRow("b", InvestmentAction.SELL_TO_CLOSE, 100, "2025-02-01"),
      ],
    });

    await expect(resolveExpirationWrite(manager, USER, input)).resolves.toEqual(
      { quantity: 100 },
    );
  });

  it("derives the quantity of a written position as its absolute size", async () => {
    const { manager } = managerWith({
      rows: [ledgerRow("a", InvestmentAction.SELL_TO_OPEN, 300, "2025-01-01")],
    });

    await expect(resolveExpirationWrite(manager, USER, input)).resolves.toEqual(
      { quantity: 300 },
    );
  });

  it("accepts a stated quantity equal to the derived one", async () => {
    const { manager } = managerWith({
      rows: [ledgerRow("a", InvestmentAction.BUY_TO_OPEN, 100, "2025-01-01")],
    });

    await expect(
      resolveExpirationWrite(manager, USER, { ...input, quantity: "100" }),
    ).resolves.toEqual({ quantity: 100 });
  });

  it("refuses a security that is not an option", async () => {
    const { manager, txRepo } = managerWith({
      security: { id: "sec-1", symbol: "AAPL", securityType: "STOCK" },
    });

    await expect(resolveExpirationWrite(manager, USER, input)).rejects.toThrow(
      /type Option/,
    );
    expect(txRepo.find).not.toHaveBeenCalled();
  });

  it("refuses a missing or foreign security as not an option", async () => {
    const { manager, securityRepo } = managerWith({ security: null });

    await expect(resolveExpirationWrite(manager, USER, input)).rejects.toThrow(
      BadRequestException,
    );
    expect(securityRepo.findOne).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "sec-opt", userId: USER } }),
    );
  });

  it("refuses when no security is named", async () => {
    const { manager } = managerWith({});

    await expect(
      resolveExpirationWrite(manager, USER, { ...input, securityId: null }),
    ).rejects.toThrow(/type Option/);
  });

  it.each([
    ["a price", { price: 0.5 }],
    ["a commission", { commission: 0.65 }],
    ["a funding account", { fundingAccountId: "cash-1" }],
  ])("refuses %s", async (_label, extra) => {
    const { manager } = managerWith({
      rows: [ledgerRow("a", InvestmentAction.BUY_TO_OPEN, 100, "2025-01-01")],
    });

    await expect(
      resolveExpirationWrite(manager, USER, { ...input, ...extra }),
    ).rejects.toThrow(/moves no cash/);
  });

  it("accepts a stated price of zero", async () => {
    const { manager } = managerWith({
      rows: [ledgerRow("a", InvestmentAction.BUY_TO_OPEN, 100, "2025-01-01")],
    });

    await expect(
      resolveExpirationWrite(manager, USER, { ...input, price: "0" }),
    ).resolves.toEqual({ quantity: 100 });
  });

  it("refuses a flat position", async () => {
    const { manager } = managerWith({
      rows: [
        ledgerRow("a", InvestmentAction.BUY_TO_OPEN, 100, "2025-01-01"),
        ledgerRow("b", InvestmentAction.SELL_TO_CLOSE, 100, "2025-02-01"),
      ],
    });

    await expect(resolveExpirationWrite(manager, USER, input)).rejects.toThrow(
      "No position in AAPL C150 is open in this account on 2025-03-21",
    );
  });

  it("refuses when every trade comes after the expiry date", async () => {
    const { manager } = managerWith({
      rows: [ledgerRow("a", InvestmentAction.BUY_TO_OPEN, 100, "2025-04-01")],
    });

    await expect(resolveExpirationWrite(manager, USER, input)).rejects.toThrow(
      /No position/,
    );
  });

  it("refuses a mismatched quantity and names the derived one in the person's format", async () => {
    const { manager } = managerWith({
      rows: [ledgerRow("a", InvestmentAction.BUY_TO_OPEN, 1500, "2025-01-01")],
      numberFormat: "de-DE",
    });

    await expect(
      resolveExpirationWrite(manager, USER, { ...input, quantity: 100 }),
    ).rejects.toThrow("1.500 units of AAPL C150 on 2025-03-21");
  });

  it("re-derives for an edit that moves the date, leaving the row itself out", async () => {
    const { manager } = managerWith({
      rows: [
        ledgerRow("a", InvestmentAction.BUY_TO_OPEN, 200, "2025-01-01"),
        ledgerRow("x", InvestmentAction.EXPIRATION, 200, "2025-01-15"),
        ledgerRow("b", InvestmentAction.SELL_TO_CLOSE, 50, "2025-02-01"),
      ],
    });

    // Moved from the 15th of January to the 21st of March: the sale on the
    // 1st of February now comes before it.
    await expect(
      resolveExpirationWrite(manager, USER, { ...input, rowId: "x" }),
    ).resolves.toEqual({ quantity: 150 });
  });

  it("keeps an edited row's place among rows of its own date", async () => {
    const { manager } = managerWith({
      rows: [
        ledgerRow(
          "a",
          InvestmentAction.BUY_TO_OPEN,
          100,
          "2025-03-21",
          "2025-03-21T09:00:00Z",
        ),
        ledgerRow(
          "x",
          InvestmentAction.EXPIRATION,
          100,
          "2025-03-21",
          "2025-03-21T10:00:00Z",
        ),
        // Entered later the same day: after the expiry in replay order.
        ledgerRow(
          "b",
          InvestmentAction.BUY_TO_OPEN,
          50,
          "2025-03-21",
          "2025-03-21T11:00:00Z",
        ),
      ],
    });

    await expect(
      resolveExpirationWrite(manager, USER, { ...input, rowId: "x" }),
    ).resolves.toEqual({ quantity: 100 });
  });
});

describe("isExpirationAction", () => {
  it("is true only for EXPIRATION", () => {
    expect(isExpirationAction(InvestmentAction.EXPIRATION)).toBe(true);
    expect(isExpirationAction(InvestmentAction.OPTION_EXPIRE)).toBe(false);
    expect(isExpirationAction(null)).toBe(false);
  });
});
