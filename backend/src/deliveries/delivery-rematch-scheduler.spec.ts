import { Logger } from "@nestjs/common";

import * as scopedDb from "../common/db/scoped-db";
import { withSystemContext } from "../common/db/with-context";
import { getRequestContext } from "../common/request-context";
import type { DeliveriesService } from "./deliveries.service";
import {
  ALL_RECENT_EVENTS,
  DeliveryRematchScheduler,
  settlePendingDeliveryRematches,
} from "./delivery-rematch-scheduler";

const OWNER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const WAIT = DeliveryRematchScheduler.DEBOUNCE_MS;

describe("DeliveryRematchScheduler", () => {
  let rematchUnmatched: jest.Mock;
  let scheduler: DeliveryRematchScheduler;
  let warn: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers();
    rematchUnmatched = jest.fn().mockResolvedValue({ examined: 0, matched: 0 });
    scheduler = new DeliveryRematchScheduler({
      rematchUnmatched,
    } as unknown as DeliveriesService);
    warn = jest
      .spyOn(Logger.prototype, "warn")
      .mockImplementation(() => undefined);
  });

  afterEach(async () => {
    await settlePendingDeliveryRematches();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  /** Lets the timer fire, then the rematch it started finish. */
  async function elapse(ms: number): Promise<void> {
    jest.advanceTimersByTime(ms);
    await Promise.resolve();
    await Promise.resolve();
  }

  it("does nothing on the write's path: the rematch runs once the debounce has passed", async () => {
    scheduler.schedule(OWNER, ["2026-01-15"]);
    expect(rematchUnmatched).not.toHaveBeenCalled();

    await elapse(WAIT);

    expect(rematchUnmatched).toHaveBeenCalledTimes(1);
    expect(rematchUnmatched).toHaveBeenCalledWith(OWNER, {
      transactionDates: ["2026-01-15"],
    });
  });

  it("merges the owner's writes within the window into one rematch over all their dates", async () => {
    scheduler.schedule(OWNER, ["2026-01-15"]);
    await elapse(WAIT - 500);
    scheduler.schedule(OWNER, ["2026-02-20", "2026-01-15"]);
    await elapse(WAIT - 500);
    expect(rematchUnmatched).not.toHaveBeenCalled();

    await elapse(500);

    expect(rematchUnmatched).toHaveBeenCalledTimes(1);
    expect(rematchUnmatched).toHaveBeenCalledWith(OWNER, {
      transactionDates: ["2026-01-15", "2026-02-20"],
    });
  });

  it("widens to every recent event when one merged write named no dates, whichever came first", async () => {
    scheduler.schedule(OWNER, ["2026-01-15"]);
    scheduler.schedule(OWNER, ALL_RECENT_EVENTS);
    scheduler.schedule(OWNER, ["2026-02-20"]);

    await elapse(WAIT);

    expect(rematchUnmatched).toHaveBeenCalledTimes(1);
    expect(rematchUnmatched).toHaveBeenCalledWith(OWNER, {});
  });

  it("keeps each owner's rematch apart", async () => {
    scheduler.schedule(OWNER, ["2026-01-15"]);
    scheduler.schedule(OTHER, ["2026-03-01"]);

    await elapse(WAIT);

    expect(rematchUnmatched).toHaveBeenCalledTimes(2);
    expect(rematchUnmatched).toHaveBeenCalledWith(OWNER, {
      transactionDates: ["2026-01-15"],
    });
    expect(rematchUnmatched).toHaveBeenCalledWith(OTHER, {
      transactionDates: ["2026-03-01"],
    });
  });

  it("arms nothing for a write that named no date", async () => {
    scheduler.schedule(OWNER, []);
    await elapse(WAIT);
    await settlePendingDeliveryRematches();
    expect(rematchUnmatched).not.toHaveBeenCalled();
  });

  it("runs under the owner's own identity, even when a joint write armed it under the system context", async () => {
    const seen: unknown[] = [];
    rematchUnmatched.mockImplementation(async () => {
      seen.push(getRequestContext());
      return { examined: 0, matched: 0 };
    });

    withSystemContext(() => scheduler.schedule(OWNER, ["2026-01-15"]));
    await elapse(WAIT);

    expect(seen).toEqual([{ userId: OWNER }]);
  });

  it("arms its timer outside the caller's scoped manager", () => {
    const outside = jest.spyOn(scopedDb, "runOutsideActiveScopedManager");
    scheduler.schedule(OWNER, ["2026-01-15"]);
    expect(outside).toHaveBeenCalledTimes(1);
  });

  it("logs a failed rematch and never throws it", async () => {
    rematchUnmatched.mockRejectedValue(new TypeError("db down"));

    scheduler.schedule(OWNER, ["2026-01-15"]);
    await expect(settlePendingDeliveryRematches()).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledWith(
      `Delivery rematch after a transaction write failed user=${OWNER}: TypeError`,
    );
  });

  it("is drained by a teardown: an armed rematch runs at once and is waited for", async () => {
    let finished = false;
    rematchUnmatched.mockImplementation(async () => {
      await Promise.resolve();
      finished = true;
      return { examined: 0, matched: 0 };
    });

    scheduler.schedule(OWNER, ["2026-01-15"]);
    await settlePendingDeliveryRematches();

    expect(rematchUnmatched).toHaveBeenCalledTimes(1);
    expect(finished).toBe(true);
    // Fired once: the cleared timer does not run it a second time.
    await elapse(WAIT);
    expect(rematchUnmatched).toHaveBeenCalledTimes(1);
  });

  it("drains on module teardown", async () => {
    scheduler.schedule(OWNER, ["2026-01-15"]);
    await scheduler.onModuleDestroy();
    expect(rematchUnmatched).toHaveBeenCalledTimes(1);
  });
});
