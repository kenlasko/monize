import { roundMoney } from "../../../common/round.util";
import { AccountSubType } from "../../../accounts/entities/account.entity";
import { InvestmentAction } from "../../../securities/entities/investment-transaction.entity";
import { TransactionStatus } from "../../../transactions/entities/transaction.entity";
import {
  investmentData,
  mnyBill,
  mnyInvestmentDetail,
  mnySecurity,
  mnySecurityPrice,
  mnySecuritySplit,
  mnySplit,
  mnyTransaction,
  mnyTransfer,
  transactionData,
} from "../__fixtures__/mny-row-builders";
import { MappedAccounts, MappedSecurities } from "../model/mny-import-model";
import { MNY_ACTION } from "../model/mny-actions";
import { MONEY99_ACTION } from "../model/mny-money99";
import { MONEY2000_ACTION } from "../model/mny-money2000";
import { MNY_TRANSACTION_FLAG } from "../model/mny-model";
import { mapSecurities } from "./map-securities";
import { MapInvestmentsInput, mapInvestments } from "./map-investments";

/**
 * A Money investment account is an `at = 5` row plus its cash companion, which
 * `mapAccounts` turns into a linked brokerage/cash pair. These fixtures build
 * that shape directly: `hacct` 10 is the brokerage, `hacct` 11 its cash sleeve.
 */
function accountsFixture(handles: number[] = [10]): MappedAccounts {
  const accounts = handles.flatMap((handle) => [
    {
      key: `acct-${handle + 1}`,
      handle: handle + 1,
      name: `Brokerage ${handle} - Cash`,
      moneyName: `Brokerage ${handle} (Cash)`,
      accountType: "INVESTMENT" as never,
      accountSubType: AccountSubType.INVESTMENT_CASH,
      currencyCode: "USD",
      openingBalance: 0,
      creditLimit: null,
      closed: false,
      closedDate: null,
      favourite: false,
      excludeFromNetWorth: false,
      description: null,
      linkedKey: `acct-${handle}`,
    },
    {
      key: `acct-${handle}`,
      handle,
      name: `Brokerage ${handle} - Investments`,
      moneyName: `Brokerage ${handle}`,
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
      linkedKey: `acct-${handle + 1}`,
    },
  ]);

  return {
    baseCurrency: "USD",
    currencyCodes: ["USD"],
    accounts,
    keyByHandle: new Map(accounts.map((a) => [a.handle as number, a.key])),
    currencyByHandle: new Map(
      accounts.map((a) => [a.handle as number, a.currencyCode]),
    ),
    skipped: 0,
    warnings: [],
  };
}

function securitiesFixture(handles: number[] = [1]): MappedSecurities {
  return mapSecurities({
    securities: handles.map((handle) =>
      mnySecurity({
        handle,
        symbol: `SEC${handle}`,
        name: `Security ${handle}`,
      }),
    ),
    currencyByHandle: new Map(),
    baseCurrency: "USD",
    activeHandles: new Set(handles),
  });
}

/**
 * Handle 1 as the securities mapper types a security that only employee
 * option events act on: an EMPLOYEE_OPTION, the one type those events may
 * land on.
 */
function employeeOptionFixture(): MappedSecurities {
  return mapSecurities({
    securities: [mnySecurity({ handle: 1, symbol: "SEC1", name: "Grant" })],
    currencyByHandle: new Map(),
    baseCurrency: "USD",
    activeHandles: new Set([1]),
    employeeOptions: new Map([
      [1, { grantDate: null, strike: null, expirationDate: null }],
    ]),
  });
}

/**
 * The mapper's input. Money moves an investment row's cash only through a
 * `TRN_XFER` pair with its cash row, so unless `cashLinked` is false every
 * security-carrying row the spec states is paired with a cash row of its own
 * (`htrn` 90000 + its handle), the shape every cash-moving row of a real file
 * has.
 */
function input(
  overrides: Partial<MapInvestmentsInput> = {},
  { cashLinked = true }: { cashLinked?: boolean } = {},
): MapInvestmentsInput {
  const transactions = overrides.transactions ?? transactionData();
  return {
    investments: investmentData(),
    accounts: accountsFixture(),
    securities: securitiesFixture(),
    bills: [],
    exchangeRates: [],
    fileCurrencies: { base: null, byAccountHandle: new Map() },
    categoryRoots: new Set(),
    ...overrides,
    transactions:
      cashLinked && transactions.transfers.length === 0
        ? {
            ...transactions,
            transfers: transactions.transactions
              .filter((row) => row.security !== null && row.handle !== null)
              .map((row) =>
                mnyTransfer({
                  from: 90000 + (row.handle as number),
                  to: row.handle,
                }),
              ),
          }
        : transactions,
  };
}

/** A `TRN` row in the brokerage account carrying a security. */
function invRow(overrides: Parameters<typeof mnyTransaction>[0] = {}) {
  return mnyTransaction({ account: 10, security: 1, ...overrides });
}

describe("mapInvestments", () => {
  describe("action mapping", () => {
    it("maps a buy with its quantity, price and commission", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              invRow({ handle: 1, action: MNY_ACTION.BUY, amount: -1009.99 }),
            ],
          }),
          investments: investmentData({
            investmentDetails: [
              mnyInvestmentDetail({
                transaction: 1,
                quantity: 10,
                price: 100,
                commission: 9.99,
              }),
            ],
          }),
        }),
      );

      expect(result.transactions).toHaveLength(1);
      expect(result.transactions[0]).toMatchObject({
        handle: 1,
        accountKey: "acct-10",
        cashAccountKey: "acct-11",
        securityHandle: 1,
        action: InvestmentAction.BUY,
        quantity: 10,
        price: 100,
        commission: 9.99,
        totalAmount: 1009.99,
        cashAmount: -1009.99,
        currencyCode: "USD",
      });
    });

    it("maps a sell with cash arriving in the sleeve", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              invRow({ handle: 1, action: MNY_ACTION.SELL, amount: 990.01 }),
            ],
          }),
          investments: investmentData({
            investmentDetails: [
              mnyInvestmentDetail({
                transaction: 1,
                quantity: 10,
                price: 100,
                commission: 9.99,
              }),
            ],
          }),
        }),
      );

      expect(result.transactions[0]).toMatchObject({
        action: InvestmentAction.SELL,
        totalAmount: 990.01,
        cashAmount: 990.01,
      });
    });

    // PR #192 iterated TRN_INV and so dropped every cash dividend in the file.
    it("maps an act=3 dividend, which has no TRN_INV row at all", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              invRow({ handle: 1, action: MNY_ACTION.DIVIDEND, amount: 42.5 }),
            ],
          }),
        }),
      );

      expect(result.transactions).toHaveLength(1);
      expect(result.transactions[0]).toMatchObject({
        action: InvestmentAction.DIVIDEND,
        quantity: null,
        price: null,
        totalAmount: 42.5,
        cashAmount: 42.5,
        cashAccountKey: "acct-11",
      });
      expect(
        result.warnings.filter((w) => w.code === "missingInvestmentDetail"),
      ).toHaveLength(0);
    });

    describe("the row's category (docs/specs/investment-charges.md 7.4 and 11.4)", () => {
      it("makes a distribution's category its income category, written on the investment row", () => {
        const result = mapInvestments(
          input({
            transactions: transactionData({
              transactions: [
                invRow({
                  handle: 1,
                  action: MNY_ACTION.DIVIDEND,
                  amount: 42.5,
                  category: 61,
                }),
              ],
            }),
          }),
        );
        expect(result.transactions[0]).toMatchObject({
          action: InvestmentAction.DIVIDEND,
          incomeCategoryHandle: 61,
        });
        expect([...result.referencedCategories]).toEqual([61]);
        expect(
          result.warnings.filter((w) => w.code === "investmentCategoryNotHeld"),
        ).toEqual([]);
      });

      it("reports a trade's category, which its cash row used to hold and its row cannot", () => {
        const result = mapInvestments(
          input({
            transactions: transactionData({
              transactions: [
                invRow({
                  handle: 1,
                  action: MNY_ACTION.BUY,
                  amount: -1009.99,
                  category: 62,
                }),
              ],
            }),
            investments: investmentData({
              investmentDetails: [
                mnyInvestmentDetail({
                  transaction: 1,
                  quantity: 10,
                  price: 100,
                  commission: 9.99,
                }),
              ],
            }),
          }),
        );
        // Every amount as before; the commission is still the one FEE line.
        expect(result.transactions[0]).toMatchObject({
          action: InvestmentAction.BUY,
          incomeCategoryHandle: null,
          commission: 9.99,
          totalAmount: 1009.99,
          cashAmount: -1009.99,
        });
        expect(result.transactions[0].charges).toBeUndefined();
        expect([...result.referencedCategories]).toEqual([]);
        expect(
          result.warnings
            .filter((w) => w.code === "investmentCategoryNotHeld")
            .map((w) => [w.subject, w.detail]),
        ).toEqual([["htrn=1", InvestmentAction.BUY]]);
      });

      it.each([
        ["Interest", 134, 134, []],
        ["Tax-Exempt Interest", 136, 136, []],
        ["Capital Gains", 135, null, ["defaultGainCategoryNotHeld"]],
        ["the user's own", 63, null, ["investmentCategoryNotHeld"]],
      ])(
        "gives a redemption's interest the row's category only when it is one (%s)",
        (_label, category, onInterest, warnings) => {
          const result = mapInvestments(
            input({
              transactions: transactionData({
                transactions: [
                  invRow({
                    handle: 1,
                    action: MNY_ACTION.REDEEM_CD_BOND,
                    amount: 10087.5,
                    category,
                  }),
                ],
              }),
              investments: investmentData({
                investmentDetails: [
                  mnyInvestmentDetail({
                    transaction: 1,
                    quantity: 10000,
                    price: 1,
                    interest: 87.5,
                  }),
                ],
              }),
            }),
          );
          const [redemption, companion] = result.transactions;
          expect(redemption.incomeCategoryHandle).toBeNull();
          expect(companion).toMatchObject({
            action: InvestmentAction.INTEREST,
            incomeCategoryHandle: onInterest,
          });
          expect([...result.referencedCategories]).toEqual(
            onInterest === null ? [] : [onInterest],
          );
          expect(result.warnings.map((w) => w.code)).toEqual(
            expect.arrayContaining(warnings),
          );
          expect(
            result.warnings.filter((w) => w.code.endsWith("CategoryNotHeld")),
          ).toHaveLength(warnings.length);
        },
      );
    });

    // The PoC mapped act=16 to SELL, inventing proceeds and wrecking cost basis.
    it("maps act=16 to REMOVE_SHARES, never SELL", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              invRow({
                handle: 1,
                action: MNY_ACTION.REMOVE_SHARES,
                amount: 0,
              }),
            ],
          }),
          investments: investmentData({
            investmentDetails: [
              mnyInvestmentDetail({ transaction: 1, quantity: 5, price: 100 }),
            ],
          }),
        }),
      );

      expect(result.transactions[0]).toMatchObject({
        action: InvestmentAction.REMOVE_SHARES,
        quantity: 5,
        totalAmount: 0,
        cashAmount: 0,
        cashAccountKey: null,
      });
    });

    it("stores a distribution Money gives no amount for at its net, the gross less its commission (INV-CHARGE-002)", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              invRow({ handle: 1, action: MNY_ACTION.DIVIDEND, amount: 0 }),
            ],
          }),
          investments: investmentData({
            investmentDetails: [
              mnyInvestmentDetail({
                transaction: 1,
                quantity: 2,
                price: 5,
                commission: 1,
              }),
            ],
          }),
        }),
      );

      // 2 x 5.00 paid, 1.00 taken off it: 9.00 arrived. Never 11.00.
      expect(result.transactions[0]).toMatchObject({
        action: InvestmentAction.DIVIDEND,
        commission: 1,
        totalAmount: 9,
        cashAmount: 9,
      });
    });

    it.each([
      ["states the 7.50 that arrived", 7.5, 1, 10],
      ["states no amount, so 10.00 less 2.50 is derived", 0, 4, 2.5],
    ])(
      "keeps the 10.00 gross / 2.50 charges / 7.50 deposit of spec 6.3 when Money %s",
      (_label, amount, quantity, price) => {
        const result = mapInvestments(
          input({
            transactions: transactionData({
              transactions: [
                invRow({ handle: 1, action: MNY_ACTION.DIVIDEND, amount }),
              ],
            }),
            investments: investmentData({
              investmentDetails: [
                mnyInvestmentDetail({
                  transaction: 1,
                  quantity,
                  price,
                  commission: 2.5,
                }),
              ],
            }),
          }),
        );

        // The amount a row states is the net, as Money records it.
        expect(result.transactions[0]).toMatchObject({
          action: InvestmentAction.DIVIDEND,
          commission: 2.5,
          totalAmount: 7.5,
          cashAmount: 7.5,
        });
      },
    );

    it("skips and names a distribution whose derived charges are above what it paid (spec 7.3)", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              invRow({ handle: 1, action: MNY_ACTION.DIVIDEND, amount: 0 }),
            ],
          }),
          investments: investmentData({
            investmentDetails: [
              mnyInvestmentDetail({
                transaction: 1,
                quantity: 1,
                price: 2,
                commission: 2.5,
              }),
            ],
          }),
        }),
      );

      // Never a deposit of -0.50: the row is not imported, and the summary
      // counts and names it.
      expect(result.transactions).toEqual([]);
      expect(result.skipped).toBe(1);
      expect(result.warnings).toEqual([
        expect.objectContaining({
          code: "chargesExceedGross",
          subject: "htrn=1",
        }),
      ]);
    });

    it("gives a reinvestment a value but no cash leg", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              invRow({ handle: 1, action: MNY_ACTION.REINVEST, amount: 250 }),
            ],
          }),
          investments: investmentData({
            investmentDetails: [
              mnyInvestmentDetail({
                transaction: 1,
                quantity: 2.5,
                price: 100,
              }),
            ],
          }),
        }),
      );

      expect(result.transactions[0]).toMatchObject({
        action: InvestmentAction.REINVEST,
        totalAmount: 250,
        cashAmount: 0,
        cashAccountKey: null,
      });
    });

    /**
     * Money's "Interest" activity (issue #1149): fixed-income interest paid to
     * a cash account, filed on tax reports as interest. While the code's name
     * was unknown it imported as DIVIDEND, which misfiled it. The file stores
     * the amount with the opposite sign from what Money's UI shows; direction
     * comes from the action, so the sleeve is still paid into.
     */
    it("maps act=4 interest to INTEREST with cash arriving in the sleeve", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              invRow({ handle: 1, action: MNY_ACTION.INTEREST, amount: -37.2 }),
            ],
          }),
        }),
      );

      expect(result.transactions).toHaveLength(1);
      expect(result.transactions[0]).toMatchObject({
        action: InvestmentAction.INTEREST,
        quantity: null,
        price: null,
        totalAmount: 37.2,
        cashAmount: 37.2,
        cashAccountKey: "acct-11",
      });
      // Both halves are known now -- measured cash-only shape, name from
      // issue #1149 -- so the row is neither warned about nor flagged as
      // missing detail.
      expect(result.warnings).toHaveLength(0);
    });

    /**
     * Money's "Reinvest Interest" (issue #1149): CD/bond interest accrued
     * straight back into the holding. Like every reinvestment, it has a value
     * and no cash leg -- charging it to the sleeve would double-count money
     * that never landed there.
     */
    it("maps act=10 reinvested interest to REINVEST_INTEREST with no cash leg", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              invRow({
                handle: 1,
                action: MNY_ACTION.REINVEST_INTEREST,
                amount: 125.5,
              }),
            ],
          }),
          investments: investmentData({
            investmentDetails: [
              mnyInvestmentDetail({
                transaction: 1,
                quantity: 125.5,
                price: 1,
              }),
            ],
          }),
        }),
      );

      expect(result.transactions[0]).toMatchObject({
        action: InvestmentAction.REINVEST_INTEREST,
        quantity: 125.5,
        totalAmount: 125.5,
        cashAmount: 0,
        cashAccountKey: null,
      });
      // Unmeasured on any file available here, so every row stays visible in
      // the verification report.
      expect(result.warnings).toContainEqual({
        code: "unconfirmedInvestmentAction",
        subject: "htrn=1",
        detail: `act=${MNY_ACTION.REINVEST_INTEREST}`,
        row: expect.objectContaining({ handle: 1 }),
      });
    });

    /**
     * Money Plus's "Other Income" (issue #3323): stock-lending income and the
     * like, paid into the cash sleeve under the row's income category and tied
     * to the security. Money stores the amount negative, as a dividend's is.
     */
    it("maps act=6 to MISC_INCOME, cash in for its security", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              invRow({
                handle: 1,
                action: MNY_ACTION.OTHER_INCOME,
                amount: -12.34,
                category: 130,
              }),
            ],
          }),
        }),
      );

      expect(result.skipped).toBe(0);
      expect(result.transactions).toHaveLength(1);
      expect(result.transactions[0]).toMatchObject({
        action: InvestmentAction.MISC_INCOME,
        securityHandle: 1,
        quantity: null,
        totalAmount: 12.34,
        cashAmount: 12.34,
        incomeCategoryHandle: 130,
      });
      // Imported and reported: no file here measures the code's shape.
      expect(result.warnings.map((warning) => warning.code)).toEqual([
        "unconfirmedInvestmentAction",
      ]);
    });

    /**
     * Money Plus's "Return of Capital": part of the holding's own cost coming
     * back, so it carries no income category. Money leaves its INCOME or
     * EXPENSE root on the row; one the user chose is reported as not held.
     */
    it.each([
      ["Money's root", new Set([130]), []],
      ["the user's own", new Set<number>(), ["investmentCategoryNotHeld"]],
    ])(
      "maps act=8 to RETURN_OF_CAPITAL, cash in and no income (%s category)",
      (_label, categoryRoots, warnings) => {
        const result = mapInvestments(
          input({
            categoryRoots,
            transactions: transactionData({
              transactions: [
                invRow({
                  handle: 1,
                  action: MNY_ACTION.RETURN_OF_CAPITAL,
                  amount: -201.85,
                  category: 130,
                }),
              ],
            }),
          }),
        );

        expect(result.skipped).toBe(0);
        expect(result.transactions).toHaveLength(1);
        expect(result.transactions[0]).toMatchObject({
          action: InvestmentAction.RETURN_OF_CAPITAL,
          securityHandle: 1,
          quantity: null,
          totalAmount: 201.85,
          cashAmount: 201.85,
          incomeCategoryHandle: null,
        });
        expect(result.warnings.map((warning) => warning.code)).toEqual(
          warnings,
        );
      },
    );

    /**
     * Money Plus's "Other Expense" (issue #3297): cash out under the row's own
     * category, whatever sign Money stored, and no shares.
     */
    it.each([277.27, -277.27])(
      "maps act=7 to MISC_EXPENSE, one fee line of its amount (amt %p)",
      (amount) => {
        const result = mapInvestments(
          input({
            transactions: transactionData({
              transactions: [
                invRow({
                  handle: 1,
                  action: MNY_ACTION.OTHER_EXPENSE,
                  amount,
                  category: 131,
                }),
              ],
            }),
          }),
        );

        expect(result.skipped).toBe(0);
        expect(result.transactions[0]).toMatchObject({
          action: InvestmentAction.MISC_EXPENSE,
          quantity: null,
          totalAmount: 277.27,
          commission: 277.27,
          cashAmount: -277.27,
          charges: [
            { kind: "FEE", amount: 277.27, categoryHandle: 131, memo: null },
          ],
        });
        expect([...result.referencedCategories]).toEqual([131]);
        // Imported and reported: no file here measures the code's shape.
        expect(result.warnings.map((warning) => warning.code)).toEqual([
          "unconfirmedInvestmentAction",
        ]);
      },
    );

    /**
     * Money's cash capital-gain distributions (issue #1149): short-term
     * (act 24) and long-term (act 26) both pay into the cash sleeve. Monize
     * has a single CAPITAL_GAIN action, so the term distinction ends at the
     * import. As cash payouts they are expected to have no TRN_INV row, and
     * its absence is not a missing-detail defect.
     */
    it.each([
      [MNY_ACTION.ST_CAPITAL_GAINS_DIST, InvestmentAction.CAPITAL_GAIN_SHORT],
      [MNY_ACTION.LT_CAPITAL_GAINS_DIST, InvestmentAction.CAPITAL_GAIN_LONG],
    ])("maps the cash capital-gain distribution act=%p", (act, expected) => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [invRow({ handle: 1, action: act, amount: -88.4 })],
          }),
        }),
      );

      expect(result.transactions[0]).toMatchObject({
        action: expected,
        quantity: null,
        totalAmount: 88.4,
        cashAmount: 88.4,
        cashAccountKey: "acct-11",
      });
      expect(
        result.warnings.filter((w) => w.code === "missingInvestmentDetail"),
      ).toHaveLength(0);
      expect(result.warnings).toContainEqual(
        expect.objectContaining({
          code: "unconfirmedInvestmentAction",
          detail: `act=${act}`,
        }),
      );
    });

    // Mid-term (act 25), measured on sample-moneyplus-regression.mny: the same
    // cash payout, under the row's own income category, and nothing to confirm.
    it("maps the cash mid-term capital-gain distribution act=25", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              invRow({
                handle: 1,
                action: MNY_ACTION.MT_CAPITAL_GAINS_DIST,
                amount: -100.51,
                category: 135,
              }),
            ],
          }),
        }),
      );

      expect(result.transactions).toHaveLength(1);
      expect(result.transactions[0]).toMatchObject({
        action: InvestmentAction.CAPITAL_GAIN_MEDIUM,
        quantity: null,
        totalAmount: 100.51,
        cashAmount: 100.51,
        cashAccountKey: "acct-11",
        incomeCategoryHandle: 135,
      });
      expect(result.warnings).toEqual([]);
    });

    /**
     * Money's reinvested capital-gain distributions (issue #1149): short-term
     * (act 27), mid-term (act 28) and long-term (act 29) buy the distribution straight back into
     * the security -- a value, a position, and no cash leg. Issue #2962's
     * Money Plus file stores them exactly like act 9, so they map without the
     * unconfirmed-action warning.
     */
    it.each([
      [
        MNY_ACTION.REINVEST_ST_CAPITAL_GAINS,
        InvestmentAction.REINVEST_CAPITAL_GAIN_SHORT,
      ],
      [
        MNY_ACTION.REINVEST_MT_CAPITAL_GAINS,
        InvestmentAction.REINVEST_CAPITAL_GAIN_MEDIUM,
      ],
      [
        MNY_ACTION.REINVEST_LT_CAPITAL_GAINS,
        InvestmentAction.REINVEST_CAPITAL_GAIN_LONG,
      ],
    ])(
      "maps the reinvested capital-gain distribution act=%p",
      (act, expected) => {
        const result = mapInvestments(
          input({
            transactions: transactionData({
              transactions: [invRow({ handle: 1, action: act, amount: 61.75 })],
            }),
            investments: investmentData({
              investmentDetails: [
                mnyInvestmentDetail({
                  transaction: 1,
                  quantity: 2.47,
                  price: 25,
                }),
              ],
            }),
          }),
        );

        expect(result.transactions[0]).toMatchObject({
          action: expected,
          quantity: 2.47,
          totalAmount: 61.75,
          cashAmount: 0,
          cashAccountKey: null,
        });
        expect(
          result.warnings.filter(
            (w) => w.code === "unconfirmedInvestmentAction",
          ),
        ).toHaveLength(0);
      },
    );

    /**
     * Money's "Redeem CD/Bond" (issue #1149): a disposal whose cash figure may
     * carry accrued interest on top of quantity x price. TRN.amt wins as the
     * total -- recomputing from the detail would drop the accrued component --
     * so the sleeve receives exactly what Money says the redemption paid.
     */
    it("maps act=30 redeem CD/bond to REDEEM with TRN.amt as the proceeds", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              invRow({
                handle: 1,
                action: MNY_ACTION.REDEEM_CD_BOND,
                amount: 10087.5,
              }),
            ],
          }),
          investments: investmentData({
            investmentDetails: [
              // 10,000 face value; the extra 87.50 is accrued interest.
              mnyInvestmentDetail({
                transaction: 1,
                quantity: 10000,
                price: 1,
              }),
            ],
          }),
        }),
      );

      expect(result.transactions[0]).toMatchObject({
        action: InvestmentAction.REDEEM,
        quantity: 10000,
        totalAmount: 10087.5,
        cashAmount: 10087.5,
        cashAccountKey: "acct-11",
      });
    });

    /**
     * `TRN_INV.amtInt` is the accrued interest inside that `TRN.amt`. It is
     * income, not proceeds, so it comes back out of the redemption's total --
     * which the realized-gain folds measure against cost basis -- and rides on
     * a linked INTEREST companion instead. The cash the sleeve receives is
     * unchanged: one movement of money, carrying both.
     * docs/specs/redemption-accrued-interest.md section 5.
     */
    it("splits act=30's amtInt out of the proceeds onto a linked INTEREST row", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              invRow({
                handle: 1,
                action: MNY_ACTION.REDEEM_CD_BOND,
                amount: 10087.5,
              }),
            ],
          }),
          investments: investmentData({
            investmentDetails: [
              mnyInvestmentDetail({
                transaction: 1,
                quantity: 10000,
                price: 1,
                interest: 87.5,
              }),
            ],
          }),
        }),
      );

      expect(result.transactions).toHaveLength(2);
      const [redemption, companion] = result.transactions;

      expect(redemption).toMatchObject({
        action: InvestmentAction.REDEEM,
        totalAmount: 10000,
        // The interest still reaches the sleeve, in the redemption's own row.
        cashAmount: 10087.5,
        cashAccountKey: "acct-11",
        linkedInvestmentId: companion.id,
      });
      expect(companion).toMatchObject({
        action: InvestmentAction.INTEREST,
        totalAmount: 87.5,
        price: 87.5,
        quantity: null,
        // No second cash row, and no handle: nothing may adopt a banking row
        // on the companion's behalf.
        cashAmount: 0,
        cashAccountKey: null,
        handle: null,
        linkedInvestmentId: redemption.id,
      });
    });

    it("maps SELL with amtInt as Money's split redemption variant", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              invRow({
                handle: 1,
                action: MNY_ACTION.SELL,
                amount: -1234.56,
              }),
            ],
            // The cash: a parent of 1,240.00 over a principal leg paired with
            // the redemption and an interest leg of 5.44.
            transfers: [mnyTransfer({ from: 1, to: 2 })],
            splits: [
              mnySplit({ child: 2, parent: 3, position: 0 }),
              mnySplit({ child: 4, parent: 3, position: 1 }),
            ],
          }),
          investments: investmentData({
            investmentDetails: [
              mnyInvestmentDetail({
                transaction: 1,
                quantity: 1234.56,
                price: 1,
                interest: 5.44,
              }),
            ],
          }),
        }),
      );

      expect(result.transactions).toHaveLength(2);
      expect(result.transactions[0]).toMatchObject({
        action: InvestmentAction.REDEEM,
        accruedInterest: 5.44,
        totalAmount: 1234.56,
        cashAmount: 1240.0,
      });
      expect(result.transactions[1]).toMatchObject({
        action: InvestmentAction.INTEREST,
        totalAmount: 5.44,
        cashAmount: 0,
      });
    });

    // Issue #1238, row BND-02 of sample-moneyplus-regression.mny: 11.07 x 10
    // less 11.73 is 98.97, and Money's one cash row of 107.69 holds the 8.72.
    it.each([
      ["from", mnyTransfer({ from: 1, to: 2 })],
      ["to", mnyTransfer({ from: 2, to: 1 })],
    ])(
      "takes amtInt out of a SELL whose cash is one plain row (trade on %s)",
      (_side, transfer) => {
        const result = mapInvestments(
          input({
            transactions: transactionData({
              transactions: [
                invRow({
                  handle: 1,
                  action: MNY_ACTION.SELL,
                  amount: -107.69,
                }),
              ],
              transfers: [transfer],
            }),
            investments: investmentData({
              investmentDetails: [
                mnyInvestmentDetail({
                  transaction: 1,
                  quantity: 11.07,
                  price: 10,
                  commission: 11.73,
                  interest: 8.72,
                }),
              ],
            }),
          }),
        );

        expect(result.transactions).toHaveLength(2);
        expect(result.transactions[0]).toMatchObject({
          action: InvestmentAction.REDEEM,
          accruedInterest: 8.72,
          commission: 11.73,
          totalAmount: 98.97,
          cashAmount: 107.69,
        });
        expect(result.transactions[1]).toMatchObject({
          action: InvestmentAction.INTEREST,
          totalAmount: 8.72,
          cashAmount: 0,
        });
      },
    );

    it("leaves accrued interest on a non-disposal alone", () => {
      // Money records amtInt on other detail rows too, but no other action
      // pays it out, so nothing may invent an interest row from it.
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              invRow({ handle: 1, action: MNY_ACTION.BUY, amount: -500 }),
            ],
          }),
          investments: investmentData({
            investmentDetails: [
              mnyInvestmentDetail({
                transaction: 1,
                quantity: 5,
                price: 100,
                interest: 12.5,
              }),
            ],
          }),
        }),
      );

      expect(result.transactions).toHaveLength(1);
      expect(result.transactions[0]).toMatchObject({
        action: InvestmentAction.BUY,
        totalAmount: 500,
        cashAmount: -500,
      });
    });

    /**
     * `act` 12 credits units to a plan account that no cash pays for: it never
     * has a `TRN_XFER` cash counterpart in 92 occurrences, where `act` 1 has one
     * 2,015 times in 2,029. Charging its value to the sleeve, as BUY does, left
     * one employer-matched RRSP $18,457.22 overdrawn against Money's own $91.00.
     */
    it("maps act=12 to a priced Add Shares: basis kept, no cash, no income", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              invRow({
                handle: 1,
                action: MNY_ACTION.CONTRIBUTION,
                amount: 392.99,
              }),
            ],
          }),
          investments: investmentData({
            investmentDetails: [
              mnyInvestmentDetail({
                transaction: 1,
                quantity: 37.706223,
                price: 10.422481,
              }),
            ],
          }),
        }),
      );

      expect(result.transactions[0]).toMatchObject({
        action: InvestmentAction.ADD_SHARES,
        quantity: 37.706223,
        price: 10.422418, // |amt| / qty, not the stored dPrice
        totalAmount: 0,
        cashAmount: 0,
        cashAccountKey: null,
        incomeCategoryHandle: null,
      });
      expect(
        result.warnings.filter((w) => w.code === "unconfirmedInvestmentAction"),
      ).toHaveLength(0);
    });

    it("leaves act=12 with a zero amount unpriced", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              invRow({
                handle: 1,
                action: MNY_ACTION.CONTRIBUTION,
                amount: 0,
              }),
            ],
          }),
          investments: investmentData({
            investmentDetails: [
              mnyInvestmentDetail({ transaction: 1, quantity: 5, price: 0 }),
            ],
          }),
        }),
      );

      expect(result.transactions[0]).toMatchObject({
        action: InvestmentAction.ADD_SHARES,
        quantity: 5,
        price: null,
        totalAmount: 0,
        cashAmount: 0,
      });
    });

    it("takes quantity as positive even when Money stored it signed", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [invRow({ handle: 1, action: MNY_ACTION.SELL })],
          }),
          investments: investmentData({
            investmentDetails: [
              mnyInvestmentDetail({
                transaction: 1,
                quantity: -10,
                price: 100,
              }),
            ],
          }),
        }),
      );

      expect(result.transactions[0].quantity).toBe(10);
      expect(result.transactions[0].action).toBe(InvestmentAction.SELL);
    });

    it("skips an unknown act code and counts it", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [invRow({ handle: 1, action: 99 })],
          }),
        }),
      );

      expect(result.transactions).toHaveLength(0);
      expect(result.skipped).toBe(1);
      expect(result.warnings).toEqual([
        {
          code: "unknownInvestmentAction",
          subject: "htrn=1",
          detail: "act=99",
          row: expect.objectContaining({ handle: 1 }),
        },
      ]);
    });

    it("warns per row mapped through an action whose meaning is inferred", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              invRow({
                handle: 1,
                action: MNY_ACTION.CAPITAL_GAIN,
                amount: 12,
              }),
            ],
          }),
        }),
      );

      expect(result.transactions[0].action).toBe(InvestmentAction.CAPITAL_GAIN);
      expect(result.warnings).toContainEqual({
        code: "unconfirmedInvestmentAction",
        subject: "htrn=1",
        detail: `act=${MNY_ACTION.CAPITAL_GAIN}`,
        row: expect.objectContaining({ handle: 1 }),
      });
    });

    describe("a Money 2000 file", () => {
      const money2000 = (
        row: Parameters<typeof invRow>[0],
        overrides: Partial<MapInvestmentsInput> = {},
      ) =>
        mapInvestments(
          input({
            transactions: transactionData({
              actionCodes: "money2000",
              transactions: [invRow({ handle: 1, ...row })],
            }),
            ...overrides,
          }),
        );
      const detail = (
        values: Partial<ReturnType<typeof mnyInvestmentDetail>>,
      ) =>
        investmentData({
          investmentDetails: [
            mnyInvestmentDetail({ transaction: 1, ...values }),
          ],
        });

      // Issue #2975: read through the Money Plus table, act 1 was a purchase.
      it("reads act 1 as a sale", () => {
        const result = money2000(
          { action: MONEY2000_ACTION.SELL, amount: 108.5 },
          {
            investments: detail({ quantity: 2.5, price: 44, commission: 1.5 }),
          },
        );

        expect(result.transactions[0]).toMatchObject({
          action: InvestmentAction.SELL,
          quantity: 2.5,
          price: 44,
          totalAmount: 108.5,
          cashAmount: 108.5,
        });
        expect(result.warnings).toEqual([]);
      });

      it("imports a short sale as a short sale, with no warning", () => {
        const result = money2000(
          { action: MONEY2000_ACTION.SHORT_SELL, amount: 99 },
          { investments: detail({ quantity: 4, price: 25, commission: 1 }) },
        );

        expect(result.transactions[0]).toMatchObject({
          action: InvestmentAction.SHORT_SELL,
          quantity: 4,
          cashAmount: 99,
        });
        expect(result.warnings).toEqual([]);
      });

      it("imports an option exercise as a record of it, with no cash", () => {
        const result = money2000(
          { action: MONEY2000_ACTION.OPTION_EXERCISE, amount: 0 },
          {
            investments: detail({ quantity: 5, price: 29.5 }),
            securities: employeeOptionFixture(),
          },
        );

        expect(result.transactions[0]).toMatchObject({
          action: InvestmentAction.OPTION_EXERCISE,
          quantity: 5,
          price: 29.5,
          totalAmount: 0,
          cashAmount: 0,
          cashAccountKey: null,
        });
        expect(result.skipped).toBe(0);
        expect(result.warnings).toEqual([]);
      });

      it("imports an other expense as one fee line of its amount, under its category", () => {
        const result = money2000({
          action: MONEY2000_ACTION.OTHER_EXPENSE,
          amount: 0.6,
          category: 131,
        });

        expect(result.transactions[0]).toMatchObject({
          action: InvestmentAction.MISC_EXPENSE,
          commission: 0.6,
          totalAmount: 0.6,
          cashAmount: -0.6,
          incomeCategoryHandle: null,
          charges: [
            { kind: "FEE", amount: 0.6, categoryHandle: 131, memo: null },
          ],
        });
        // Created even when only referenced categories are imported.
        expect([...result.referencedCategories]).toEqual([131]);
        expect(result.warnings).toEqual([]);
      });

      it("imports other income as a distribution under its income category", () => {
        const result = money2000({
          action: MONEY2000_ACTION.OTHER_INCOME,
          amount: 0.8,
          category: 130,
        });

        expect(result.transactions[0]).toMatchObject({
          action: InvestmentAction.MISC_INCOME,
          totalAmount: 0.8,
          cashAmount: 0.8,
          incomeCategoryHandle: 130,
        });
      });

      it("prices a redemption Money stored without a price from its total", () => {
        const result = money2000(
          { action: MONEY2000_ACTION.REDEEM_CD_BOND, amount: 1010 },
          { investments: detail({ quantity: 1010, price: 0 }) },
        );

        expect(result.transactions[0]).toMatchObject({
          action: InvestmentAction.REDEEM,
          quantity: 1010,
          price: 1,
          totalAmount: 1010,
          cashAmount: 1010,
        });
      });

      it("keeps a purchase's missing price missing: only a disposal is derived", () => {
        const result = money2000(
          { action: MONEY2000_ACTION.TRANSFER_IN, amount: 0 },
          { investments: detail({ quantity: 1, price: 0 }) },
        );

        expect(result.transactions[0]).toMatchObject({
          action: InvestmentAction.ADD_SHARES,
          price: null,
        });
      });

      it("does not report a category root as a category the trade lost", () => {
        // Money 2000 files every purchase under the expense root.
        const result = money2000(
          { action: MONEY2000_ACTION.BUY, amount: 101.25, category: 131 },
          {
            investments: detail({ quantity: 2.5, price: 40, commission: 1.25 }),
            categoryRoots: new Set([130, 131]),
          },
        );

        expect(result.transactions[0].cashAmount).toBe(-101.25);
        expect(result.warnings).toEqual([]);
      });

      it.each([
        ["reports a category the user chose", 256, "investmentCategoryNotHeld"],
        ["notes Money's own Capital Gains", 135, "defaultGainCategoryNotHeld"],
      ])("%s on a trade", (_label, category, code) => {
        const result = money2000(
          { action: MONEY2000_ACTION.SELL, amount: 108.5, category },
          {
            investments: detail({ quantity: 2.5, price: 44, commission: 1.5 }),
            categoryRoots: new Set([130, 131]),
          },
        );

        expect(result.warnings.map((warning) => warning.code)).toEqual([code]);
      });

      it("says nothing about a split, which Money 2000 wrote into the trades", () => {
        const result = mapInvestments(
          input({
            transactions: transactionData({ actionCodes: "money2000" }),
            investments: investmentData({
              securitySplits: [mnySecuritySplit({ handle: 5, sharesAfter: 2 })],
              prices: [mnySecurityPrice({ security: 1, split: 5 })],
            }),
          }),
        );

        expect(result.warnings).toEqual([]);
      });
    });

    describe("a Money 97-99 file", () => {
      const money99 = (
        row: Parameters<typeof invRow>[0],
        overrides: Partial<MapInvestmentsInput> = {},
      ) =>
        mapInvestments(
          input({
            transactions: transactionData({
              format: "jet3",
              actionCodes: "money99",
              transactions: [invRow({ handle: 1, ...row })],
            }),
            ...overrides,
          }),
        );

      it("reads act 1 as a sale, where Money Plus reads it as a buy", () => {
        const result = money99({ action: MONEY99_ACTION.SELL, amount: -251 });

        expect(result.transactions[0]).toMatchObject({
          action: InvestmentAction.SELL,
          cashAmount: 251,
        });
      });

      it("reads act 4 as a dividend, where Money Plus reads it as interest", () => {
        const result = money99({ action: MONEY99_ACTION.DIVIDEND, amount: -2 });

        expect(result.transactions[0].action).toBe(InvestmentAction.DIVIDEND);
        expect(result.warnings).toEqual([]);
      });

      it("reads act 2 as interest paid to the cash account, where Money Plus reads it as a sale", () => {
        const result = money99({
          action: MONEY99_ACTION.INTEREST,
          amount: -10,
        });

        expect(result.transactions[0]).toMatchObject({
          action: InvestmentAction.INTEREST,
          quantity: null,
          totalAmount: 10,
          cashAmount: 10,
        });
        expect(result.warnings).toEqual([]);
      });

      describe("a purchase recorded by amount (a CD)", () => {
        const buyByAmount = (
          investmentDetails: ReturnType<typeof mnyInvestmentDetail>[],
        ) =>
          mapInvestments(
            input({
              transactions: transactionData({
                format: "jet3",
                actionCodes: "money99",
                transactions: [
                  invRow({
                    handle: 1,
                    action: MONEY99_ACTION.BUY,
                    amount: 100,
                  }),
                ],
              }),
              investments: investmentData({ investmentDetails }),
            }),
          );

        it("holds its principal as units of 1 when TRN_INV records no units", () => {
          const result = buyByAmount([
            mnyInvestmentDetail({ transaction: 1, commission: 1 }),
          ]);

          expect(result.transactions[0]).toMatchObject({
            action: InvestmentAction.BUY,
            quantity: 99,
            price: 1,
            commission: 1,
            totalAmount: 100,
            cashAmount: -100,
          });
          expect(result.warnings).toEqual([]);
        });

        it("does the same with no TRN_INV row, and reports nothing missing", () => {
          const result = buyByAmount([]);

          expect(result.transactions[0]).toMatchObject({
            quantity: 100,
            price: 1,
            totalAmount: 100,
          });
          expect(result.warnings).toEqual([]);
        });

        it("keeps the recorded units of a share purchase", () => {
          const result = buyByAmount([
            mnyInvestmentDetail({ transaction: 1, quantity: 4, price: 25 }),
          ]);

          expect(result.transactions[0]).toMatchObject({
            quantity: 4,
            price: 25,
          });
        });

        it("leaves a Money Plus purchase with no units cash only", () => {
          const result = mapInvestments(
            input({
              transactions: transactionData({
                transactions: [
                  invRow({ handle: 1, action: MNY_ACTION.BUY, amount: 100 }),
                ],
              }),
              investments: investmentData({
                investmentDetails: [mnyInvestmentDetail({ transaction: 1 })],
              }),
            }),
          );

          expect(result.transactions[0]).toMatchObject({
            quantity: null,
            price: null,
          });
        });
      });

      describe("interest and sales of a position held by amount (a CD)", () => {
        // `act` 3 has no measured Money 99 row: its Money 2000 meaning.
        const REINVEST_INTEREST = 3;
        const cd = (
          rows: Parameters<typeof invRow>[0][],
          investmentDetails: ReturnType<typeof mnyInvestmentDetail>[] = [],
        ) =>
          mapInvestments(
            input({
              transactions: transactionData({
                format: "jet3",
                actionCodes: "money99",
                transactions: rows.map((row) => invRow(row)),
              }),
              investments: investmentData({ investmentDetails }),
            }),
          );
        const bought = {
          handle: 1,
          action: MONEY99_ACTION.BUY,
          amount: 1000,
          date: "2026-01-01",
        };
        const interest = {
          handle: 2,
          action: REINVEST_INTEREST,
          amount: -50,
          date: "2026-02-01",
        };
        const sold = (amount: number, date = "2026-03-01") => ({
          handle: 3,
          action: MONEY99_ACTION.SELL,
          amount,
          date,
        });
        const codes = (result: ReturnType<typeof mapInvestments>) =>
          result.warnings.map((warning) => warning.code);

        it("gives each row units of 1, so the sale closes the position", () => {
          const result = cd([bought, interest, sold(-1050)]);

          expect(
            result.transactions.map(({ action, quantity, price }) => ({
              action,
              quantity,
              price,
            })),
          ).toEqual([
            { action: InvestmentAction.BUY, quantity: 1000, price: 1 },
            {
              action: InvestmentAction.REINVEST_INTEREST,
              quantity: 50,
              price: 1,
            },
            { action: InvestmentAction.SELL, quantity: 1050, price: 1 },
          ]);
          // The code's meaning is still inferred; nothing is missing.
          expect(codes(result)).toEqual(["unconfirmedInvestmentAction"]);
        });

        it("keeps a gain with no row of its own in the price, not the units", () => {
          const result = cd([bought, sold(-1080)]);

          expect(result.transactions[1]).toMatchObject({
            quantity: 1000,
            price: 1.08,
            totalAmount: 1080,
          });
          expect(codes(result)).toEqual([]);
        });

        it("adds a sale's commission back to the units it closes", () => {
          const result = cd(
            [bought, sold(-995)],
            [mnyInvestmentDetail({ transaction: 3, commission: 5 })],
          );

          expect(result.transactions[1]).toMatchObject({
            quantity: 1000,
            price: 1,
            commission: 5,
            totalAmount: 995,
          });
        });

        it("leaves a sale before any purchase without units, and says so", () => {
          const result = cd([bought, sold(-500, "2025-12-01")]);

          expect(result.transactions[0]).toMatchObject({
            action: InvestmentAction.SELL,
            quantity: null,
            price: null,
            totalAmount: 500,
          });
          expect(codes(result)).toEqual(["missingInvestmentDetail"]);
        });

        it("ignores a voided sale when it counts what is held", () => {
          const result = cd([
            bought,
            {
              ...sold(-1000, "2026-02-01"),
              handle: 2,
              flags: MNY_TRANSACTION_FLAG.VOID,
            },
            sold(-1000),
          ]);

          expect(result.transactions[2].quantity).toBe(1000);
        });

        it("never reads a share position's sale as units of 1", () => {
          const result = cd(
            [{ ...bought, amount: 250 }, sold(-500)],
            [mnyInvestmentDetail({ transaction: 1, quantity: 10, price: 25 })],
          );

          expect(result.transactions[1].quantity).toBeNull();
          expect(codes(result)).toEqual(["missingInvestmentDetail"]);
        });

        it("closes when a redemption sorts before its same-day interest", () => {
          const result = cd([
            bought,
            mnyTransaction({
              handle: 2,
              account: 10,
              security: 1,
              action: MONEY99_ACTION.SELL,
              date: "2026-03-02",
              amount: -1050,
            }),
            mnyTransaction({
              handle: 3,
              account: 10,
              security: 1,
              action: 3,
              date: "2026-03-02",
              amount: -50,
            }),
          ]);

          expect(result.transactions[1]).toMatchObject({
            action: InvestmentAction.SELL,
            quantity: 1050,
            price: 1,
          });
          expect(result.transactions[2]).toMatchObject({
            action: InvestmentAction.REINVEST_INTEREST,
            quantity: 50,
            price: 1,
          });
        });

        it("does not treat floating-point residue as units held", () => {
          const result = cd([
            { ...bought, handle: 1, date: "2026-03-01", amount: 1.1 },
            mnyTransaction({
              handle: 2,
              account: 10,
              security: 1,
              action: 3,
              date: "2026-03-02",
              amount: -2.2,
            }),
            { ...sold(-3.3), handle: 3, date: "2026-03-03" },
            { ...sold(-100), handle: 4, date: "2026-03-04" },
          ]);

          expect(result.transactions[3].quantity).toBeNull();
          expect(result.transactions[3].price).toBeNull();
          // The interest row's code is still inferred; only the last sale lacks units.
          expect(codes(result)).toEqual([
            "unconfirmedInvestmentAction",
            "missingInvestmentDetail",
          ]);
        });

        it("ignores unposted template rows when qualifying a position", () => {
          const result = cd(
            [
              bought,
              mnyTransaction({
                handle: 99,
                account: 10,
                security: 1,
                action: MONEY99_ACTION.BUY,
                frequency: 2,
                amount: 100,
              }),
              sold(-1000),
            ],
            [mnyInvestmentDetail({ transaction: 99, quantity: 10, price: 10 })],
          );

          expect(result.transactions[1].quantity).toBe(1000);
        });
      });

      it("maps act 14 as a measured capital gain, with no unconfirmed warning", () => {
        const result = money99({
          action: MONEY99_ACTION.CAPITAL_GAIN,
          amount: -10,
        });

        expect(result.transactions[0].action).toBe(
          InvestmentAction.CAPITAL_GAIN,
        );
        expect(result.warnings).toEqual([]);
      });

      it("imports an employee stock option event as a record of it", () => {
        const result = money99(
          { action: MONEY99_ACTION.OPTION_VEST },
          { securities: employeeOptionFixture() },
        );

        expect(result.transactions[0]).toMatchObject({
          action: InvestmentAction.OPTION_VEST,
          totalAmount: 0,
          cashAmount: 0,
        });
        expect(result.skipped).toBe(0);
        expect(result.warnings).toEqual([]);
      });

      it("reads Money 99's grant code by the Money Plus numbering in a Money Plus file", () => {
        // 19 is Money 99's grant but Money Plus's employee "Exercise &
        // Sell": the numbering is the file's, never the code's. With no
        // grant terms to rebuild it from, it stays a record-only exercise.
        const result = mapInvestments(
          input({
            transactions: transactionData({
              transactions: [
                invRow({ handle: 1, action: MONEY99_ACTION.OPTION_GRANT }),
              ],
            }),
            securities: employeeOptionFixture(),
          }),
        );

        expect(result.transactions.map((row) => row.action)).toEqual([
          InvestmentAction.OPTION_EXERCISE,
        ]);
        expect(result.warnings).toEqual([]);
      });
    });

    it("keeps a row whose TRN_INV detail is missing, cash only", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              invRow({ handle: 1, action: MNY_ACTION.BUY, amount: -500 }),
            ],
          }),
        }),
      );

      expect(result.transactions[0]).toMatchObject({
        action: InvestmentAction.BUY,
        quantity: null,
        totalAmount: 500,
        cashAmount: -500,
      });
      expect(result.warnings).toContainEqual({
        code: "missingInvestmentDetail",
        subject: "htrn=1",
        detail: `act=${MNY_ACTION.BUY}`,
        row: expect.objectContaining({ handle: 1 }),
      });
    });

    it("carries the reconciliation status and void flag through", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              invRow({ handle: 1, action: MNY_ACTION.BUY, clearedStatus: 2 }),
              invRow({
                handle: 2,
                action: MNY_ACTION.BUY,
                flags: MNY_TRANSACTION_FLAG.VOID,
              }),
            ],
          }),
        }),
      );

      expect(result.transactions.map((t) => t.status)).toEqual([
        TransactionStatus.RECONCILED,
        TransactionStatus.VOID,
      ]);
    });
  });

  describe("inclusion rules", () => {
    it("ignores rows with no security: those are the banking mapper's", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              mnyTransaction({ handle: 1, account: 10, security: null }),
            ],
          }),
        }),
      );

      expect(result.transactions).toHaveLength(0);
      expect(result.skipped).toBe(0);
    });

    // The two share-adjustment rows this catches in the maintainer's file are
    // the whole of two holdings mismatches: 2 shares of one fund and 3 of
    // another, in an account Money shows as empty.
    it("ignores a scheduled instance Money never posted", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              invRow({ handle: 1, action: MNY_ACTION.BUY, flags: 0x20000 }),
              invRow({ handle: 2, action: MNY_ACTION.BUY, flags: 0x40000 }),
            ],
          }),
          investments: investmentData({
            investmentDetails: [
              mnyInvestmentDetail({ transaction: 1, quantity: 2, price: 10 }),
              mnyInvestmentDetail({ transaction: 2, quantity: 3, price: 10 }),
            ],
          }),
        }),
      );

      expect(result.transactions).toEqual([]);
      expect(result.skipped).toBe(0);
    });

    it("ignores recurrence templates, bill templates and split children", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              invRow({ handle: 1, action: MNY_ACTION.BUY, frequency: 3 }),
              invRow({ handle: 2, action: MNY_ACTION.BUY, frequency: 3 }),
              invRow({ handle: 3, action: MNY_ACTION.BUY }),
            ],
            splits: [mnySplit({ parent: 9, child: 3 })],
          }),
          bills: [mnyBill({ templateTransaction: 2 })],
        }),
      );

      expect(result.transactions).toHaveLength(0);
      expect(result.skipped).toBe(0);
    });

    it("ignores rows in an account the user left out", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              invRow({ handle: 1, account: 77, action: MNY_ACTION.BUY }),
            ],
          }),
        }),
      );

      expect(result.transactions).toHaveLength(0);
      expect(result.skipped).toBe(0);
    });

    it("skips a row whose account is not a brokerage side", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              invRow({ handle: 1, account: 11, action: MNY_ACTION.BUY }),
            ],
          }),
        }),
      );

      expect(result.transactions).toHaveLength(0);
      expect(result.skipped).toBe(1);
      expect(result.warnings[0].code).toBe("investmentAccountMismatch");
    });

    it("skips a row whose security did not survive the securities mapper", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              invRow({ handle: 1, security: 99, action: MNY_ACTION.BUY }),
            ],
          }),
        }),
      );

      expect(result.transactions).toHaveLength(0);
      expect(result.skipped).toBe(1);
    });

    it("skips a row with no usable date", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              invRow({ handle: 1, date: null, action: MNY_ACTION.BUY }),
            ],
          }),
        }),
      );

      expect(result.skipped).toBe(1);
      expect(result.warnings[0].code).toBe("unusableTransaction");
    });
  });

  describe("act 15 + 16 share transfers", () => {
    const pairInput = () =>
      input({
        accounts: accountsFixture([10, 20]),
        transactions: transactionData({
          transactions: [
            invRow({
              handle: 1,
              account: 20,
              action: MNY_ACTION.ADD_SHARES,
              date: "2026-03-01",
            }),
            invRow({
              handle: 2,
              account: 10,
              action: MNY_ACTION.REMOVE_SHARES,
              date: "2026-03-01",
            }),
          ],
        }),
        investments: investmentData({
          investmentDetails: [
            mnyInvestmentDetail({ transaction: 1, quantity: 7, price: 12 }),
            mnyInvestmentDetail({ transaction: 2, quantity: 7, price: 12 }),
          ],
        }),
      });

    it("pairs them into linked TRANSFER_IN / TRANSFER_OUT rows", () => {
      const result = mapInvestments(pairInput());

      const incoming = result.transactions.find((t) => t.handle === 1);
      const outgoing = result.transactions.find((t) => t.handle === 2);

      expect(incoming?.action).toBe(InvestmentAction.TRANSFER_IN);
      expect(outgoing?.action).toBe(InvestmentAction.TRANSFER_OUT);
      expect(incoming?.linkedInvestmentId).toBe(outgoing?.id);
      expect(outgoing?.linkedInvestmentId).toBe(incoming?.id);
      expect(result.transfersPaired).toBe(1);
    });

    it("does not pair two rows in the same account", () => {
      const base = pairInput();
      const result = mapInvestments({
        ...base,
        transactions: transactionData({
          transactions: base.transactions.transactions.map((row) => ({
            ...row,
            account: 10,
          })),
        }),
      });

      expect(result.transfersPaired).toBe(0);
      expect(result.transactions.map((t) => t.action)).toEqual([
        InvestmentAction.ADD_SHARES,
        InvestmentAction.REMOVE_SHARES,
      ]);
    });

    it("does not pair across different quantities", () => {
      const base = pairInput();
      const result = mapInvestments({
        ...base,
        investments: investmentData({
          investmentDetails: [
            mnyInvestmentDetail({ transaction: 1, quantity: 7 }),
            mnyInvestmentDetail({ transaction: 2, quantity: 3 }),
          ],
        }),
      });

      expect(result.transfersPaired).toBe(0);
    });

    // Shares transferred in from a broker are the ordinary way a portfolio
    // starts, so an unpaired row is not an anomaly and must not warn --
    // money2002.mny alone has 60 of them.
    it("leaves an unpaired row as ADD_SHARES, without a warning", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            transactions: [
              invRow({ handle: 1, action: MNY_ACTION.ADD_SHARES }),
            ],
          }),
          investments: investmentData({
            investmentDetails: [
              mnyInvestmentDetail({ transaction: 1, quantity: 4 }),
            ],
          }),
        }),
      );

      expect(result.transactions[0].action).toBe(InvestmentAction.ADD_SHARES);
      expect(result.warnings).toEqual([]);
    });

    it("pairs each removal only once", () => {
      const result = mapInvestments(
        input({
          accounts: accountsFixture([10, 20, 30]),
          transactions: transactionData({
            transactions: [
              invRow({ handle: 1, account: 20, action: MNY_ACTION.ADD_SHARES }),
              invRow({ handle: 2, account: 30, action: MNY_ACTION.ADD_SHARES }),
              invRow({
                handle: 3,
                account: 10,
                action: MNY_ACTION.REMOVE_SHARES,
              }),
            ],
          }),
          investments: investmentData({
            investmentDetails: [1, 2, 3].map((transaction) =>
              mnyInvestmentDetail({ transaction, quantity: 7 }),
            ),
          }),
        }),
      );

      expect(result.transfersPaired).toBe(1);
      expect(
        result.transactions.filter(
          (t) => t.action === InvestmentAction.ADD_SHARES,
        ),
      ).toHaveLength(1);
    });
  });

  describe("SEC_SPLIT", () => {
    /**
     * The importer used to synthesize a SPLIT row per holder. Money's own `LOT`
     * rows are not split-adjusted, so that left shares in accounts Money shows
     * as empty -- 200 VTI, 140 VWO, 960 XIC and 1,200 XIU in the maintainer's
     * file, 3 MSFT and 1,175 LEH in Money Plus's `sample.mny`.
     */
    it("changes no position, records the split, and says it was not applied", () => {
      const result = mapInvestments(
        input({
          accounts: accountsFixture([10, 20]),
          transactions: transactionData({
            transactions: [
              invRow({
                handle: 1,
                account: 10,
                action: MNY_ACTION.BUY,
                date: "2026-01-01",
              }),
              invRow({
                handle: 2,
                account: 20,
                action: MNY_ACTION.BUY,
                date: "2026-01-02",
              }),
            ],
          }),
          investments: investmentData({
            securitySplits: [
              mnySecuritySplit({
                handle: 5,
                sharesBefore: 1,
                sharesAfter: 3,
                recordDate: "2026-02-01",
              }),
            ],
            prices: [mnySecurityPrice({ security: 1, split: 5 })],
            investmentDetails: [
              mnyInvestmentDetail({ transaction: 1, quantity: 10, price: 30 }),
              mnyInvestmentDetail({ transaction: 2, quantity: 5, price: 30 }),
            ],
          }),
        }),
      );

      expect(
        result.transactions.filter((t) => t.action === InvestmentAction.SPLIT),
      ).toEqual([]);
      expect(result.warnings).toEqual([
        {
          code: "securitySplitNotApplied",
          subject: "SEC1",
          detail: "2026-02-01: 1 -> 3",
        },
      ]);
      expect(result.securitySplits).toEqual([
        {
          securityHandle: 1,
          splitDate: "2026-02-01",
          newShares: 3,
          oldShares: 1,
        },
      ]);
    });

    // Canadian ETFs record their annual reinvested distribution this way: units
    // before equal units after, so there is nothing to tell the user about.
    it("says nothing about a split that changes no share count", () => {
      const result = mapInvestments(
        input({
          investments: investmentData({
            securitySplits: [
              mnySecuritySplit({
                handle: 5,
                sharesBefore: 100,
                sharesAfter: 100,
              }),
            ],
            prices: [mnySecurityPrice({ security: 1, split: 5 })],
          }),
        }),
      );

      expect(result.warnings).toEqual([]);
      expect(result.securitySplits).toEqual([]);
    });

    // Money 99 rewrites every trade before a split when the split is recorded,
    // so the quantities read are already split-adjusted.
    it("records a Money 97-99 split without a warning, as the trades already include it", () => {
      const result = mapInvestments(
        input({
          transactions: transactionData({
            format: "jet3",
            actionCodes: "money99",
          }),
          investments: investmentData({
            securitySplits: [mnySecuritySplit({ handle: 5, sharesAfter: 2 })],
            prices: [mnySecurityPrice({ security: 1, split: 5 })],
          }),
        }),
      );

      expect(result.warnings).toEqual([]);
      expect(result.securitySplits).toEqual([
        expect.objectContaining({ securityHandle: 1, newShares: 2 }),
      ]);
    });

    it("says nothing when no price row resolves the split to a security", () => {
      const result = mapInvestments(
        input({
          investments: investmentData({
            securitySplits: [mnySecuritySplit({ handle: 5 })],
          }),
        }),
      );

      expect(result.warnings).toEqual([]);
      expect(result.securitySplits).toEqual([]);
    });

    it("says nothing about an unusable ratio instead of dividing by zero", () => {
      const result = mapInvestments(
        input({
          investments: investmentData({
            securitySplits: [
              mnySecuritySplit({ handle: 5, sharesBefore: 0, sharesAfter: 2 }),
            ],
            prices: [mnySecurityPrice({ security: 1, split: 5 })],
          }),
        }),
      );

      expect(result.warnings).toEqual([]);
      expect(result.securitySplits).toEqual([]);
    });
  });

  describe("referenced entities", () => {
    it("reports the securities, payees and categories the rows use", () => {
      const result = mapInvestments(
        input({
          securities: securitiesFixture([1, 2]),
          transactions: transactionData({
            transactions: [
              invRow({
                handle: 1,
                action: MNY_ACTION.DIVIDEND,
                payee: 4,
                category: 9,
              }),
              invRow({ handle: 2, security: 2, action: MNY_ACTION.BUY }),
            ],
          }),
        }),
      );

      expect([...result.referencedSecurities].sort()).toEqual([1, 2]);
      expect([...result.referencedPayees]).toEqual([4]);
      expect([...result.referencedCategories]).toEqual([9]);
    });
  });

  describe("a security quoted in another currency than its account", () => {
    // A CAD account holding a USD security: TRN.amt is CAD, while the app reads
    // an investment row's price and total as the security's currency and its
    // exchange rate as security -> cash account.
    const cadAccounts = (): MappedAccounts => ({
      ...accountsFixture(),
      currencyByHandle: new Map([
        [10, "CAD"],
        [11, "CAD"],
      ]),
    });
    const usdSecurity = (): MappedSecurities =>
      mapSecurities({
        securities: [mnySecurity({ handle: 1, symbol: "SEC1", currency: 7 })],
        currencyByHandle: new Map([[7, "USD"]]),
        baseCurrency: "CAD",
        activeHandles: new Set([1]),
      });
    const buyInput = (
      overrides: Partial<MapInvestmentsInput> = {},
    ): MapInvestmentsInput =>
      input({
        accounts: cadAccounts(),
        securities: usdSecurity(),
        transactions: transactionData({
          transactions: [
            invRow({
              handle: 1,
              action: MNY_ACTION.BUY,
              amount: -1250,
              date: "2026-03-02",
            }),
          ],
        }),
        investments: investmentData({
          investmentDetails: [
            mnyInvestmentDetail({
              transaction: 1,
              quantity: 10,
              price: 125,
              commission: 0,
            }),
          ],
        }),
        ...overrides,
      });

    it("converts the trade into the security's currency at the file's rate", () => {
      const result = mapInvestments(
        buyInput({
          exchangeRates: [
            {
              fromCurrency: "USD",
              toCurrency: "CAD",
              rate: 1.25,
              rateDate: "2026-03-02",
            },
          ],
        }),
      );

      expect(result.warnings).toEqual([]);
      expect(result.transactions[0]).toMatchObject({
        totalAmount: 1000,
        price: 100,
        exchangeRate: 1.25,
        cashAmount: -1250,
        currencyCode: "CAD",
        securityCurrencyCode: "USD",
      });
    });

    describe("with a rate recorded on the trade itself", () => {
      const recordedInput = (
        rateToBase: number,
        overrides: Partial<MapInvestmentsInput> = {},
      ): MapInvestmentsInput =>
        buyInput({
          transactions: transactionData({
            transactions: [
              invRow({
                handle: 1,
                action: MNY_ACTION.BUY,
                amount: -1250,
                date: "2026-03-02",
                rateToBase,
              }),
            ],
          }),
          fileCurrencies: {
            base: "USD",
            byAccountHandle: new Map([[10, "CAD"]]),
          },
          exchangeRates: [
            {
              fromCurrency: "USD",
              toCurrency: "CAD",
              rate: 1.25,
              rateDate: "2026-03-02",
            },
          ],
          ...overrides,
        });

      it("uses it before the file's rate for the date, and warns of nothing", () => {
        const result = mapInvestments(recordedInput(0.6));

        expect(result.warnings).toEqual([]);
        expect(result.rateGaps).toEqual([]);
        expect(result.transactions[0]).toMatchObject({
          totalAmount: 750,
          price: 75,
          exchangeRate: 1.6666666667,
          cashAmount: -1250,
          securityCurrencyCode: "USD",
        });
      });

      describe("near a trade that records none", () => {
        /** Handle 2, on 4 March, records no rate; handle 1 does. */
        const neighbours = (
          recordedOn: string,
          overrides: Partial<MapInvestmentsInput> = {},
        ) =>
          mapInvestments(
            recordedInput(0.5, {
              transactions: transactionData({
                transactions: [
                  invRow({
                    handle: 1,
                    action: MNY_ACTION.BUY,
                    amount: -1250,
                    date: recordedOn,
                    rateToBase: 0.5,
                  }),
                  invRow({
                    handle: 2,
                    action: MNY_ACTION.INTEREST,
                    amount: 100,
                    date: "2026-03-04",
                  }),
                ],
              }),
              exchangeRates: [],
              ...overrides,
            }),
          );
        const interest = (result: ReturnType<typeof mapInvestments>) =>
          result.transactions.find((trade) => trade.handle === 2);

        it("converts that trade at the same rate, with no warning", () => {
          const result = neighbours("2026-03-02");

          expect(interest(result)).toMatchObject({
            totalAmount: 50,
            exchangeRate: 2,
            securityCurrencyCode: "USD",
          });
          expect(result.warnings).toEqual([]);
          expect(result.rateGaps).toEqual([]);
        });

        /** The interest's neighbours, each recording its own rate. */
        const besides = (
          rows: Array<Partial<Parameters<typeof invRow>[0]>>,
        ): number | undefined => {
          const result = neighbours("2026-03-02", {
            fileCurrencies: {
              base: "USD",
              byAccountHandle: new Map([
                [10, "CAD"],
                [99, "CAD"],
              ]),
            },
            transactions: transactionData({
              transactions: [
                ...rows.map((row, index) =>
                  invRow({
                    handle: 11 + index,
                    action: MNY_ACTION.BUY,
                    amount: -1250,
                    date: "2026-03-02",
                    ...row,
                  }),
                ),
                invRow({
                  handle: 2,
                  action: MNY_ACTION.INTEREST,
                  amount: 100,
                  date: "2026-03-04",
                }),
              ],
            }),
          });
          return interest(result)?.exchangeRate;
        };

        it("takes the last one entered of several on one day", () => {
          expect(besides([{ rateToBase: 0.5 }, { rateToBase: 0.8 }])).toBe(
            1.25,
          );
        });

        it("ignores a voided trade's rate", () => {
          expect(
            besides([
              { rateToBase: 0.5 },
              { rateToBase: 0.02, flags: MNY_TRANSACTION_FLAG.VOID },
            ]),
          ).toBe(2);
        });

        it("takes none from another account", () => {
          expect(besides([{ rateToBase: 0.5, account: 99 }])).toBe(1);
        });

        it("prefers a newer rate of the file's own", () => {
          const result = neighbours("2026-03-02", {
            exchangeRates: [
              {
                fromCurrency: "USD",
                toCurrency: "CAD",
                rate: 1.25,
                rateDate: "2026-03-03",
              },
            ],
          });

          expect(interest(result)?.exchangeRate).toBe(1.25);
        });

        it.each([
          ["after it", "2026-03-05"],
          ["too long before it", "2026-01-01"],
        ])("uses none recorded %s", (_case, recordedOn) => {
          const result = neighbours(recordedOn);

          expect(interest(result)?.exchangeRate).toBe(1);
          expect(result.rateGaps).toEqual([
            { from: "USD", to: "CAD", date: "2026-03-04" },
          ]);
        });
      });

      it.each([0.9217, 5.2527, 151.37, 15873])(
        "stores a total that gives the cash back, for a stored rate of about 1 or less, at %d to the base",
        (rateToBase) => {
          const [trade] = mapInvestments(
            recordedInput(rateToBase),
          ).transactions;

          expect(trade.exchangeRate).toBeCloseTo(1 / rateToBase, 9);
          expect(roundMoney(trade.totalAmount * trade.exchangeRate)).toBe(1250);
        },
      );

      it("gives the cash back only to the total's last place times a large stored rate", () => {
        // A USD security in an account whose unit is worth 1/15,873 of a dollar.
        const [trade] = mapInvestments(recordedInput(1 / 15873)).transactions;
        const drift = Math.abs(trade.totalAmount * trade.exchangeRate - 1250);

        expect(trade).toMatchObject({
          totalAmount: 0.0788,
          exchangeRate: 15873,
          cashAmount: -1250,
        });
        expect(drift).toBeGreaterThan(0.01);
        expect(drift).toBeLessThanOrEqual(0.00005 * trade.exchangeRate);
      });

      it("converts the price as Money stored it, unrounded, beside a total it does not multiply to", () => {
        // 7.30 a unit is 0.000459900... in the account's currency; rounded to
        // six places first it would come out at 7.30158.
        const [trade] = mapInvestments(
          recordedInput(15873, {
            investments: investmentData({
              investmentDetails: [
                mnyInvestmentDetail({
                  transaction: 1,
                  quantity: 10,
                  price: 7.3 / 15873,
                  commission: 0,
                }),
              ],
            }),
          }),
        ).transactions;

        expect(trade.price).toBeCloseTo(7.3, 4);
        expect(trade.totalAmount).toBeCloseTo(1250 * 15873, -2);
      });

      it("works the price of a sale out from the converted total when Money stored none", () => {
        const [trade] = mapInvestments(
          recordedInput(0.5, {
            transactions: transactionData({
              transactions: [
                invRow({
                  handle: 1,
                  action: MNY_ACTION.SELL,
                  amount: 1250,
                  date: "2026-03-02",
                  rateToBase: 0.5,
                }),
              ],
            }),
            investments: investmentData({
              investmentDetails: [
                mnyInvestmentDetail({
                  transaction: 1,
                  quantity: 10,
                  price: 0,
                  commission: 0,
                }),
              ],
            }),
          }),
        ).transactions;

        expect(trade).toMatchObject({ totalAmount: 625, price: 62.5 });
      });

      it.each([
        ["records no rate", 0, {}],
        ["records a rate of 1", 1, {}],
        ["records an unusable rate", -0.6, {}],
        [
          "holds a security that is not in the file's base currency",
          0.6,
          {
            fileCurrencies: {
              base: "EUR",
              byAccountHandle: new Map([[10, "CAD"]]),
            },
          },
        ],
        [
          "is in a file that names no base currency",
          0.6,
          {
            fileCurrencies: {
              base: null,
              byAccountHandle: new Map([[10, "CAD"]]),
            },
          },
        ],
        [
          "sits in an account the wizard gave another currency",
          0.6,
          {
            fileCurrencies: {
              base: "USD",
              byAccountHandle: new Map([[10, "EUR"]]),
            },
          },
        ],
      ])(
        "takes the file's rate when the trade %s",
        (_case, rate, overrides) => {
          expect(
            mapInvestments(recordedInput(rate, overrides)).transactions[0],
          ).toMatchObject({ totalAmount: 1000, exchangeRate: 1.25 });
        },
      );
    });

    it("deposits a distribution's net at the file's own rate, with its charges in the security's currency (INV-CHARGE-002)", () => {
      // The dividend of spec 6.3 in USD, paid into a CAD account at 1.36:
      // 10.00 gross less 2.50 withheld is 7.50, deposited as 10.20 CAD.
      const result = mapInvestments(
        buyInput({
          transactions: transactionData({
            transactions: [
              invRow({
                handle: 1,
                action: MNY_ACTION.DIVIDEND,
                amount: 10.2,
                date: "2026-03-02",
              }),
            ],
          }),
          investments: investmentData({
            investmentDetails: [
              mnyInvestmentDetail({
                transaction: 1,
                quantity: 0,
                price: 0,
                commission: 3.4,
              }),
            ],
          }),
          exchangeRates: [
            {
              fromCurrency: "USD",
              toCurrency: "CAD",
              rate: 1.36,
              rateDate: "2026-03-02",
            },
          ],
        }),
      );

      expect(result.warnings).toEqual([]);
      expect(result.transactions[0]).toMatchObject({
        action: InvestmentAction.DIVIDEND,
        totalAmount: 7.5,
        commission: 2.5,
        exchangeRate: 1.36,
        cashAmount: 10.2,
        currencyCode: "CAD",
        securityCurrencyCode: "USD",
      });
    });

    it("uses the inverse when the file stores the pair the other way", () => {
      const result = mapInvestments(
        buyInput({
          exchangeRates: [
            {
              fromCurrency: "CAD",
              toCurrency: "USD",
              rate: 0.8,
              rateDate: "2026-03-02",
            },
          ],
        }),
      );

      expect(result.transactions[0]).toMatchObject({
        totalAmount: 1000,
        price: 100,
        exchangeRate: 1.25,
        cashAmount: -1250,
        securityCurrencyCode: "USD",
      });
    });

    it("leaves the figures and warns when the file has no rate", () => {
      const result = mapInvestments(buyInput());

      expect(result.transactions[0]).toMatchObject({
        totalAmount: 1250,
        exchangeRate: 1,
        cashAmount: -1250,
        currencyCode: "CAD",
        securityCurrencyCode: "CAD",
      });
      expect(result.warnings).toEqual([
        {
          code: "crossCurrencyTradeUnconverted",
          subject: "SEC1",
          detail: "USD->CAD on 2026-03-02: no_observation",
          row: expect.objectContaining({ handle: 1 }),
        },
      ]);
    });

    it("reports the pair and date it could not convert", () => {
      expect(mapInvestments(buyInput()).rateGaps).toEqual([
        { from: "USD", to: "CAD", date: "2026-03-02" },
      ]);
    });

    describe("with a market rate looked up for the gap", () => {
      const marketRates = {
        rates: [{ from: "USD", to: "CAD", date: "2026-03-02", rate: 1.25 }],
        unanswered: new Set<string>(),
      };

      it("converts at the market rate and says so", () => {
        const result = mapInvestments(buyInput({ marketRates }));

        expect(result.transactions[0]).toMatchObject({
          totalAmount: 1000,
          price: 100,
          exchangeRate: 1.25,
          cashAmount: -1250,
          securityCurrencyCode: "USD",
        });
        expect(result.rateGaps).toEqual([]);
        expect(result.warnings).toEqual([
          {
            code: "crossCurrencyTradeMarketRate",
            subject: "SEC1",
            detail: "USD->CAD on 2026-03-02: 1.25",
            row: expect.objectContaining({ handle: 1 }),
          },
        ]);
      });

      it("keeps the file's own rate where it has one", () => {
        const result = mapInvestments(
          buyInput({
            marketRates,
            exchangeRates: [
              {
                fromCurrency: "USD",
                toCurrency: "CAD",
                rate: 1.3,
                rateDate: "2026-03-01",
              },
            ],
          }),
        );

        expect(result.transactions[0].exchangeRate).toBe(1.3);
        expect(result.warnings).toEqual([]);
      });

      it("uses no market rate struck for another date", () => {
        const result = mapInvestments(
          buyInput({
            marketRates: {
              rates: [
                { from: "USD", to: "CAD", date: "2026-03-01", rate: 1.25 },
              ],
              unanswered: new Set<string>(),
            },
          }),
        );

        expect(result.transactions[0].exchangeRate).toBe(1);
        expect(result.rateGaps).toHaveLength(1);
      });

      it("says when the rate provider did not answer", () => {
        const result = mapInvestments(
          buyInput({
            marketRates: { rates: [], unanswered: new Set(["USD->CAD"]) },
          }),
        );

        expect(result.warnings[0]).toMatchObject({
          code: "crossCurrencyTradeUnconverted",
          detail: "USD->CAD on 2026-03-02: no_observation; provider_unanswered",
        });
      });
    });

    it("converts the accrued-interest companion at the same rate", () => {
      const result = mapInvestments(
        buyInput({
          transactions: transactionData({
            transactions: [
              invRow({
                handle: 1,
                action: MNY_ACTION.SELL,
                amount: 1250,
                date: "2026-03-02",
              }),
            ],
          }),
          investments: investmentData({
            investmentDetails: [
              mnyInvestmentDetail({
                transaction: 1,
                quantity: 10,
                price: 120,
                commission: 0,
                interest: 50,
              }),
            ],
          }),
          exchangeRates: [
            {
              fromCurrency: "USD",
              toCurrency: "CAD",
              rate: 1.25,
              rateDate: "2026-03-02",
            },
          ],
        }),
      );

      const companion = result.transactions.find(
        (t) => t.action === InvestmentAction.INTEREST,
      );
      expect(companion).toMatchObject({
        totalAmount: 40,
        price: 40,
        exchangeRate: 1.25,
      });
    });

    it("keeps a same-currency trade at rate 1 with no warning", () => {
      const result = mapInvestments(
        buyInput({
          accounts: accountsFixture(),
          securities: securitiesFixture(),
          exchangeRates: [
            {
              fromCurrency: "USD",
              toCurrency: "CAD",
              rate: 1.25,
              rateDate: "2026-03-02",
            },
          ],
        }),
      );

      expect(result.warnings).toEqual([]);
      expect(result.transactions[0]).toMatchObject({
        totalAmount: 1250,
        exchangeRate: 1,
        currencyCode: "USD",
        securityCurrencyCode: "USD",
      });
    });
  });
});
