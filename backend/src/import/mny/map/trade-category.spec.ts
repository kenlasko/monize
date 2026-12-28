import { InvestmentAction } from "../../../securities/entities/investment-transaction.entity";
import {
  MNY_FIXTURES,
  MnyFixtureName,
  readMnyFixture,
} from "../__fixtures__/mny-fixtures";
import { mnyTransaction } from "../__fixtures__/mny-row-builders";
import { openMnyFile } from "../msisam/open-mny";
import { readMnyTables } from "../tables/read-mny-tables";
import {
  interestLegs,
  MNY_CAPITAL_GAINS_CATEGORY,
  MNY_INTEREST_CATEGORIES,
  placeTradeCategory,
  TradeCategoryInput,
} from "./trade-category";

describe("Money's seeded investment categories", () => {
  // In each language a committed file is in: English, Spanish and German.
  const GAINS = ["Capital Gains", "Ganancias de capital", "Kapitalgewinne"];
  const INTEREST = ["Interest", "Interés", "Zinsen"];
  const TAX_EXEMPT = [
    "Tax-Exempt Interest",
    "Interés exento de impuestos",
    "Zinsen (steuerfrei)",
  ];

  it.each(Object.keys(MNY_FIXTURES) as MnyFixtureName[])(
    "are the handles this module names in %s",
    (name) => {
      const { reference } = readMnyTables(
        openMnyFile(readMnyFixture(name), MNY_FIXTURES[name].password),
      );
      const nameOf = (handle: number) =>
        reference.categories.find((category) => category.handle === handle)
          ?.name;

      expect(GAINS).toContain(nameOf(MNY_CAPITAL_GAINS_CATEGORY));
      const [interest, taxExempt] = [...MNY_INTEREST_CATEGORIES];
      expect(INTEREST).toContain(nameOf(interest));
      expect(TAX_EXEMPT).toContain(nameOf(taxExempt));
    },
  );
});

describe("interestLegs", () => {
  // Money's shape of a CD redemption: the trade (1) paired with the principal
  // leg (2) of a split (3) whose other leg (4) is the interest.
  const data = (
    legs: { handle: number; amount: number; category: number | null }[],
    transfers = [{ from: 1, to: 2 }],
  ) => ({
    transactions: [
      mnyTransaction({ handle: 1, amount: -118.14 }),
      mnyTransaction({ handle: 2, amount: 118.14 }),
      mnyTransaction({ handle: 3, amount: 122.7 }),
      ...legs.map((leg) => mnyTransaction(leg)),
    ],
    splits: [2, ...legs.map((leg) => leg.handle)].map((child, position) => ({
      child,
      parent: 3,
      position,
    })),
    transfers,
  });
  const interest = new Map([[1, 4.56]]);

  it("finds the leg of the interest's amount, whichever way Money wrote the pair", () => {
    const legs = [{ handle: 4, amount: 4.56, category: 256 }];

    expect([...interestLegs(data(legs), interest)]).toEqual([
      [1, { category: 256, onlyOtherLeg: true }],
    ]);
    expect([
      ...interestLegs(data(legs, [{ from: 2, to: 1 }]), interest),
    ]).toEqual([[1, { category: 256, onlyOtherLeg: true }]]);
  });

  it("finds it beside other legs, and says when it holds no category", () => {
    expect([
      ...interestLegs(
        data([
          { handle: 4, amount: 4.56, category: null },
          { handle: 5, amount: -1, category: 70 },
        ]),
        interest,
      ),
    ]).toEqual([[1, { category: null, onlyOtherLeg: false }]]);
  });

  it.each([
    ["no leg is of that amount", [{ handle: 4, amount: 4.55, category: 134 }]],
    [
      "two legs are",
      [
        { handle: 4, amount: 4.56, category: 134 },
        { handle: 5, amount: 4.56, category: 70 },
      ],
    ],
  ])("guesses nothing when %s", (_label, legs) => {
    expect(interestLegs(data(legs), interest).size).toBe(0);
  });

  it("reads no leg Money paired with another row, and none without interest", () => {
    const legs = [{ handle: 4, amount: 4.56, category: 134 }];

    expect(
      interestLegs(
        data(legs, [
          { from: 1, to: 2 },
          { from: 4, to: 9 },
        ]),
        interest,
      ).size,
    ).toBe(0);
    expect(interestLegs(data(legs), new Map()).size).toBe(0);
  });
});

describe("placeTradeCategory", () => {
  const place = (overrides: Partial<TradeCategoryInput>) =>
    placeTradeCategory({
      category: null,
      action: InvestmentAction.REDEEM,
      paysInterest: true,
      paidBySplit: false,
      interestLeg: null,
      ...overrides,
    });

  it("takes the interest leg's category, and reports a different one on the row", () => {
    const split = {
      paidBySplit: true,
      interestLeg: { category: 256, onlyOtherLeg: true },
    };

    expect(place({ ...split, category: 256 })).toEqual({
      interestCategory: 256,
      leftOff: "nothing",
    });
    expect(place({ ...split, category: 135 })).toEqual({
      interestCategory: 256,
      leftOff: "default",
    });
    expect(place({ ...split, category: 70 })).toEqual({
      interestCategory: 256,
      leftOff: "category",
    });
  });

  it("falls back to the row's Interest when the leg of a principal-and-interest split has none", () => {
    expect(
      place({
        paidBySplit: true,
        interestLeg: { category: null, onlyOtherLeg: true },
        category: 134,
      }),
    ).toEqual({ interestCategory: 134, leftOff: "nothing" });
  });

  // The companion of a split Money's other legs keep apart is dropped later,
  // so an interest category with no leg to hold it must be reported.
  it.each([null, { category: null, onlyOtherLeg: false }])(
    "reports the row's Interest when the split keeps its legs (leg %j)",
    (interestLeg) => {
      expect(place({ paidBySplit: true, interestLeg, category: 134 })).toEqual({
        interestCategory: null,
        leftOff: "category",
      });
    },
  );

  it("reports Interest on a sale that paid none", () => {
    expect(
      place({
        action: InvestmentAction.SELL,
        paysInterest: false,
        category: 134,
      }),
    ).toEqual({ interestCategory: null, leftOff: "category" });
  });

  it.each([
    [InvestmentAction.SELL, "default"],
    [InvestmentAction.REDEEM, "default"],
    [InvestmentAction.BUY_TO_COVER, "default"],
    [InvestmentAction.SELL_TO_CLOSE, "default"],
    [InvestmentAction.BUY_TO_CLOSE, "default"],
    // Money gives an opening trade none, so there it is the user's choice.
    [InvestmentAction.BUY, "category"],
    [InvestmentAction.SHORT_SELL, "category"],
    [InvestmentAction.SELL_TO_OPEN, "category"],
  ])("Capital Gains on %s is left off as a %s", (action, leftOff) => {
    expect(place({ action, paysInterest: false, category: 135 })).toEqual({
      interestCategory: null,
      leftOff,
    });
  });
});
