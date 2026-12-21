import type { EntityManager } from "typeorm";
import { demoAccounts } from "./demo-seed-data/accounts";
import {
  buildDemoOptionsPlan,
  demoEmployeeGrant,
  demoOptionSharesAcquired,
  demoTradedCall,
  occSymbol,
  thirdFriday,
  type DemoOptionsPlan,
  type DemoPrice,
} from "./demo-seed-data/options";
import {
  demoSecurities,
  generatePriceHistory,
} from "./demo-seed-data/securities";
import { DEMO_LEDGER_MONTHS } from "./demo-seed-data/transactions";
import { seedDemoOptions, type DemoCashLeg } from "./demo-seed-options";

/** An OCC symbol read back into its terms (the frontend's parser, restated). */
function parseOcc(symbol: string) {
  const m = /^([A-Z]{1,6})(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/.exec(symbol);
  if (!m) return null;
  return {
    underlying: m[1],
    expirationDate: `20${m[2]}-${m[3]}-${m[4]}`,
    right: m[5] === "C" ? "CALL" : "PUT",
    strike: Number(m[6]) / 1000,
  };
}

/** The histories the seed draws for a run on `reference`. */
function historiesOn(reference: Date): Map<string, DemoPrice[]> {
  return new Map(
    demoSecurities.map((sec) => [
      sec.symbol,
      generatePriceHistory(sec, reference, DEMO_LEDGER_MONTHS + 1),
    ]),
  );
}

const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const SEED_DAYS = [
  "2026-01-31T12:00:00",
  "2026-03-01T12:00:00",
  "2026-06-15T12:00:00",
  "2026-12-20T12:00:00",
];

describe("the demo options plan", () => {
  it.each(SEED_DAYS)(
    "holds a call bought before %s, open and not expired, priced every trading day since",
    (day) => {
      const reference = new Date(day);
      const today = ymd(reference);
      const { call } = buildDemoOptionsPlan(reference, historiesOn(reference));
      expect(call).not.toBeNull();
      expect(call!.expirationDate > today).toBe(true);
      expect(call!.buyDate <= today).toBe(true);
      expect(call!.quantity).toBe(demoTradedCall.units);
      // Whole contracts only.
      expect(call!.quantity % demoTradedCall.contractSize).toBe(0);
      // The premium paid is the option's first close, and the total is the
      // contract's cost with the fee.
      expect(call!.premium).toBe(call!.prices[0].close);
      expect(call!.totalAmount).toBeCloseTo(
        call!.premium * call!.quantity + demoTradedCall.commission,
        4,
      );
      // A quote for today, so the position is valued rather than unpriced.
      expect(
        call!.prices[call!.prices.length - 1].date >=
          ymd(new Date(reference.getTime() - 4 * 86_400_000)),
      ).toBe(true);
      // The symbol reads back into the terms it carries.
      expect(parseOcc(call!.symbol)).toEqual({
        underlying: demoTradedCall.underlyingSymbol,
        expirationDate: call!.expirationDate,
        right: "CALL",
        strike: demoTradedCall.strike,
      });
    },
  );

  it.each(SEED_DAYS)(
    "holds a grant on %s that is partly vested, exercised once within the vested options",
    (day) => {
      const reference = new Date(day);
      const today = ymd(reference);
      const histories = historiesOn(reference);
      const { grant } = buildDemoOptionsPlan(reference, histories);
      expect(grant).not.toBeNull();
      // Inside the ledger: the account exists from its first day.
      const ledgerStart = ymd(
        new Date(
          reference.getFullYear(),
          reference.getMonth() - DEMO_LEDGER_MONTHS,
          1,
        ),
      );
      expect(grant!.grantDate >= ledgerStart).toBe(true);
      expect(grant!.expirationDate > today).toBe(true);

      // The whole grant vests; some of it by today, some after.
      const total = grant!.vests.reduce((sum, v) => sum + v.quantity, 0);
      expect(total).toBe(demoEmployeeGrant.quantity);
      const vestedByToday = grant!.vests
        .filter((v) => v.date <= today)
        .reduce((sum, v) => sum + v.quantity, 0);
      expect(vestedByToday).toBeGreaterThan(0);
      expect(vestedByToday).toBeLessThan(demoEmployeeGrant.quantity);

      // The exercise is on a trading day by today, of options vested by then.
      const exercise = grant!.exercise;
      expect(exercise.date <= today).toBe(true);
      const vestedByExercise = grant!.vests
        .filter((v) => v.date <= exercise.date)
        .reduce((sum, v) => sum + v.quantity, 0);
      expect(exercise.units).toBeLessThanOrEqual(vestedByExercise);
      const close = histories
        .get(demoEmployeeGrant.underlyingSymbol)!
        .find((p) => p.date === exercise.date);
      expect(close?.close).toBe(exercise.marketPrice);
      // NSO: the spread over the strike is the basis adjustment; in the money.
      expect(exercise.basisAdjustment).toBeCloseTo(
        (exercise.marketPrice - demoEmployeeGrant.strike) * exercise.units,
        8,
      );
      expect(exercise.basisAdjustment).toBeGreaterThan(0);
      expect(exercise.totalAmount).toBeCloseTo(
        exercise.units * demoEmployeeGrant.strike +
          demoEmployeeGrant.commission,
        4,
      );
    },
  );

  it("leaves the US Stock Portfolio's cash above zero after its buys and both options", () => {
    const reference = new Date(SEED_DAYS[3]);
    const plan = buildDemoOptionsPlan(reference, historiesOn(reference));
    const account = demoAccounts.find((a) => a.key === "us_stocks")!;
    // Three BUYs of a third of each position, with a 9.99 fee each; the
    // dividends that come back in are left out, so this is the worst case.
    const buys = demoSecurities
      .filter((s) => s.accountKey === "us_stocks")
      .reduce(
        (sum, s) =>
          sum + 3 * (Math.floor(s.quantity / 3) * s.averageCost + 9.99),
        0,
      );
    const left =
      account.openingBalance -
      buys -
      plan.call!.totalAmount -
      plan.grant!.exercise.totalAmount;
    expect(left).toBeGreaterThan(0);
  });

  it("writes an OCC symbol for the third Friday", () => {
    // 2026-12-20 plus 4 months: April 2027, whose first Friday is the 2nd.
    expect(thirdFriday(new Date("2026-12-20T12:00:00"), 4)).toBe("2027-04-16");
    expect(occSymbol("AAPL", "2027-04-16", "CALL", 270)).toBe(
      "AAPL270416C00270000",
    );
    expect(occSymbol("MSFT", "2027-01-15", "PUT", 352.5)).toBe(
      "MSFT270115P00352500",
    );
  });

  it("is null for a part whose underlying has no price history", () => {
    const reference = new Date(SEED_DAYS[3]);
    expect(buildDemoOptionsPlan(reference, new Map())).toEqual({
      call: null,
      grant: null,
    });
  });

  it("adds the exercised shares, at the exercise's cash plus its spread, to that stock's holding only", () => {
    const reference = new Date(SEED_DAYS[3]);
    const plan = buildDemoOptionsPlan(reference, historiesOn(reference));
    const exercise = plan.grant!.exercise;
    expect(
      demoOptionSharesAcquired(
        plan,
        demoEmployeeGrant.underlyingSymbol,
        "us_stocks",
      ),
    ).toEqual({
      quantity: exercise.units,
      cost: expect.closeTo(exercise.totalAmount + exercise.basisAdjustment, 4),
    });
    expect(demoOptionSharesAcquired(plan, "AAPL", "us_stocks")).toBeNull();
    expect(
      demoOptionSharesAcquired(
        plan,
        demoEmployeeGrant.underlyingSymbol,
        "tfsa",
      ),
    ).toBeNull();
    expect(
      demoOptionSharesAcquired(
        { call: null, grant: null },
        "MSFT",
        "us_stocks",
      ),
    ).toBeNull();
  });
});

describe("seedDemoOptions", () => {
  const reference = new Date(SEED_DAYS[3]);
  const plan: DemoOptionsPlan = buildDemoOptionsPlan(
    reference,
    historiesOn(reference),
  );
  const query = jest.fn();
  const chargeInsert = jest.fn();
  const manager = {
    query,
    getRepository: () => ({
      delete: jest.fn().mockResolvedValue({ affected: 0 }),
      insert: chargeInsert,
    }),
  } as unknown as EntityManager;
  const writeCashLeg = jest.fn();
  const deps = () => ({
    accountMap: new Map([
      ["us_stocks", "acc-brokerage"],
      ["us_stocks_cash", "acc-cash"],
    ]),
    securityIds: new Map([
      ["AAPL", "sec-aapl"],
      ["MSFT", "sec-msft"],
    ]),
    writeCashLeg,
  });
  let ids = 0;

  const calls = (text: string): unknown[][] =>
    query.mock.calls
      .filter(([sql]) => String(sql).includes(text))
      .map(([, params]) => params as unknown[]);

  beforeEach(() => {
    ids = 0;
    query.mockReset();
    chargeInsert.mockReset().mockResolvedValue({});
    writeCashLeg
      .mockReset()
      .mockImplementation(
        (_m: EntityManager, _cash: string | null, leg: DemoCashLeg) =>
          Promise.resolve(`cash-${leg.description}`),
      );
    query.mockImplementation((sql: string, params: unknown[]) => {
      if (sql.includes("INSERT INTO securities")) {
        return Promise.resolve([{ id: `sec-${String(params[1])}` }]);
      }
      if (sql.includes("RETURNING id")) {
        ids += 1;
        return Promise.resolve([{ id: `row-${ids}-${String(params[3])}` }]);
      }
      return Promise.resolve([]);
    });
  });

  it("writes the call with its terms, quotes, holding, Buy to Open, cash row and fee line", async () => {
    const result = await seedDemoOptions(
      manager,
      "user-1",
      reference,
      plan,
      deps(),
    );
    expect(result).toEqual({ call: true, grant: true });
    const call = plan.call!;

    const [option] = calls("'OPTION'");
    expect(option).toEqual([
      "user-1",
      call.symbol,
      call.name,
      "USD",
      "sec-aapl",
      "CALL",
      270,
      call.expirationDate,
      100,
    ]);
    const prices = calls("INSERT INTO security_prices").filter(
      (p) => p[0] === `sec-${call.symbol}`,
    );
    expect(prices).toHaveLength(call.prices.length);
    expect(calls("INSERT INTO holdings")).toEqual([
      ["acc-brokerage", `sec-${call.symbol}`, 100, call.totalAmount / 100],
    ]);

    const [trade] = calls("INSERT INTO investment_transactions").filter(
      (p) => p[3] === "BUY_TO_OPEN",
    );
    expect(trade).toEqual([
      "user-1",
      "acc-brokerage",
      `sec-${call.symbol}`,
      "BUY_TO_OPEN",
      call.buyDate,
      100,
      call.premium,
      0.65,
      call.totalAmount,
      call.description,
      `cash-${call.description}`,
      expect.any(String),
    ]);
    expect(writeCashLeg).toHaveBeenCalledWith(
      manager,
      "acc-cash",
      expect.objectContaining({
        date: call.buyDate,
        amount: -call.totalAmount,
        text: expect.objectContaining({ action: "BUY_TO_OPEN", quantity: 100 }),
      }),
    );
    const lines = chargeInsert.mock.calls.flatMap(([rows]) => rows);
    expect(lines).toContainEqual(
      expect.objectContaining({ kind: "FEE", amount: 0.65 }),
    );
  });

  it("writes the grant, its vests and an exercise and hold linked both ways with the NSO spread", async () => {
    await seedDemoOptions(manager, "user-1", reference, plan, deps());
    const grant = plan.grant!;
    const grantSecurity = `sec-${grant.symbol}`;

    const [security] = calls("'EMPLOYEE_OPTION'");
    expect(security).toEqual([
      "user-1",
      grant.symbol,
      grant.name,
      "USD",
      "sec-msft",
      350,
      grant.expirationDate,
      grant.grantDate,
      "NSO",
    ]);
    // No holding for the grant (SO-4): only the call's.
    expect(
      calls("INSERT INTO holdings").filter((p) => p[1] === grantSecurity),
    ).toEqual([]);

    const rows = calls("INSERT INTO investment_transactions");
    const events = rows.filter((p) => p[2] === grantSecurity);
    expect(events.map((p) => [p[3], p[4], p[5], p[6]])).toEqual([
      ["OPTION_GRANT", grant.grantDate, 120, 350],
      ...grant.vests.map((v) => ["OPTION_VEST", v.date, v.quantity, null]),
      ["OPTION_EXERCISE", grant.exercise.date, 4, 350],
    ]);

    const [buy] = rows.filter((p) => p[3] === "BUY");
    expect(buy).toEqual([
      "user-1",
      "acc-brokerage",
      "sec-msft",
      "BUY",
      grant.exercise.date,
      4,
      350,
      9.99,
      grant.exercise.totalAmount,
      grant.exercise.description,
      `cash-${grant.exercise.description}`,
      expect.any(String),
      grant.exercise.basisAdjustment,
    ]);
    // The exercise row names its BUY, and the BUY is pointed back at it.
    const buyId = `row-${rows.indexOf(buy) + 1}-BUY`;
    const exercise = events[events.length - 1];
    expect(exercise[7]).toBe(buyId);
    const exerciseId = `row-${rows.indexOf(exercise) + 1}-OPTION_EXERCISE`;
    expect(calls("SET linked_transaction_id")).toEqual([
      [exerciseId, buyId, "user-1"],
    ]);
    // ...and marked as the exercise's stock leg in the same statement: the
    // column, not the link, makes it one (stock-options 6.3).
    expect(calls("linked_transaction_id = $1, exercise_leg = true")).toEqual([
      [exerciseId, buyId, "user-1"],
    ]);
    // The two legs share a status, and the cash row pays strike and fee.
    expect(exercise[8]).toBe(buy[11]);
    expect(writeCashLeg).toHaveBeenCalledWith(
      manager,
      "acc-cash",
      expect.objectContaining({
        date: grant.exercise.date,
        amount: -grant.exercise.totalAmount,
      }),
    );
  });

  it("writes nothing for a part whose account or underlying the demo lacks", async () => {
    const result = await seedDemoOptions(manager, "user-1", reference, plan, {
      ...deps(),
      accountMap: new Map(),
    });
    expect(result).toEqual({ call: false, grant: false });
    expect(query).not.toHaveBeenCalled();
    expect(writeCashLeg).not.toHaveBeenCalled();
  });
});
