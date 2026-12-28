import { InvestmentAction } from "../../securities/entities/investment-transaction.entity";
import { sumMoney } from "../../common/round.util";
import { readMnyFixture } from "./__fixtures__/mny-fixtures";
import {
  readMoneyInvestments,
  readMoneyRegister,
} from "./__fixtures__/money-report-exports";
import { MnyParserService } from "./mny-parser.service";
import * as actions from "./model/mny-actions";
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
    expect([moneyTotal(account), importedBalance(account)]).toEqual([
      total,
      total,
    ]);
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

  // Money's four uncovered shorts are lots with a sale and no purchase, and
  // TST_OTHER_BRL_SHORT has no lot at all.
  it("agrees with Money's lots on every holding, the shorts included", () => {
    expect(parsed.holdingChecks.filter((check) => !check.matches)).toEqual([]);
    expect(
      parsed.holdingChecks
        .filter((check) => check.replayQuantity < 0)
        .map((check) => [
          securities.get(check.securityHandle)?.name,
          check.lotQuantity,
        ])
        .sort(),
    ).toEqual([
      ["TST_ACAO_USD_SHORT", -110.83],
      ["TST_BOND_USD_SHORT", -208.84],
      ["TST_FUNDO_USD_SHORT", -142.51],
      ["TST_INDEX_USD_SHORT", -125.68],
      ["TST_OTHER_BRL_SHORT", -165.28],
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

  // The state issue #3349 was reported in. Money keeps no lot for the Other
  // security, so its missing shares showed as a match.
  it("vouches for no holding a skipped reinvestment left short", () => {
    const known = actions.mapInvestmentAction;
    const spy = jest
      .spyOn(actions, "mapInvestmentAction")
      .mockImplementation((act, codes) =>
        act === actions.MNY_ACTION.REINVEST_MT_CAPITAL_GAINS
          ? null
          : known(act, codes),
      );
    const short = new MnyParserService().parse({
      buffer: readMnyFixture("sampleMoneyPlusRegression"),
      userDefaultCurrency: "CAD",
      asOf: "2099-12-31",
    });
    spy.mockRestore();

    expect(
      short.holdingChecks
        .filter((check) => !check.matches)
        .map((check) => [
          securities.get(check.securityHandle)?.name,
          check.lotQuantity,
          check.replayQuantity,
        ]),
    ).toEqual([
      ["TST_FUNDO_USD", 1039.12, 1036.58],
      ["TST_OTHER_BRL", null, 1062.28],
    ]);
  });

  // Imported for its cash only: the row is there, its 2.77 shares are not.
  it("vouches for no holding whose reinvestment lost its TRN_INV row", () => {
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
      }),
    ]);
  });
});
