import {
  BadRequestException,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

jest.mock("../common/default-currency.util", () => ({
  resolveUserDefaultCurrency: jest.fn().mockResolvedValue("CAD"),
}));

import { ExchangeRateHistoryService } from "./exchange-rate-history.service";
import {
  RATE_HISTORY_CATCH_UP_MAX_ROUNDS,
  RateHistoryCatchUpService,
} from "./rate-history-catch-up.service";

/**
 * What a catch-up reports back: which foreign currencies it reached, and which
 * of them a later attempt could still fill. The upgrade sweep (issue #2640)
 * retires itself on that answer, so an outage must read as unfinished and a
 * refused pair must not.
 */
describe("RateHistoryCatchUpService.catchUp", () => {
  const USER = "11111111-1111-4111-8111-111111111111";
  let rateHistory: jest.Mocked<
    Pick<ExchangeRateHistoryService, "fillRateGaps">
  >;
  let service: RateHistoryCatchUpService;
  let manager: ReturnType<typeof createScopedDbMocks>["manager"];
  let warn: jest.SpyInstance;

  /** A fill result; only the fields the loop reads matter. */
  const fill = (stored: number, windowsRemaining = 0, answered = 1) =>
    ({
      stored,
      windowsRemaining,
      windowsFetched: answered,
      windowsUnanswered: 0,
    }) as Awaited<ReturnType<ExchangeRateHistoryService["fillRateGaps"]>>;

  beforeEach(() => {
    const mocks = createScopedDbMocks();
    manager = mocks.manager;
    manager.query.mockResolvedValue([
      { code: "EUR" },
      { code: "XYZ" },
      { code: "USD" },
    ]);
    rateHistory = { fillRateGaps: jest.fn() };
    service = new RateHistoryCatchUpService(
      mocks.dataSource as never,
      rateHistory as never,
    );
    warn = jest.spyOn(Logger.prototype, "warn").mockImplementation();
  });

  afterEach(() => {
    warn.mockRestore();
    jest.clearAllMocks();
  });

  it("lists every foreign currency, and only an outage as interrupted", async () => {
    rateHistory.fillRateGaps.mockImplementation(async (_u, code) => {
      if (code === "EUR") return fill(40);
      if (code === "XYZ") {
        throw new BadRequestException("No provider carries XYZ/CAD");
      }
      throw new ServiceUnavailableException("provider did not answer");
    });

    const outcome = await service.catchUp(USER, ["acc-1"], "Post-upgrade");

    expect(outcome).toEqual({
      reporting: "CAD",
      currencies: ["EUR", "XYZ", "USD"],
      interrupted: ["USD"],
      incomplete: [],
      stored: 40,
    });
    // The reporting currency is excluded in SQL, against the user's own default.
    expect(manager.query).toHaveBeenCalledWith(
      expect.stringContaining("code <> $3"),
      [["acc-1"], USER, "CAD"],
    );
  });

  it("repeats a currency while windows remain, and reports one the rounds did not finish", async () => {
    manager.query.mockResolvedValue([{ code: "EUR" }]);
    rateHistory.fillRateGaps.mockResolvedValue(fill(10, 3));

    const outcome = await service.catchUp(USER, ["acc-1"], "Post-upgrade");

    expect(rateHistory.fillRateGaps).toHaveBeenCalledTimes(
      RATE_HISTORY_CATCH_UP_MAX_ROUNDS,
    );
    expect(outcome.stored).toBe(10 * RATE_HISTORY_CATCH_UP_MAX_ROUNDS);
    expect(outcome.interrupted).toEqual([]);
    // Not a failure, but not done either: the next fill resumes it.
    expect(outcome.incomplete).toEqual(["EUR"]);
  });

  it("reports a currency whose last round was only partly answered", async () => {
    manager.query.mockResolvedValue([{ code: "EUR" }]);
    // Two windows fetched, one timed out: no 503, but a window is left.
    rateHistory.fillRateGaps.mockResolvedValue({
      stored: 4,
      windowsRemaining: 1,
      windowsFetched: 2,
      windowsUnanswered: 2,
    } as Awaited<ReturnType<ExchangeRateHistoryService["fillRateGaps"]>>);

    const outcome = await service.catchUp(USER, ["acc-1"], "Post-upgrade");

    expect(rateHistory.fillRateGaps).toHaveBeenCalledTimes(1);
    expect(outcome.interrupted).toEqual([]);
    expect(outcome.incomplete).toEqual(["EUR"]);
  });

  it("does not count a currency both interrupted and incomplete", async () => {
    manager.query.mockResolvedValue([{ code: "EUR" }]);
    rateHistory.fillRateGaps
      .mockResolvedValueOnce(fill(10, 3))
      .mockRejectedValueOnce(new ServiceUnavailableException("no answer"));

    const outcome = await service.catchUp(USER, ["acc-1"], "Post-upgrade");

    expect(outcome.interrupted).toEqual(["EUR"]);
    expect(outcome.incomplete).toEqual([]);
  });

  it("reports nothing left for a currency whose fill completed", async () => {
    manager.query.mockResolvedValue([{ code: "EUR" }]);
    rateHistory.fillRateGaps
      .mockResolvedValueOnce(fill(10, 3))
      .mockResolvedValueOnce(fill(5, 0));

    const outcome = await service.catchUp(USER, ["acc-1"], "Post-upgrade");

    expect(outcome.incomplete).toEqual([]);
    expect(outcome.stored).toBe(15);
  });

  it("fill returns the stored count and asks nothing for no accounts", async () => {
    manager.query.mockResolvedValue([{ code: "EUR" }]);
    rateHistory.fillRateGaps.mockResolvedValue(fill(7));

    await expect(service.fill(USER, ["acc-1"], "Post-import")).resolves.toBe(7);
    await expect(service.fill(USER, [], "Post-import")).resolves.toBe(0);
    expect(rateHistory.fillRateGaps).toHaveBeenCalledTimes(1);
  });
});
