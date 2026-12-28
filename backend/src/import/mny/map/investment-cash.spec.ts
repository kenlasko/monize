import { InvestmentAction } from "../../../securities/entities/investment-transaction.entity";
import { TransactionStatus } from "../../../transactions/entities/transaction.entity";
import {
  MappedInvestmentTransaction,
  MappedInvestments,
  MnyInvestmentCashSource,
} from "../model/mny-import-model";
import {
  mnySplit,
  mnyTransaction,
  mnyTransfer,
  transactionData,
} from "../__fixtures__/mny-row-builders";
import {
  adoptCashLegTags,
  applyInvestmentCashSources,
  excludedCashAccountWarnings,
  investmentWritesOwnCashRow,
  referencedTradeTags,
  tradesByHandle,
} from "./investment-cash";

/**
 * The join between the two mappers, in isolation.
 *
 * `trade-cash-legs.spec.ts` covers what a Money file produces end to end; this
 * covers the three answers this module gives on its own -- which trades the
 * transaction mapper may see, which of them writes its own cash row, and what
 * rate a trade settled at when its funding row is in another currency.
 */

function trade(
  overrides: Partial<MappedInvestmentTransaction> = {},
): MappedInvestmentTransaction {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    handle: 21,
    accountKey: "acct-5",
    cashAccountKey: "acct-6",
    fundingAccountKey: null,
    cashTransactionId: null,
    transactionSplitId: null,
    securityHandle: 9,
    action: InvestmentAction.BUY,
    transactionDate: "2026-03-01",
    quantity: 10,
    price: 240,
    commission: 0,
    accruedInterest: 0,
    totalAmount: 2400,
    currencyCode: "USD",
    securityCurrencyCode: "USD",
    exchangeRate: 1,
    cashAmount: -2400,
    status: TransactionStatus.CLEARED,
    payeeHandle: null,
    incomeCategoryHandle: null,
    description: null,
    linkedInvestmentId: null,
    tagHandles: [],
    ...overrides,
  };
}

function investments(
  transactions: MappedInvestmentTransaction[],
): MappedInvestments {
  return {
    transactions,
    referencedSecurities: new Set(),
    referencedPayees: new Set(),
    referencedCategories: new Set(),
    transfersPaired: 0,
    rateGaps: [],
    skipped: 0,
    warnings: [],
  };
}

function source(
  overrides: Partial<MnyInvestmentCashSource> = {},
): MnyInvestmentCashSource {
  return {
    accountKey: "acct-1",
    currencyCode: "USD",
    amount: -2400,
    status: TransactionStatus.CLEARED,
    transactionId: "bbbbbbbb-0000-0000-0000-000000000001",
    splitId: null,
    ...overrides,
  };
}

describe("investmentWritesOwnCashRow", () => {
  it("is true for a trade settling in its own cash sleeve", () => {
    expect(investmentWritesOwnCashRow(trade())).toBe(true);
  });

  it("is false for an action that moves no cash", () => {
    expect(
      investmentWritesOwnCashRow(
        trade({
          action: InvestmentAction.ADD_SHARES,
          cashAccountKey: null,
          cashAmount: 0,
        }),
      ),
    ).toBe(false);
  });

  it("is false once the trade has adopted a banking row as its cash leg", () => {
    // Issue #1212: writing a second row is the duplicate in the register, and
    // counting it again is the balance moving twice.
    expect(
      investmentWritesOwnCashRow(
        trade({ cashAccountKey: "acct-1", cashTransactionId: "row" }),
      ),
    ).toBe(false);
  });

  it("is false for a trade embedded in a split leg", () => {
    expect(
      investmentWritesOwnCashRow(
        trade({ cashAccountKey: "acct-1", transactionSplitId: "leg" }),
      ),
    ).toBe(false);
  });
});

describe("tradesByHandle", () => {
  it("keys the trades the transaction mapper may act on", () => {
    const map = tradesByHandle(investments([trade()]));

    expect(map.get(21)).toEqual({
      accountKey: "acct-5",
      action: InvestmentAction.BUY,
      cashAmount: -2400,
      accruedInterest: 0,
      status: TransactionStatus.CLEARED,
    });
  });

  it("gives a converted trade's accrued interest in the cash's currency", () => {
    const map = tradesByHandle(
      investments([
        trade({ accruedInterest: 22.8, cashAccruedInterest: 4.56 }),
      ]),
    );

    expect(map.get(21)?.accruedInterest).toBe(4.56);
  });

  it("leaves out a row with no Money handle", () => {
    // A `SEC_SPLIT`-derived row has no `TRN` behind it, so no banking row can
    // be paired with it.
    expect(tradesByHandle(investments([trade({ handle: null })])).size).toBe(0);
  });

  it("gives a row Money recorded as one the cash of the legs written for it", () => {
    // An employee Exercise & Sell: the record-only exercise moves nothing,
    // its purchase and sale move -500 and +1,250 for Money's one 750 row.
    const map = tradesByHandle(
      investments([
        trade({
          action: InvestmentAction.OPTION_EXERCISE,
          cashAmount: 0,
          cashAccountKey: null,
        }),
        trade({ handle: null, sourceHandle: 21, cashAmount: -500 }),
        trade({
          handle: null,
          sourceHandle: 21,
          action: InvestmentAction.SELL,
          cashAmount: 1250,
        }),
        trade({ handle: null, cashAmount: 99 }),
      ]),
    );

    expect([...map.keys()]).toEqual([21]);
    expect(map.get(21)).toMatchObject({
      action: InvestmentAction.OPTION_EXERCISE,
      cashAmount: 750,
      cashInOwnSleeveOnly: true,
    });
  });
});

describe("applyInvestmentCashSources", () => {
  it("returns the investments unchanged when nothing was paired", () => {
    const mapped = investments([trade()]);

    expect(applyInvestmentCashSources(mapped, new Map())).toBe(mapped);
  });

  it("points a funded trade at the row that paid for it", () => {
    const result = applyInvestmentCashSources(
      investments([trade()]),
      new Map([[21, source()]]),
    );

    expect(result.transactions[0]).toMatchObject({
      cashAccountKey: "acct-1",
      fundingAccountKey: "acct-1",
      cashTransactionId: "bbbbbbbb-0000-0000-0000-000000000001",
      transactionSplitId: null,
      exchangeRate: 1,
    });
  });

  it("names no funding account for a trade embedded in a split", () => {
    // `createEmbeddedForSplit` writes `fundingAccountId: null`: the parent
    // transaction's own account is the cash side, and naming a funding account
    // as well would claim a second one.
    const result = applyInvestmentCashSources(
      investments([trade()]),
      new Map([[21, source({ transactionId: null, splitId: "leg-1" })]]),
    );

    expect(result.transactions[0]).toMatchObject({
      cashAccountKey: "acct-1",
      fundingAccountKey: null,
      cashTransactionId: null,
      transactionSplitId: "leg-1",
    });
  });

  it("derives the rate from the two amounts Money recorded", () => {
    // 3,120 CAD leaving the chequing account for a 2,400 USD purchase. 1 here
    // would post the cash unconverted, which is the whole FX spread.
    const result = applyInvestmentCashSources(
      investments([trade()]),
      new Map([[21, source({ currencyCode: "CAD", amount: -3_120 })]]),
    );

    expect(result.transactions[0].exchangeRate).toBe(1.3);
  });

  it("keeps the rate a converted trade already carries", () => {
    // A CAD account buying a USD security: the total is in USD and the rate
    // 1.25 is security -> account. The funding row settles in the account's own
    // currency, so adopting it must not reset the rate to 1.
    const result = applyInvestmentCashSources(
      investments([
        trade({
          currencyCode: "CAD",
          securityCurrencyCode: "USD",
          totalAmount: 2400,
          exchangeRate: 1.25,
          cashAmount: -3_000,
        }),
      ]),
      new Map([[21, source({ currencyCode: "CAD", amount: -3_000 })]]),
    );

    expect(result.transactions[0].exchangeRate).toBe(1.25);
  });

  it("does not invent a rate it cannot derive", () => {
    // Unreachable from a real file -- a trade with no total moves no cash, so
    // it is never paired -- but a rate is a division and Infinity is worse than
    // a wrong number: it would be stored, then multiplied by the cash amount.
    const result = applyInvestmentCashSources(
      investments([trade({ totalAmount: 0 })]),
      new Map([[21, source({ currencyCode: "CAD" })]]),
    );

    expect(result.transactions[0].exchangeRate).toBe(1);
  });

  it("voids a trade whose funding row records money that did not move", () => {
    // Two rows describing one movement of money share the VOID boundary. Left
    // active, the trade would keep its shares while the cash side said the
    // purchase never happened.
    const result = applyInvestmentCashSources(
      investments([trade()]),
      new Map([[21, source({ status: TransactionStatus.VOID })]]),
    );

    expect(result.transactions[0].status).toBe(TransactionStatus.VOID);
  });

  it("gives an embedded trade its parent's status outright", () => {
    // `createEmbeddedForSplit` does the same: the parent owns an embedded row's
    // status, so a reconciled paycheque's investment line is reconciled too.
    const result = applyInvestmentCashSources(
      investments([trade({ status: TransactionStatus.UNRECONCILED })]),
      new Map([
        [
          21,
          source({
            transactionId: null,
            splitId: "leg-1",
            status: TransactionStatus.RECONCILED,
          }),
        ],
      ]),
    );

    expect(result.transactions[0].status).toBe(TransactionStatus.RECONCILED);
  });

  it("leaves an adopted funding row's reconciliation state per-ledger", () => {
    // Only VOID is shared. A cleared bank row does not make the trade cleared.
    const result = applyInvestmentCashSources(
      investments([trade({ status: TransactionStatus.UNRECONCILED })]),
      new Map([[21, source({ status: TransactionStatus.RECONCILED })]]),
    );

    expect(result.transactions[0].status).toBe(TransactionStatus.UNRECONCILED);
  });

  it("leaves other trades alone", () => {
    const result = applyInvestmentCashSources(
      investments([trade(), trade({ id: "other", handle: 30 })]),
      new Map([[21, source()]]),
    );

    expect(result.transactions[1].cashTransactionId).toBeNull();
    expect(result.transactions[1].cashAccountKey).toBe("acct-6");
  });

  // One event, one status and one rate: the interest of a payout voided on
  // the cash side was never paid (issue #3353).
  it("settles a redemption's accrued interest as the redemption", () => {
    const redemption = trade({
      action: InvestmentAction.REDEEM,
      totalAmount: 100,
      accruedInterest: 8,
      cashAmount: 108,
      linkedInvestmentId: "companion",
    });
    const companion = trade({
      id: "companion",
      handle: null,
      action: InvestmentAction.INTEREST,
      cashAccountKey: null,
      cashAmount: 0,
      totalAmount: 8,
      linkedInvestmentId: redemption.id,
    });

    const { transactions } = applyInvestmentCashSources(
      investments([redemption, companion]),
      new Map([
        [
          21,
          source({
            status: TransactionStatus.VOID,
            currencyCode: "CAD",
            amount: 135,
          }),
        ],
      ]),
    );

    expect(
      transactions.map((row) => [row.action, row.status, row.exchangeRate]),
    ).toEqual([
      [InvestmentAction.REDEEM, TransactionStatus.VOID, 1.25],
      [InvestmentAction.INTEREST, TransactionStatus.VOID, 1.25],
    ]);
    // Its cash is the redemption's: the companion still adopts no row.
    expect(transactions[1]).toMatchObject({
      cashAccountKey: null,
      cashTransactionId: null,
    });
  });
});

describe("adoptCashLegTags", () => {
  it("unions the sleeve row's items onto the trade that replaces it, each once", () => {
    const result = adoptCashLegTags(
      investments([
        trade({ handle: 21, tagHandles: [552] }),
        trade({ id: "22222222-2222-2222-2222-222222222222", handle: 22 }),
      ]),
      new Map([[21, [552, 700]]]),
    );

    expect(result.transactions.map((row) => row.tagHandles)).toEqual([
      [552, 700],
      [],
    ]);
  });

  it("returns the input untouched when no sleeve row carried anything", () => {
    const input = investments([trade()]);

    expect(adoptCashLegTags(input, new Map())).toBe(input);
  });
});

describe("referencedTradeTags", () => {
  it("counts only trades whose cash leg this import writes", () => {
    const result = referencedTradeTags(
      investments([
        trade({ tagHandles: [552] }),
        // Funded from a banking row: that row carried its own tags.
        trade({ cashTransactionId: "tx-1", tagHandles: [700] }),
        // Share-only: no cash leg for a tag to land on.
        trade({ cashAccountKey: null, cashAmount: 0, tagHandles: [701] }),
      ]),
    );

    expect([...result]).toEqual([552]);
  });
});

describe("excludedCashAccountWarnings", () => {
  const imported = new Map([
    [1, "acct-1"],
    [5, "acct-5"],
    [6, "acct-6"],
  ]);
  /** The trade 21 in account 5, paid by row 20 in `payer`. */
  const codes = (
    payer: number | null,
    trades = [trade()],
    splits: Parameters<typeof mnySplit>[0][] = [],
  ) =>
    excludedCashAccountWarnings(
      investments(trades),
      transactionData({
        transactions: [
          mnyTransaction({ handle: 19, account: 77 }),
          mnyTransaction({ handle: 20, account: payer }),
          mnyTransaction({ handle: 21, account: 5, security: 9 }),
        ],
        splits: splits.map((split) => mnySplit(split)),
        transfers: [mnyTransfer({ from: 20, to: 21 })],
      }),
      imported,
    ).map(({ code, subject, detail, row }) => [
      code,
      subject,
      detail,
      row?.amount,
    ]);

  const named = (amount: number) => [
    ["tradeCashAcrossExcludedAccount", "htrn=21", "hacct=77", amount],
  ];

  it("names a trade paid from an account left out of the import", () => {
    expect(codes(77)).toEqual(named(-2400));
  });

  it("reads a split leg's account from its parent", () => {
    expect(codes(null, [trade()], [{ parent: 19, child: 20 }])).toEqual(
      named(-2400),
    );
  });

  it("names a row once at its net cash, however many legs write it", () => {
    const leg = trade({ handle: null, sourceHandle: 21, cashAmount: -1000 });
    expect(codes(77, [leg, { ...leg, id: "leg-2", cashAmount: 1500 }])).toEqual(
      named(500),
    );
  });

  it.each([
    ["the paying account is imported", 1, trade()],
    ["the trade is void", 77, trade({ status: TransactionStatus.VOID })],
    ["the trade moves no cash", 77, trade({ cashAmount: 0 })],
    ["the row is paired with nothing", 77, trade({ handle: 99 })],
  ])("says nothing when %s", (_case, payer, row) => {
    expect(codes(payer, [row])).toEqual([]);
  });
});
