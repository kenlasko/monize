import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { PutRetirementPlanYearDto } from "./dto/retirement-plan-year.dto";
import {
  createPlanHarness,
  OTHER_USER,
  PlanHarness,
  seedRrspPlan,
  USER,
} from "./retirement-plans.service.harness";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

/** `PUT /retirement-plans/:id/years/:taxYear` (spec section 6.7, RA-3). */
describe("RetirementPlansService.putYear", () => {
  let h: PlanHarness;
  let planId: string;
  let limitId: string;

  beforeEach(() => {
    h = createPlanHarness();
    ({ planId, limitId } = seedRrspPlan(h));
  });

  const put = (taxYear: number, dto: PutRetirementPlanYearDto, user = USER) =>
    h.service.putYear(user, planId, taxYear, dto);

  const refuses = async (
    write: Promise<unknown>,
    type: new (...args: never[]) => Error,
    message?: RegExp,
  ) => {
    const error = await write.then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(type);
    if (message) expect((error as Error).message).toMatch(message);
    expect(h.writes).toEqual([]);
  };

  const storeYear = (taxYear: number, deadline: string) =>
    h.tables.years.seed({
      id: `b5000000-0000-4000-8000-00000000${taxYear}`,
      userId: USER,
      planId,
      taxYear,
      deadline,
    });

  it("stores a weekend-moved deadline and the year's figure, rounded to the currency", async () => {
    const view = await put(2025, {
      deadline: "2026-03-02",
      limits: [{ limitId, amount: 32490.006 }],
    });
    expect(h.lockedFirst()).toBe(true);
    expect(view.years).toEqual([{ taxYear: 2025, deadline: "2026-03-02" }]);
    // CAD has 2 places; money is held at moneyDecimalsFor(2) = 4.
    expect(view.limits[0].years).toEqual([
      { taxYear: 2025, amount: 32490.006 },
    ]);
  });

  it("rounds a coin plan's figure at the coin's places", async () => {
    h.tables.plans.rows[0].currencyCode = "BTC";
    const view = await put(2025, {
      deadline: null,
      limits: [{ limitId, amount: 0.123456789 }],
    });
    expect(view.limits[0].years).toEqual([
      { taxYear: 2025, amount: 0.12345679 },
    ]);
  });

  it("updates a stored deadline and figure in place", async () => {
    storeYear(2025, "2026-03-02");
    h.tables.limitYears.seed({
      id: "b4000000-0000-4000-8000-000000000001",
      userId: USER,
      limitId,
      taxYear: 2025,
      amount: 30000,
    });
    const view = await put(2025, {
      deadline: "2026-03-03",
      limits: [{ limitId, amount: 32490 }],
    });
    expect(view.years).toEqual([{ taxYear: 2025, deadline: "2026-03-03" }]);
    expect(view.limits[0].years).toEqual([{ taxYear: 2025, amount: 32490 }]);
    expect(h.writes).toEqual(["update year", "update limitYear"]);
  });

  it("deletes the year's row for a null deadline and the figure for a null amount", async () => {
    storeYear(2025, "2026-03-02");
    h.tables.limitYears.seed({
      id: "b4000000-0000-4000-8000-000000000001",
      userId: USER,
      limitId,
      taxYear: 2025,
      amount: 30000,
    });
    const view = await put(2025, {
      deadline: null,
      limits: [{ limitId, amount: null }],
    });
    expect(view.years).toEqual([]);
    expect(view.limits[0].years).toEqual([]);
  });

  it("leaves a limit the request does not name as it was", async () => {
    h.tables.limitYears.seed({
      id: "b4000000-0000-4000-8000-000000000001",
      userId: USER,
      limitId,
      taxYear: 2025,
      amount: 30000,
    });
    const view = await put(2025, { deadline: "2026-03-02", limits: [] });
    expect(view.limits[0].years).toEqual([{ taxYear: 2025, amount: 30000 }]);
  });

  it("refuses a deadline on or before the previous year's (RA-3)", async () => {
    storeYear(2025, "2026-03-02");
    await refuses(
      put(2026, { deadline: "2026-03-02", limits: [] }),
      ConflictException,
      /The deadline of 2026 \(2026-03-02\) must be after the deadline of 2025 \(2026-03-02\)/,
    );
    await refuses(
      put(2026, { deadline: "2026-02-27", limits: [{ limitId, amount: 1 }] }),
      ConflictException,
    );
  });

  it("refuses a deadline on or after the next year's default (RA-3)", async () => {
    await refuses(
      put(2025, { deadline: "2027-03-01", limits: [] }),
      ConflictException,
      /must be before the deadline of 2026 \(2027-03-01\)/,
    );
  });

  it("leaves the stored deadline alone when none is sent", async () => {
    storeYear(2025, "2026-03-02");
    await put(2025, { limits: [{ limitId, amount: 500 }] });
    const year = h.tables.years.rows.find((row) => row.taxYear === 2025);
    expect(year?.deadline).toBe("2026-03-02");
  });

  it("refuses a limit that is not this plan's", async () => {
    await refuses(
      put(2025, {
        deadline: null,
        limits: [
          { limitId: "b1000000-0000-4000-8000-000000000099", amount: 100 },
        ],
      }),
      NotFoundException,
    );
  });

  it("refuses one limit named twice", async () => {
    await refuses(
      put(2025, {
        deadline: null,
        limits: [
          { limitId, amount: 100 },
          { limitId, amount: 200 },
        ],
      }),
      BadRequestException,
    );
  });

  it("refuses a negative or non-finite figure that reached the service", async () => {
    for (const amount of [-1, Number.NaN]) {
      await refuses(
        put(2025, { deadline: null, limits: [{ limitId, amount }] }),
        BadRequestException,
      );
    }
  });

  it("refuses a tax year outside 1900..2100", async () => {
    for (const year of [1899, 2101]) {
      await refuses(
        put(year, { deadline: null, limits: [] }),
        BadRequestException,
        /between 1900 and 2100/,
      );
    }
  });

  it("refuses another user's plan as not found", async () => {
    await refuses(
      put(2025, { deadline: null, limits: [] }, OTHER_USER),
      NotFoundException,
    );
  });
});
