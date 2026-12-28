import {
  MNY_FIXTURES,
  MnyFixtureName,
  readMnyFixture,
} from "./__fixtures__/mny-fixtures";
import { MnyParserService } from "./mny-parser.service";
import * as actions from "./model/mny-actions";

/**
 * Issue #3350: the verification compared the importer with itself, so a row it
 * did not know was missing from both sides and every account "matched".
 */
const mockUnknownCodes = new Set<number>();

jest.mock("./model/mny-actions", () => {
  const actual = jest.requireActual<typeof actions>("./model/mny-actions");
  return {
    ...actual,
    mapInvestmentAction: (
      act: number,
      codes: Parameters<typeof actual.mapInvestmentAction>[1],
    ) =>
      mockUnknownCodes.has(act) ? null : actual.mapInvestmentAction(act, codes),
  };
});

const parse = (name: MnyFixtureName, excluded?: number) =>
  new MnyParserService().parse({
    buffer: readMnyFixture(name),
    password: MNY_FIXTURES[name].password,
    userDefaultCurrency: "USD",
    asOf: "2099-12-31",
    options: {
      accounts:
        excluded === undefined
          ? []
          : [{ handle: excluded, include: false, currencyOverride: null }],
    },
  });

afterEach(() => mockUnknownCodes.clear());

describe("an importer that does not know Money's codes 8 and 28 (v1.24.3)", () => {
  const parseBlind = () => {
    mockUnknownCodes.add(actions.MNY_ACTION.RETURN_OF_CAPITAL);
    mockUnknownCodes.add(actions.MNY_ACTION.REINVEST_MT_CAPITAL_GAINS);
    return parse("sampleMoneyPlusRegression");
  };

  it("differs from Money on the cash account the skipped row reached, and only there", () => {
    const parsed = parseBlind();
    const differing = parsed.accounts.accounts
      .map(({ key, name }) => ({
        name,
        file: parsed.fileBalances?.get(key),
        imported: parsed.expectedBalances.get(key),
      }))
      .filter(({ file, imported }) => file !== imported);

    // Return of capital V185, paid to a bank account: 201.85.
    expect(differing).toEqual([
      { name: "TESTE Invest USD 1 - Cash", file: 42262.78, imported: 42060.93 },
    ]);
    expect(parsed.warnings).toContainEqual({
      code: "mappedBalanceDiffers",
      subject: "TESTE Invest USD 1 - Cash",
      detail: "file 42262.78, import 42060.93",
    });
  });

  it("does not match the Other security whose reinvestment was skipped", () => {
    const parsed = parseBlind();
    const name = new Map(
      parsed.securities.securities.map((security) => [
        security.handle,
        security.symbol,
      ]),
    );
    const differing = parsed.holdingChecks
      .filter((check) => !check.matches)
      .map((check) => ({
        symbol: name.get(check.securityHandle),
        file: check.lotQuantity,
        imported: check.replayQuantity,
        unread: check.unreadRows,
      }));

    expect(differing).toHaveLength(2);
    // OTH-18, 2.77 units, no lots: the count is unknown, not 1,062.28.
    expect(differing).toContainEqual(
      expect.objectContaining({ file: null, imported: 1062.28, unread: 1 }),
    );
    // MF-18, 2.54 units: its lot still counts them.
    const fund = differing.find(({ file }) => file !== null);
    expect((fund?.file ?? 0) - (fund?.imported ?? 0)).toBeCloseTo(2.54, 8);
    expect(parsed.investments.skipped).toBe(8);
  });
});

describe("an account left out of the import", () => {
  // Every account of the regression file left out in turn: a trade it paid for
  // writes its cash in the investment account instead, which is a real
  // difference from Money, and never one without a stated reason.
  it("explains each cash account that then differs from Money", () => {
    const all = parse("sampleMoneyPlusRegression").accounts.accounts;
    const handles = all.flatMap(({ handle }) =>
      handle === null ? [] : [handle],
    );
    let differing = 0;
    for (const excluded of handles) {
      const parsed = parse("sampleMoneyPlusRegression", excluded);
      const explained = new Set(
        parsed.warnings
          .filter(({ code }) => code === "tradeCashAcrossExcludedAccount")
          .map(({ row }) => row?.accountKey),
      );
      for (const { key, linkedKey } of parsed.accounts.accounts) {
        if (
          parsed.fileBalances?.get(key) === parsed.expectedBalances.get(key)
        ) {
          continue;
        }
        differing += 1;
        expect([excluded, key, explained.has(linkedKey)]).toEqual([
          excluded,
          key,
          true,
        ]);
      }
    }
    expect(differing).toBeGreaterThan(0);
  });
});

describe("every committed Money file", () => {
  it.each(Object.keys(MNY_FIXTURES) as MnyFixtureName[])(
    "%s imports to Money's own balances and shares",
    (name) => {
      const parsed = parse(name);

      expect(parsed.fileBalances?.size).toBe(parsed.accounts.accounts.length);
      expect([...parsed.expectedBalances]).toEqual([
        ...(parsed.fileBalances ?? []),
      ]);
      expect(parsed.holdingChecks.filter((check) => !check.matches)).toEqual(
        [],
      );
      // No row left out, so the report of a clean import is an all-clear.
      expect(parsed.transactions.skipped + parsed.investments.skipped).toBe(0);
    },
  );
});
