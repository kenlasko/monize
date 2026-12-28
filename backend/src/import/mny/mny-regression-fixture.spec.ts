import { InvestmentAction } from "../../securities/entities/investment-transaction.entity";
import { sumMoney } from "../../common/round.util";
import { readMnyFixture } from "./__fixtures__/mny-fixtures";
import {
  readMoneyInvestments,
  readMoneyRegister,
} from "./__fixtures__/money-report-exports";
import { MnyParserService } from "./mny-parser.service";
import * as tables from "./tables/read-mny-tables";

/**
 * `sample-moneyplus-regression.mny` against Money's own two reports of it
 * (discussion #3337): 133 investment rows of 25 activities over stocks, funds,
 * bonds, CDs, indexes and options, and eight cash registers in BRL and USD.
 *
 * The import agrees with both. If a row is ever found to disagree, state what
 * Money says in an `it.failing`, and make it a plain `it` in the commit that
 * fixes it; never change the figure to what the import produces.
 */
describe("the Money Plus regression file against Money's own reports", () => {
  const parsed = new MnyParserService().parse({
    buffer: readMnyFixture("sampleMoneyPlusRegression"),
    userDefaultCurrency: "CAD",
    asOf: "2099-12-31",
  });
  const register = readMoneyRegister();
  const reported = readMoneyInvestments();

  /** Money's label for each activity in the file, as Monize's action. */
  const ACTION: Record<string, InvestmentAction> = {
    Buy: InvestmentAction.BUY,
    Sell: InvestmentAction.SELL,
    Dividend: InvestmentAction.DIVIDEND,
    Interest: InvestmentAction.INTEREST,
    "Other Income": InvestmentAction.MISC_INCOME,
    "Other Expense": InvestmentAction.MISC_EXPENSE,
    "Return of Capital": InvestmentAction.RETURN_OF_CAPITAL,
    "Reinvest Dividend": InvestmentAction.REINVEST,
    "Reinvest Interest": InvestmentAction.REINVEST_INTEREST,
    "S-Term Cap Gains Dist": InvestmentAction.CAPITAL_GAIN_SHORT,
    "Mid-Term Cap Gains Dist": InvestmentAction.CAPITAL_GAIN_MEDIUM,
    "L-Term Cap Gains Dist": InvestmentAction.CAPITAL_GAIN_LONG,
    "Reinvest S-Term CG Dist": InvestmentAction.REINVEST_CAPITAL_GAIN_SHORT,
    "Reinvest Mid-Term CG Dist": InvestmentAction.REINVEST_CAPITAL_GAIN_MEDIUM,
    "Reinvest L-Term CG Dist": InvestmentAction.REINVEST_CAPITAL_GAIN_LONG,
    "Add Shares": InvestmentAction.ADD_SHARES,
    "Remove Shares": InvestmentAction.REMOVE_SHARES,
    "Redeem CD/Bond": InvestmentAction.REDEEM,
    "Short Sell": InvestmentAction.SHORT_SELL,
    "Cover Short": InvestmentAction.BUY_TO_COVER,
    "Buy to Open": InvestmentAction.BUY_TO_OPEN,
    "Sell to Close": InvestmentAction.SELL_TO_CLOSE,
    "Sell to Open": InvestmentAction.SELL_TO_OPEN,
    "Buy to Close": InvestmentAction.BUY_TO_CLOSE,
    Expire: InvestmentAction.EXPIRATION,
  };
  /**
   * Rows Monize records under another action on purpose: a bond sale carrying
   * accrued interest is a redemption, and the option leg of an exercise is an
   * exercise (`docs/specs/stock-options.md`).
   */
  const RECORDED_AS: Record<string, InvestmentAction> = {
    "2024-04-30 TST_BOND_USD": InvestmentAction.REDEEM,
    "2024-05-19 TST_OPCAO_USD": InvestmentAction.EXERCISE,
  };

  const securities = new Map(
    parsed.securities.securities.map((security) => [security.handle, security]),
  );
  /** Contracts become units of the underlying, 100 to a contract. */
  const unitsPerContract = new Map(
    parsed.securities.securities.map((security) => [
      security.name,
      security.optionTerms?.contractSize ?? 1,
    ]),
  );
  const expectedRow = (row: (typeof reported)[number]) =>
    [
      row.date,
      row.security,
      RECORDED_AS[`${row.date} ${row.security}`] ?? ACTION[row.activity],
      row.quantity === null
        ? null
        : Number(
            (
              row.quantity * (unitsPerContract.get(row.security) as number)
            ).toFixed(8),
          ),
    ].join(" | ");
  // A trade with no handle is a line the import adds, not a row of Money's.
  const importedRows = parsed.investments.transactions
    .filter((trade) => trade.handle !== null)
    .map((trade) =>
      [
        trade.transactionDate,
        securities.get(trade.securityHandle)?.name,
        trade.action,
        trade.quantity,
      ].join(" | "),
    );

  const usd1 = "TESTE Invest USD 1 (Cash)";
  const moneyTotal = (account: string) =>
    sumMoney(
      register
        .filter((row) => row.account === account)
        .map((row) => row.amount),
    );
  const accountKey = (account: string) =>
    parsed.accounts.accounts.find(
      ({ name }) => name === account.replace(" (Cash)", " - Cash"),
    )?.key as string;
  const importedBalance = (account: string) =>
    parsed.expectedBalances.get(accountKey(account));
  const registerBalance = (account: string) =>
    parsed.fileBalances?.get(accountKey(account));

  it("reads every dated row of both reports", () => {
    expect([register.length, reported.length]).toEqual([108, 133]);
    expect(reported.filter((row) => !(row.activity in ACTION))).toEqual([]);
  });

  it.each([
    ["TESTE Banco BRL 1", 38013.18],
    ["TESTE Banco BRL 2", 2007.77],
    ["TESTE Banco USD 1", 70122.74],
    ["TESTE Banco USD 2", 1127.47],
    ["TESTE Invest BRL 1 (Cash)", 20712.84],
    ["TESTE Invest BRL 2 (Cash)", 20489.87],
    [usd1, 42262.78],
    ["TESTE Invest USD 2 (Cash)", 30004],
  ])("ends %s at Money's %d", (account, total) => {
    expect([
      moneyTotal(account),
      registerBalance(account),
      importedBalance(account),
    ]).toEqual([total, total, total]);
  });

  it("imports every investment row as Money's activity and quantity", () => {
    const expected = reported.map(expectedRow);

    expect(expected).toHaveLength(133);
    expect([...importedRows].sort()).toEqual([...expected].sort());
  });

  // Money pays a CD's interest as its own split leg and a bond sale's inside
  // the one cash row, and both arrive once (issue #1238).
  it.each([
    ["BND-02", usd1, 98.97, 8.72, 107.69],
    ["CD-08", "TESTE Banco USD 1", 118.14, 4.56, 122.7],
    ["CD-09", "TESTE Banco USD 1", 215.41, 5.61, 221.02],
  ])("pays %s into %s once", (memo, account, proceeds, interest, paid) => {
    const trade = parsed.investments.transactions.find(
      (entry) =>
        entry.handle !== null &&
        entry.description === memo &&
        entry.action === InvestmentAction.REDEEM,
    );

    expect(trade).toMatchObject({
      totalAmount: proceeds,
      accruedInterest: interest,
      cashAmount: paid,
    });
    expect(register).toContainEqual({
      date: trade?.transactionDate,
      account,
      amount: paid,
    });
  });

  // Four shorts are open in Money's lots, on the sell side. TSTO* has no lot at
  // all, so it is held against Money's trade rows (issues #3351, #3350).
  it("agrees with Money's open lots on every holding, short ones included", () => {
    expect(
      parsed.holdingChecks
        .filter((check) => (check.lotQuantity ?? 0) < 0)
        .map((check) => [check.symbol, check.lotQuantity]),
    ).toEqual([
      ["TSTA*", -110.83],
      ["TSTB*-2", -208.84],
      ["TSTF*", -142.51],
      ["TSTI*", -125.68],
      ["TSTO*", -165.28],
    ]);
    expect(parsed.holdingChecks).toHaveLength(17);
    expect(parsed.holdingChecks.filter((check) => !check.matches)).toEqual([]);
    expect(
      parsed.warnings.filter(({ code }) => code === "holdingsMismatch"),
    ).toEqual([]);
  });

  it("knows every activity code in the file", () => {
    expect(
      parsed.investments.warnings.filter(
        ({ code }) => code === "unknownInvestmentAction",
      ),
    ).toEqual([]);
    expect(parsed.investments.skipped).toBe(0);
  });

  // Mid-term gains: act 25 pays cash, act 28 buys shares and moves none.
  it.each([
    ["MF-15", InvestmentAction.CAPITAL_GAIN_MEDIUM, null, 100.51, 100.51],
    ["OTH-15", InvestmentAction.CAPITAL_GAIN_MEDIUM, null, 100.74, 100.74],
    ["MF-18", InvestmentAction.REINVEST_CAPITAL_GAIN_MEDIUM, 2.54, 25.4, 0],
    ["OTH-18", InvestmentAction.REINVEST_CAPITAL_GAIN_MEDIUM, 2.77, 27.7, 0],
  ])("imports %s as %s", (memo, action, quantity, total, cash) => {
    expect(
      parsed.investments.transactions.find(
        (entry) => entry.description === memo && entry.action === action,
      ),
    ).toMatchObject({ quantity, totalAmount: total, cashAmount: cash });
  });

  // Issue #3349: the shares held after every row of Money's report. A skipped
  // reinvestment left them 2.54 and 2.77 short.
  it.each([
    ["TST_FUNDO_USD", 1039.12],
    ["TST_OTHER_BRL", 1065.05],
  ])("holds %s at %d shares", (name, shares) => {
    const check = parsed.holdingChecks.find(
      (entry) => securities.get(entry.securityHandle)?.name === name,
    );

    expect(check).toMatchObject({ replayQuantity: shares, matches: true });
  });

  // OTH-18 imported for its cash only: the row is there, its 2.77 shares are
  // not, and Money keeps no lots for this security to say so.
  it("does not match a holding whose reinvestment has no TRN_INV row", () => {
    const readTables = tables.readMnyTables;
    const spy = jest
      .spyOn(tables, "readMnyTables")
      .mockImplementation((...args) => {
        const read = readTables(...args);
        return {
          ...read,
          investments: {
            ...read.investments,
            investmentDetails: read.investments.investmentDetails.filter(
              (detail) => detail.transaction !== 75,
            ),
          },
        };
      });
    const short = new MnyParserService().parse({
      buffer: readMnyFixture("sampleMoneyPlusRegression"),
      userDefaultCurrency: "CAD",
      asOf: "2099-12-31",
    });
    spy.mockRestore();

    expect(short.holdingChecks.filter((check) => !check.matches)).toEqual([
      expect.objectContaining({
        securityHandle: 15,
        lotQuantity: null,
        replayQuantity: 1062.28,
        unreadRows: 1,
      }),
    ]);
  });

  // Return of Capital (act 8). V185 is paid straight into a bank account.
  it.each([
    ["STK-06", usd1, 100.12],
    ["IDX-06", usd1, 100.27],
    ["MF-07", usd1, 100.43],
    ["OTH-07", "TESTE Invest BRL 1 (Cash)", 100.66],
    ["BND-06", usd1, 101.11],
    ["V185", "TESTE Banco USD 1", 201.85],
  ])("returns %s's capital to %s", (memo, account, amount) => {
    const trade = parsed.investments.transactions.find(
      (entry) =>
        entry.description === memo &&
        entry.action === InvestmentAction.RETURN_OF_CAPITAL,
    );

    expect(trade).toMatchObject({
      quantity: null,
      totalAmount: amount,
      cashAmount: amount,
      cashAccountKey: accountKey(account),
    });
    expect(register).toContainEqual({
      date: trade?.transactionDate,
      account,
      amount,
    });
  });

  // Issue #3353: Money files every closing trade under Capital Gains itself,
  // and a CD's redemption under the interest it paid.
  describe("the category Money gives a closing trade", () => {
    const memosUnder = (category: string) =>
      reported
        .filter(
          (row) =>
            row.category === category &&
            // The stock legs and option closes of the two exercises, which
            // Money pays through no cash row, are not trades of their own.
            !row.memo.startsWith("Transaction from exercise") &&
            /^(Sell|Cover|Redeem|Buy to Close)/.test(row.activity),
        )
        .map((row) => row.memo)
        .sort();
    const warned = (code: string) =>
      parsed.investments.warnings
        .filter((warning) => warning.code === code)
        .map((warning) => warning.row?.memo)
        .sort();

    it("notes Capital Gains as Money's default on all 16, and warns of none", () => {
      const gains = memosUnder("Investment Income : Capital Gains");

      expect(gains).toHaveLength(16);
      expect(warned("defaultGainCategoryNotHeld")).toEqual(gains);
      expect(warned("investmentCategoryNotHeld")).toEqual([]);
    });

    it("keeps Interest on the interest of both CD redemptions, and only there", () => {
      const nameOf = (handle: number | null) =>
        handle === null
          ? null
          : (parsed.categories.categories.find((c) => c.handle === handle)
              ?.fullName ?? "not imported");
      const redemptions = parsed.investments.transactions
        .filter(
          (trade) =>
            trade.linkedInvestmentId !== null &&
            ["REDEEM", "INTEREST"].includes(trade.action),
        )
        .map((trade) => [
          trade.description,
          trade.action,
          nameOf(trade.incomeCategoryHandle),
        ])
        .sort();

      expect(memosUnder("Investment Income : Interest")).toEqual([
        "CD-08",
        "CD-09",
      ]);
      expect(redemptions).toEqual([
        ["BND-02", "INTEREST", null],
        ["BND-02", "REDEEM", null],
        ["CD-08", "INTEREST", "Investment Income:Interest"],
        ["CD-08", "REDEEM", null],
        ["CD-09", "INTEREST", "Investment Income:Interest"],
        ["CD-09", "REDEEM", null],
      ]);
    });
  });
});
