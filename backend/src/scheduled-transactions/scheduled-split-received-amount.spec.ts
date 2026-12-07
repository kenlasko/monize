import { BadRequestException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { currencyPlacesRepoMock } from "../test-helpers/currency-places-testing";
import {
  applicableReceivedAmount,
  ReceivedAmountLine,
  stampOverrideReceivedAmounts,
} from "./scheduled-split-received-amount";

/** A manager whose schedule sits in `source` and whose accounts have `targets`. */
function managerFor(
  source: string,
  targets: Record<string, string>,
): { m: EntityManager; query: jest.Mock } {
  const query = jest.fn(async (sql: string, params: unknown[]) =>
    sql.includes("st.account_id")
      ? [{ currency_code: source }]
      : (params[0] as string[])
          .filter((id) => id in targets)
          .map((id) => ({ id, currency_code: targets[id] })),
  );
  const m = {
    query,
    getRepository: () => currencyPlacesRepoMock({ JPY: 0 }),
  } as unknown as EntityManager;
  return { m, query };
}

const line = (overrides: Partial<ReceivedAmountLine> = {}) => ({
  transferAccountId: "usd-1",
  amount: -40,
  ...overrides,
});

describe("applicableReceivedAmount (INV-SCHEDSPLITFX-002)", () => {
  const stored = line({
    transferTargetAmount: 28.75,
    transferTargetFromCurrency: "CAD",
    transferTargetToCurrency: "USD",
  });

  it("applies while both accounts still have the pair it was stated for", () => {
    expect(applicableReceivedAmount(stored, "CAD", "USD")).toBe(28.75);
  });

  it.each([
    ["the schedule's account moved to another currency", "EUR", "USD"],
    ["the target is in another currency", "CAD", "EUR"],
    ["the two accounts now share a currency", "USD", "USD"],
    ["the source currency is unknown", null, "USD"],
    ["the target currency is unknown", "CAD", undefined],
  ])("is ignored when %s", (_case, from, to) => {
    expect(applicableReceivedAmount(stored, from, to)).toBeNull();
  });

  it("never trusts a figure with no recorded pair", () => {
    expect(
      applicableReceivedAmount(
        line({ transferTargetAmount: 28.75 }),
        "CAD",
        "USD",
      ),
    ).toBeNull();
  });

  it("answers null for a line that states nothing or is not a transfer", () => {
    expect(applicableReceivedAmount(line(), "CAD", "USD")).toBeNull();
    expect(
      applicableReceivedAmount(
        { ...stored, transferAccountId: null },
        "CAD",
        "USD",
      ),
    ).toBeNull();
  });
});

describe("stampOverrideReceivedAmounts", () => {
  it("stores the figure with the pair derived from the two accounts, whatever the request named", async () => {
    const { m } = managerFor("CAD", { "usd-1": "USD" });
    const stamped = await stampOverrideReceivedAmounts(m, "st-1", [
      line({
        transferTargetAmount: 28.75,
        // A stale or forged pair on the incoming line is overwritten.
        transferTargetFromCurrency: "EUR",
        transferTargetToCurrency: "GBP",
      }),
      { transferAccountId: null, amount: -60 },
    ]);

    expect(stamped).toEqual([
      {
        transferAccountId: "usd-1",
        amount: -40,
        transferTargetAmount: 28.75,
        transferTargetFromCurrency: "CAD",
        transferTargetToCurrency: "USD",
      },
      { transferAccountId: null, amount: -60 },
    ]);
  });

  it("strips a pair from a line that states no figure, and reads nothing", async () => {
    const { m, query } = managerFor("CAD", { "usd-1": "USD" });
    const stamped = await stampOverrideReceivedAmounts(m, "st-1", [
      line({
        transferTargetFromCurrency: "CAD",
        transferTargetToCurrency: "USD",
      }),
    ]);

    expect(stamped).toEqual([{ transferAccountId: "usd-1", amount: -40 }]);
    expect(query).not.toHaveBeenCalled();
  });

  it("stores no figure for a same-currency line that restates its amount", async () => {
    const { m } = managerFor("CAD", { "cad-2": "CAD" });
    expect(
      await stampOverrideReceivedAmounts(m, "st-1", [
        line({ transferAccountId: "cad-2", transferTargetAmount: 40 }),
      ]),
    ).toEqual([{ transferAccountId: "cad-2", amount: -40 }]);
  });

  it.each([
    [
      "a figure on a line that is not a transfer",
      { transferAccountId: null, transferTargetAmount: 10 },
    ],
    [
      "a figure on an investment line",
      { investment: { action: "BUY" }, transferTargetAmount: 10 },
    ],
    ["zero on one side only", { transferTargetAmount: 0 }],
    [
      "a figure finer than the target currency",
      { transferAccountId: "jpy-1", transferTargetAmount: 4335.123456 },
    ],
    [
      "a same-currency figure that differs from the line",
      { transferAccountId: "cad-2", transferTargetAmount: 39 },
    ],
  ])("refuses %s", async (_case, overrides) => {
    const { m } = managerFor("CAD", {
      "usd-1": "USD",
      "jpy-1": "JPY",
      "cad-2": "CAD",
    });
    await expect(
      stampOverrideReceivedAmounts(m, "st-1", [line(overrides)]),
    ).rejects.toThrow(BadRequestException);
  });

  it("answers null for an override without lines", async () => {
    const { m } = managerFor("CAD", {});
    expect(await stampOverrideReceivedAmounts(m, "st-1", null)).toBeNull();
  });
});
