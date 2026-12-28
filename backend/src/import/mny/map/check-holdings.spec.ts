import { AccountSubType } from "../../../accounts/entities/account.entity";
import { InvestmentAction } from "../../../securities/entities/investment-transaction.entity";
import { TransactionStatus } from "../../../transactions/entities/transaction.entity";
import { mnyLot, mnySecurity } from "../__fixtures__/mny-row-builders";
import {
  MappedAccounts,
  MappedInvestmentTransaction,
  MappedSecurities,
} from "../model/mny-import-model";
import { mapSecurities } from "./map-securities";
import { crossCheckHoldings, replayPositions } from "./check-holdings";
import { MoneyShareCount } from "./money-file-figures";

function accountsFixture(): MappedAccounts {
  const accounts = [
    {
      key: "acct-10",
      handle: 10,
      name: "Brokerage - Investments",
      moneyName: "Brokerage",
      accountType: "INVESTMENT" as never,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
      currencyCode: "USD",
      openingBalance: 0,
      creditLimit: null,
      closed: false,
      closedDate: null,
      favourite: false,
      excludeFromNetWorth: false,
      description: null,
      linkedKey: "acct-11",
    },
  ];

  return {
    baseCurrency: "USD",
    currencyCodes: ["USD"],
    accounts,
    keyByHandle: new Map([[10, "acct-10"]]),
    currencyByHandle: new Map([[10, "USD"]]),
    skipped: 0,
    warnings: [],
  };
}

const securities: MappedSecurities = mapSecurities({
  securities: [mnySecurity({ handle: 1, symbol: "VOO", name: "Vanguard" })],
  currencyByHandle: new Map(),
  baseCurrency: "USD",
  activeHandles: new Set([1]),
});

// A file mixing a lot-tracked fund with a lot-less instrument (a CD, savings
// bond or money-market fund): Money records the CD's trades but keeps no `LOT`
// row for it.
const securitiesWithCd: MappedSecurities = mapSecurities({
  securities: [
    mnySecurity({ handle: 1, symbol: "VOO", name: "Vanguard" }),
    mnySecurity({ handle: 2, symbol: "CD-5PCT", name: "5% Certificate" }),
  ],
  currencyByHandle: new Map(),
  baseCurrency: "USD",
  activeHandles: new Set([1, 2]),
});

function tx(
  action: InvestmentAction,
  quantity: number | null,
  overrides: Partial<MappedInvestmentTransaction> = {},
): MappedInvestmentTransaction {
  return {
    id: `id-${action}-${quantity}-${overrides.transactionDate ?? ""}`,
    handle: 1,
    accountKey: "acct-10",
    cashAccountKey: null,
    fundingAccountKey: null,
    cashTransactionId: null,
    transactionSplitId: null,
    securityHandle: 1,
    action,
    transactionDate: "2026-01-01",
    quantity,
    price: 100,
    commission: 0,
    accruedInterest: 0,
    totalAmount: 0,
    currencyCode: "USD",
    securityCurrencyCode: "USD",
    exchangeRate: 1,
    cashAmount: 0,
    status: TransactionStatus.CLEARED,
    payeeHandle: null,
    incomeCategoryHandle: null,
    description: null,
    linkedInvestmentId: null,
    tagHandles: [],
    ...overrides,
  };
}

describe("replayPositions", () => {
  it("adds on buys and subtracts on sells", () => {
    const positions = replayPositions([
      tx(InvestmentAction.BUY, 10),
      tx(InvestmentAction.SELL, 4),
    ]);

    expect(positions.get("acct-10|1")).toBe(6);
  });

  it("treats REMOVE_SHARES and TRANSFER_OUT as reductions", () => {
    const positions = replayPositions([
      tx(InvestmentAction.ADD_SHARES, 10),
      tx(InvestmentAction.REMOVE_SHARES, 3),
      tx(InvestmentAction.TRANSFER_OUT, 2),
      tx(InvestmentAction.TRANSFER_IN, 5),
    ]);

    expect(positions.get("acct-10|1")).toBe(10);
  });

  it("multiplies by the ratio on a split", () => {
    const positions = replayPositions([
      tx(InvestmentAction.BUY, 10),
      tx(InvestmentAction.SPLIT, 3, { transactionDate: "2026-02-01" }),
    ]);

    expect(positions.get("acct-10|1")).toBe(30);
  });

  it("excludes a VOID BUY from the projection", () => {
    // Adversarial: a voided trade moved no shares, and Money's own open lots
    // never contain its quantity. Including it would inflate the projected
    // position to 15 and report a share discrepancy the import itself created.
    const positions = replayPositions([
      tx(InvestmentAction.BUY, 10),
      tx(InvestmentAction.BUY, 5, {
        transactionDate: "2026-02-01",
        status: TransactionStatus.VOID,
      }),
    ]);

    expect(positions.get("acct-10|1")).toBe(10);
  });

  it("ignores actions that move no shares", () => {
    const positions = replayPositions([
      tx(InvestmentAction.BUY, 10),
      tx(InvestmentAction.DIVIDEND, null),
      tx(InvestmentAction.CAPITAL_GAIN, null),
    ]);

    expect(positions.get("acct-10|1")).toBe(10);
  });
});

describe("crossCheckHoldings", () => {
  const base = {
    accounts: accountsFixture(),
    securities,
    tradePositions: new Map<string, MoneyShareCount>(),
  };

  it("returns nothing when neither side holds a position", () => {
    const result = crossCheckHoldings({ ...base, transactions: [], lots: [] });

    expect(result).toEqual({ checks: [], warnings: [] });
  });

  // A portfolio of only CDs, money-market funds or "Other" securities.
  describe("a file with no LOT rows at all", () => {
    const check = (trades: MoneyShareCount) =>
      crossCheckHoldings({
        ...base,
        transactions: [tx(InvestmentAction.BUY, 10)],
        lots: [],
        tradePositions: new Map([["acct-10|1", trades]]),
      });

    it("agrees with Money's trade rows", () => {
      const result = check({ quantity: 10, unreadRows: 0 });

      expect(result.checks).toEqual([
        expect.objectContaining({ lotQuantity: 10, delta: 0, matches: true }),
      ]);
      expect(result.warnings).toEqual([]);
    });

    it("differs when the import skipped a reinvestment", () => {
      const result = check({ quantity: 12.77, unreadRows: 0 });

      expect(result.checks).toEqual([
        expect.objectContaining({ delta: -2.77, matches: false }),
      ]);
      expect(result.warnings).toEqual([
        {
          code: "holdingsMismatch",
          subject: "Brokerage - Investments: VOO",
          detail: "replay 10 vs file 12.77",
        },
      ]);
    });

    it("is unknown when a reinvestment could not be read", () => {
      const result = check({ quantity: null, unreadRows: 1 });

      expect(result.checks).toEqual([
        expect.objectContaining({ lotQuantity: null, matches: false }),
      ]);
      expect(result.warnings).toHaveLength(1);
    });
  });

  it("passes when open lots and the replay agree", () => {
    const result = crossCheckHoldings({
      ...base,
      transactions: [
        tx(InvestmentAction.BUY, 10),
        tx(InvestmentAction.SELL, 4),
      ],
      lots: [
        mnyLot({ handle: 1, account: 10, security: 1, quantity: 6 }),
        // A closed lot: Money keeps it, and it is not part of the position.
        mnyLot({
          handle: 2,
          account: 10,
          security: 1,
          quantity: 4,
          buyTransaction: 98,
          sellTransaction: 99,
        }),
      ],
    });

    expect(result.checks).toEqual([
      {
        accountKey: "acct-10",
        securityHandle: 1,
        symbol: "VOO",
        lotQuantity: 6,
        replayQuantity: 6,
        delta: 0,
        matches: true,
      },
    ]);
    expect(result.warnings).toEqual([]);
  });

  // A seeded mismatch must warn, never fail the import: PR #192's investment
  // accounts were wrong precisely because bad positions were written silently.
  it("warns, naming the account and security, when they disagree", () => {
    const result = crossCheckHoldings({
      ...base,
      transactions: [tx(InvestmentAction.BUY, 10)],
      lots: [mnyLot({ account: 10, security: 1, quantity: 4 })],
    });

    expect(result.checks[0]).toMatchObject({
      lotQuantity: 4,
      replayQuantity: 10,
      delta: 6,
      matches: false,
    });
    expect(result.warnings).toEqual([
      {
        code: "holdingsMismatch",
        subject: "Brokerage - Investments: VOO",
        detail: "replay 10 vs file 4",
      },
    ]);
  });

  it("reports a position the lots know about and the replay does not", () => {
    const result = crossCheckHoldings({
      ...base,
      transactions: [],
      lots: [mnyLot({ account: 10, security: 1, quantity: 12 })],
    });

    expect(result.checks[0]).toMatchObject({
      lotQuantity: 12,
      replayQuantity: 0,
      matches: false,
    });
  });

  it("ignores lots in an account the user left out", () => {
    const result = crossCheckHoldings({
      ...base,
      transactions: [],
      lots: [mnyLot({ account: 77, security: 1, quantity: 12 })],
    });

    expect(result.checks).toEqual([]);
  });

  it("drops lines both readings agree are closed positions", () => {
    const result = crossCheckHoldings({
      ...base,
      transactions: [tx(InvestmentAction.BUY, 5), tx(InvestmentAction.SELL, 5)],
      lots: [
        mnyLot({
          account: 10,
          security: 1,
          quantity: 5,
          buyTransaction: 8,
          sellTransaction: 9,
        }),
      ],
    });

    expect(result.checks).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it("tolerates rounding at the eighth decimal place", () => {
    const result = crossCheckHoldings({
      ...base,
      transactions: [tx(InvestmentAction.BUY, 10)],
      lots: [mnyLot({ account: 10, security: 1, quantity: 10.000000001 })],
    });

    expect(result.checks[0].matches).toBe(true);
  });

  describe("a security Money keeps no lots for", () => {
    const check = (
      trades: MoneyShareCount | undefined,
      mapped: MappedInvestmentTransaction[],
    ) =>
      crossCheckHoldings({
        accounts: accountsFixture(),
        securities: securitiesWithCd,
        transactions: [tx(InvestmentAction.BUY, 10), ...mapped],
        // A LOT row for the fund only; the CD has none.
        lots: [mnyLot({ account: 10, security: 1, quantity: 10 })],
        tradePositions: new Map(
          trades === undefined ? [] : [["acct-10|2", trades]],
        ),
      });
    const cdOf = (result: ReturnType<typeof check>) =>
      result.checks.find((line) => line.symbol === "CD-5PCT");
    const bought = tx(InvestmentAction.BUY, 5, { securityHandle: 2 });

    it("is checked against Money's trade rows, not a zero", () => {
      const result = check({ quantity: 5, unreadRows: 0 }, [bought]);

      expect(cdOf(result)).toEqual({
        accountKey: "acct-10",
        securityHandle: 2,
        symbol: "CD-5PCT",
        lotQuantity: 5,
        replayQuantity: 5,
        delta: 0,
        matches: true,
      });
      expect(result.warnings).toEqual([]);
    });

    // Issue #3350: this compared the replay with itself and matched.
    it("differs when the import missed one of those rows", () => {
      const result = check({ quantity: 7.77, unreadRows: 0 }, [bought]);

      expect(cdOf(result)).toMatchObject({
        lotQuantity: 7.77,
        replayQuantity: 5,
        delta: -2.77,
        matches: false,
      });
      expect(result.warnings).toEqual([
        {
          code: "holdingsMismatch",
          subject: "Brokerage - Investments: CD-5PCT",
          detail: "replay 5 vs file 7.77",
        },
      ]);
    });

    it("is listed when the import missed the whole position", () => {
      expect(cdOf(check({ quantity: 5, unreadRows: 0 }, []))).toMatchObject({
        lotQuantity: 5,
        replayQuantity: 0,
        matches: false,
      });
    });

    it("differs when the import wrote shares the file has no row for", () => {
      expect(cdOf(check(undefined, [bought]))).toMatchObject({
        lotQuantity: 0,
        replayQuantity: 5,
        matches: false,
      });
    });

    it("is unknown, never a match, when a row of it could not be read", () => {
      const result = check({ quantity: null, unreadRows: 1 }, [bought]);

      expect(cdOf(result)).toMatchObject({
        lotQuantity: null,
        replayQuantity: 5,
        delta: null,
        matches: false,
        unreadRows: 1,
      });
      expect(result.warnings[0].detail).toBe("replay 5, 1 rows not read");
    });
  });

  // A security that genuinely has an open lot but disagrees with the replay is
  // still a real mismatch: the lot-less fallback must not swallow it.
  it("still flags a security whose open lot disagrees with the replay", () => {
    const result = crossCheckHoldings({
      ...base,
      securities: securitiesWithCd,
      transactions: [
        tx(InvestmentAction.BUY, 10),
        tx(InvestmentAction.BUY, 5, { securityHandle: 2 }),
      ],
      lots: [
        mnyLot({ account: 10, security: 1, quantity: 10 }),
        mnyLot({ account: 10, security: 2, quantity: 4 }),
      ],
    });

    const cd = result.checks.find((check) => check.symbol === "CD-5PCT");
    expect(cd).toMatchObject({
      lotQuantity: 4,
      replayQuantity: 5,
      matches: false,
    });
    expect(result.warnings).toContainEqual({
      code: "holdingsMismatch",
      subject: "Brokerage - Investments: CD-5PCT",
      detail: "replay 5 vs file 4",
    });
  });

  it("passes a partly covered short the lots agree on", () => {
    const result = crossCheckHoldings({
      ...base,
      transactions: [
        tx(InvestmentAction.SHORT_SELL, 116),
        tx(InvestmentAction.BUY_TO_COVER, 5.17),
      ],
      lots: [
        mnyLot({
          account: 10,
          security: 1,
          quantity: 110.83,
          sellTransaction: 227,
        }),
        mnyLot({
          account: 10,
          security: 1,
          quantity: 5.17,
          buyTransaction: 229,
          sellTransaction: 227,
        }),
      ],
    });

    expect(result.checks).toEqual([
      expect.objectContaining({
        lotQuantity: -110.83,
        replayQuantity: -110.83,
        delta: 0,
        matches: true,
      }),
    ]);
    expect(result.warnings).toEqual([]);
  });

  // The short reading must not swallow a cover the import dropped.
  it("still flags a short whose open lot disagrees with the replay", () => {
    const result = crossCheckHoldings({
      ...base,
      transactions: [tx(InvestmentAction.SHORT_SELL, 116)],
      lots: [
        mnyLot({
          account: 10,
          security: 1,
          quantity: 110.83,
          sellTransaction: 227,
        }),
      ],
    });

    expect(result.warnings).toEqual([
      {
        code: "holdingsMismatch",
        subject: "Brokerage - Investments: VOO",
        detail: "replay -116 vs file -110.83",
      },
    ]);
  });
});
