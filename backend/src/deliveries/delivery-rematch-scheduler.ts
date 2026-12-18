import { AsyncResource } from "async_hooks";
import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";

import { runOutsideActiveScopedManager } from "../common/db/scoped-db";
import { withUserContext } from "../common/db/with-context";
import { DeliveriesService } from "./deliveries.service";

/**
 * Every unmatched event of the last `DELIVERY_REMATCH_DAYS`, for a write whose
 * transaction dates are not known (an import).
 */
export const ALL_RECENT_EVENTS = "all";

/** What a write asks to be rematched: its transactions' dates, or every recent event. */
export type RematchRequest = readonly string[] | typeof ALL_RECENT_EVENTS;

interface PendingRematch {
  handle: ReturnType<typeof setTimeout>;
  /** Runs the rematch now, in the context the timer was armed in. */
  fire: () => void;
  /** The dates merged so far; null for every recent event. */
  dates: ReadonlySet<string> | null;
}

/**
 * Rematches armed and not yet run, one per user. Module scope rather than a
 * field, so a teardown reaches it without an instance (the shape of
 * `pendingDebouncedRecalcs` in net-worth.service.ts). Per replica, and a
 * debounce, not a guard: a rematch run twice re-checks each event under its
 * row lock and places it once, and one lost with its pod is caught up by the
 * next mailbox poll, whose delivery pass ends with the full rematch.
 */
const pendingRematches = new Map<string, PendingRematch>();

/** Rematches running, so a teardown can wait for them. */
const runningRematches = new Set<Promise<void>>();

/**
 * Runs every armed rematch now, in the context it was armed in, and resolves
 * once all of them, and any started before, have finished. Call it before
 * truncating the tables a rematch reads; settled, not successful.
 */
export async function settlePendingDeliveryRematches(): Promise<void> {
  while (pendingRematches.size > 0 || runningRematches.size > 0) {
    for (const pending of [...pendingRematches.values()]) pending.fire();
    await Promise.allSettled([...runningRematches]);
  }
}

function mergedDates(
  current: PendingRematch | undefined,
  request: RematchRequest,
): ReadonlySet<string> | null {
  if (request === ALL_RECENT_EVENTS) return null;
  if (current === undefined) return new Set(request);
  if (current.dates === null) return null;
  return new Set([...current.dates, ...request]);
}

/**
 * Delivery tracking's second match (docs/specs/delivery-tracking.md section
 * 1, "Matched twice"), off the write's path: a transaction write arms a
 * per-user timer and returns, and `DEBOUNCE_MS` after the user's last write
 * one `rematchUnmatched` runs under the owner's own `withUserContext`,
 * narrowed to the merged dates of every write it absorbed. A bulk create, an
 * import or a bank sync of several accounts is one rematch, and a joint
 * register write rematches for the owner without doing the work inside the
 * grantee's request or its system context. A failure is logged, never thrown.
 */
@Injectable()
export class DeliveryRematchScheduler implements OnModuleDestroy {
  static readonly DEBOUNCE_MS = 2000;

  private readonly logger = new Logger(DeliveryRematchScheduler.name);

  constructor(private readonly deliveries: DeliveriesService) {}

  /**
   * Arms (or re-arms) `ownerId`'s rematch. Call it after the write commits:
   * the timer starts outside any ambient scoped manager, so the rematch opens
   * its own transactions, but one armed inside an open transaction could fire
   * before that transaction commits. An empty date list arms nothing.
   */
  schedule(ownerId: string, request: RematchRequest): void {
    if (request !== ALL_RECENT_EVENTS && request.length === 0) return;
    const existing = pendingRematches.get(ownerId);
    if (existing) clearTimeout(existing.handle);
    const dates = mergedDates(existing, request);

    // Outside the caller's scoped manager, for the reason
    // `NetWorthService.triggerDebouncedRecalc` gives: a timer created inside
    // a `withScopedDb` block inherits its EntityManager through the ALS and
    // would fire on a connection long returned to the pool.
    runOutsideActiveScopedManager(() => {
      // Bound, so a teardown that fires it early runs it as the timer would.
      const fire = AsyncResource.bind(() => {
        clearTimeout(handle);
        if (pendingRematches.get(ownerId)?.fire !== fire) return;
        pendingRematches.delete(ownerId);
        const run = this.run(ownerId, dates);
        runningRematches.add(run);
        void run.finally(() => runningRematches.delete(run));
      });
      const handle = setTimeout(fire, DeliveryRematchScheduler.DEBOUNCE_MS);
      handle.unref?.();
      pendingRematches.set(ownerId, { handle, fire, dates });
    });
  }

  async onModuleDestroy(): Promise<void> {
    await settlePendingDeliveryRematches();
  }

  private async run(
    ownerId: string,
    dates: ReadonlySet<string> | null,
  ): Promise<void> {
    try {
      await withUserContext(ownerId, () =>
        this.deliveries.rematchUnmatched(
          ownerId,
          dates === null ? {} : { transactionDates: [...dates] },
        ),
      );
    } catch (error) {
      this.logger.warn(
        `Delivery rematch after a transaction write failed user=${ownerId}: ${
          error instanceof Error ? error.constructor.name : "unknown error"
        }`,
      );
    }
  }
}
