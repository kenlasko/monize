import { ConflictException } from "@nestjs/common";
import {
  fakeDeliveryDb,
  TARGET_LOCKED,
} from "../test-helpers/delivery-testing";
import type { DeliveryEmail } from "./delivery-match-input";
import {
  dismissEmailEvent,
  insertEmailEvent,
  lockDeliveries,
  lockTargetTransaction,
  markDeliveryScanned,
  placeEvent,
  recomputeDelivery,
  type LockedDelivery,
  type PlacedEvent,
} from "./delivery-recorder";
import type { DeliveryStatus } from "./delivery-status";
import { Delivery } from "./entities/delivery.entity";

const USER = "11111111-1111-4111-8111-111111111111";
const TX = "22222222-2222-4222-8222-222222222222";
const D1 = "33333333-3333-4333-8333-333333333333";
const D2 = "44444444-4444-4444-8444-444444444444";
const EVENT = "55555555-5555-4555-8555-555555555555";

const at = (iso: string) => new Date(iso);

function delivery(over: Partial<Delivery> = {}): Delivery {
  return {
    id: D1,
    userId: USER,
    transactionId: TX,
    trackingNumber: null,
    carrier: null,
    status: "in_transit",
    statusAt: at("2026-12-02T10:00:00Z"),
    createdAt: at("2026-12-01T10:00:00Z"),
    updatedAt: at("2026-12-01T10:00:00Z"),
    ...over,
  };
}

const event = (status: DeliveryStatus, occurredAt: string) => ({
  id: `${status}-${occurredAt}`,
  status,
  occurredAt: at(occurredAt),
});

describe("recomputeDelivery (INV-DELIVERY-001)", () => {
  it("locks the delivery before reading its events", async () => {
    const db = fakeDeliveryDb();
    db.deliveries.findOne.mockResolvedValue(delivery());
    db.events.find.mockResolvedValue([
      event("in_transit", "2026-12-02T10:00:00Z"),
    ]);

    await recomputeDelivery(db.manager, D1);

    expect(db.deliveries.findOne).toHaveBeenCalledWith({
      where: { id: D1 },
      lock: { mode: "pessimistic_write" },
    });
    expect(db.log.indexOf("Delivery.findOne")).toBeLessThan(
      db.log.indexOf("DeliveryEvent.find"),
    );
  });

  it("takes the furthest status, at the earliest time it was reached", async () => {
    const db = fakeDeliveryDb();
    db.deliveries.findOne.mockResolvedValue(delivery({ status: "in_transit" }));
    db.events.find.mockResolvedValue([
      event("order_received", "2026-12-01T09:00:00Z"),
      event("out_for_delivery", "2026-12-04T08:00:00Z"),
      event("in_transit", "2026-12-02T10:00:00Z"),
      event("out_for_delivery", "2026-12-03T08:00:00Z"),
    ]);

    const state = await recomputeDelivery(db.manager, D1);

    expect(state).toEqual({
      status: "out_for_delivery",
      statusAt: at("2026-12-03T08:00:00Z"),
    });
    expect(db.deliveries.update).toHaveBeenCalledWith(
      { id: D1 },
      { status: "out_for_delivery", statusAt: at("2026-12-03T08:00:00Z") },
    );
  });

  it("stores what the events count as: picked up after the order was ready is collected", async () => {
    const db = fakeDeliveryDb();
    db.deliveries.findOne.mockResolvedValue(
      delivery({
        status: "ready_for_pickup",
        statusAt: at("2026-12-03T09:00:00Z"),
      }),
    );
    // The pass reads the newest email first.
    db.events.find.mockResolvedValue([
      event("picked_up", "2026-12-04T15:00:00Z"),
      event("ready_for_pickup", "2026-12-03T09:00:00Z"),
    ]);

    const state = { status: "collected", statusAt: at("2026-12-04T15:00:00Z") };
    await expect(recomputeDelivery(db.manager, D1)).resolves.toEqual(state);
    expect(db.deliveries.update).toHaveBeenCalledWith({ id: D1 }, state);
    // Only the delivery is written: an event keeps what its email read.
    expect(db.events.update).not.toHaveBeenCalled();
  });

  it("moves the status back when the furthest event is gone", async () => {
    const db = fakeDeliveryDb();
    db.deliveries.findOne.mockResolvedValue(
      delivery({ status: "delivered", statusAt: at("2026-12-05T12:00:00Z") }),
    );
    db.events.find.mockResolvedValue([
      event("in_transit", "2026-12-02T10:00:00Z"),
    ]);

    await recomputeDelivery(db.manager, D1);

    expect(db.deliveries.update).toHaveBeenCalledWith(
      { id: D1 },
      { status: "in_transit", statusAt: at("2026-12-02T10:00:00Z") },
    );
    expect(db.deliveries.delete).not.toHaveBeenCalled();
  });

  it("deletes a delivery whose last event was removed", async () => {
    const db = fakeDeliveryDb();
    db.deliveries.findOne.mockResolvedValue(delivery());
    db.events.find.mockResolvedValue([]);

    await expect(recomputeDelivery(db.manager, D1)).resolves.toBeNull();

    expect(db.deliveries.delete).toHaveBeenCalledWith({ id: D1 });
    expect(db.deliveries.update).not.toHaveBeenCalled();
  });

  it("writes nothing when the state is unchanged", async () => {
    const db = fakeDeliveryDb();
    db.deliveries.findOne.mockResolvedValue(delivery());
    db.events.find.mockResolvedValue([
      event("in_transit", "2026-12-02T10:00:00Z"),
    ]);

    await recomputeDelivery(db.manager, D1);

    expect(db.deliveries.update).not.toHaveBeenCalled();
  });

  it("answers null for a delivery that is gone", async () => {
    const db = fakeDeliveryDb();
    await expect(recomputeDelivery(db.manager, D1)).resolves.toBeNull();
    expect(db.events.find).not.toHaveBeenCalled();
  });
});

describe("lockTargetTransaction (step 1 of the lock order)", () => {
  it("locks the user's transaction FOR KEY SHARE and says whether it may be named for an email", async () => {
    const db = fakeDeliveryDb([[/FOR KEY SHARE OF t/, [{ linkable: false }]]]);

    await expect(lockTargetTransaction(db.manager, USER, TX)).resolves.toEqual({
      linkable: false,
    });

    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toMatch(/is_transfer = false[\s\S]*'VOID'[\s\S]*investment/);
    expect(sql).toMatch(/t\.user_id = \$2\s+FOR KEY SHARE OF t/);
    expect(params).toEqual([TX, USER]);
  });

  it("answers null for a transaction the user no longer has", async () => {
    const db = fakeDeliveryDb();
    await expect(
      lockTargetTransaction(db.manager, USER, TX),
    ).resolves.toBeNull();
  });
});

describe("lockDeliveries", () => {
  it("refuses a target transaction that is gone before locking any delivery", async () => {
    const db = fakeDeliveryDb();

    await expect(
      lockDeliveries(db.manager, USER, { transactionId: TX }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(db.statements()).toHaveLength(1);
  });

  it("locks the transaction's deliveries and the named ones in ONE statement ordered by id", async () => {
    const db = fakeDeliveryDb([
      TARGET_LOCKED,
      [
        /FROM deliveries d/,
        [
          {
            id: D1,
            transaction_id: TX,
            tracking_number: null,
            carrier: "UPS",
            status: "in_transit",
            status_at: "2026-12-02T10:00:00Z",
            created_at: "2026-12-01T10:00:00Z",
          },
        ],
      ],
    ]);

    const rows = await lockDeliveries(db.manager, USER, {
      transactionId: TX,
      deliveryIds: [D2],
    });

    // The transaction's key-share lock comes before any delivery lock.
    const [keyShare, keyShareParams] = db.query.mock.calls[0];
    expect(keyShare).toMatch(/FROM transactions t[\s\S]*FOR KEY SHARE/);
    expect(keyShareParams).toEqual([TX, USER]);
    const [sql, params] = db.query.mock.calls[1];
    expect(sql).toMatch(/ORDER BY d\.id\s+FOR UPDATE/);
    expect(params).toEqual([USER, TX, [D2]]);
    expect(rows).toEqual([
      {
        id: D1,
        transactionId: TX,
        trackingNumber: null,
        carrier: "UPS",
        status: "in_transit",
        atCounterSince: null,
        collectedSince: null,
        createdAt: at("2026-12-01T10:00:00Z"),
      },
    ]);
    // Nothing was collected, so no event is read.
    expect(db.query).toHaveBeenCalledTimes(2);
  });

  it("says since when an order was at the counter, whatever its status is by now", async () => {
    const D3 = "d3333333-3333-4333-8333-333333333333";
    const row = (id: string, status: string) => ({
      id,
      transaction_id: TX,
      tracking_number: null,
      carrier: null,
      status,
      status_at: "2026-12-05T10:00:00Z",
      created_at: "2026-12-01T10:00:00Z",
    });
    const db = fakeDeliveryDb([
      TARGET_LOCKED,
      [
        /FROM deliveries d/,
        [
          row(D1, "ready_for_pickup"),
          row(D2, "collected"),
          row(D3, "collected"),
        ],
      ],
      [
        /FROM delivery_events/,
        [{ delivery_id: D2, ready_at: "2026-12-01T18:00:00Z" }],
      ],
    ]);

    const rows = await lockDeliveries(db.manager, USER, { transactionId: TX });

    const statusAt = at("2026-12-05T10:00:00Z");
    expect(rows.map((r) => [r.id, r.atCounterSince, r.collectedSince])).toEqual(
      [
        [D1, statusAt, null],
        [D2, at("2026-12-01T18:00:00Z"), statusAt],
        // Entered as picked up, with no "ready" event before it.
        [D3, statusAt, statusAt],
      ],
    );
    expect(db.query.mock.calls[2][1]).toEqual([
      USER,
      [D2, D3],
      "ready_for_pickup",
    ]);
  });
});

describe("placeEvent", () => {
  const placed: PlacedEvent = {
    id: EVENT,
    status: "in_transit",
    occurredAt: at("2026-12-02T10:00:00Z"),
    trackingNumber: "1Z999AA10123456784",
    carrier: "UPS",
  };
  const locked = (over: Partial<LockedDelivery> = {}): LockedDelivery => ({
    id: D1,
    transactionId: TX,
    trackingNumber: null,
    carrier: null,
    status: "order_received",
    atCounterSince: null,
    collectedSince: null,
    createdAt: at("2026-12-01T10:00:00Z"),
    ...over,
  });

  function withRecompute(db: ReturnType<typeof fakeDeliveryDb>) {
    db.deliveries.findOne.mockResolvedValue(delivery());
    db.events.find.mockResolvedValue([
      event("in_transit", "2026-12-02T10:00:00Z"),
    ]);
  }

  it("adopts the event's tracking number and carrier on the delivery without one", async () => {
    const db = fakeDeliveryDb();
    withRecompute(db);

    await expect(
      placeEvent(db.manager, USER, placed, TX, "payee_domain", [locked()]),
    ).resolves.toBe(D1);

    expect(db.deliveries.update).toHaveBeenCalledWith(
      { id: D1 },
      { trackingNumber: "1Z999AA10123456784", carrier: "UPS" },
    );
    expect(db.events.update).toHaveBeenCalledWith(
      { id: EVENT, userId: USER },
      { deliveryId: D1, matchKind: "payee_domain", dismissedAt: null },
    );
    // The event is attached before the delivery is recomputed.
    expect(db.log.indexOf("DeliveryEvent.update")).toBeLessThan(
      db.log.indexOf("DeliveryEvent.find"),
    );
  });

  it("creates a delivery tracked as the event's number when the others carry other numbers", async () => {
    const db = fakeDeliveryDb([[/INSERT INTO deliveries/, [{ id: D2 }]]]);
    withRecompute(db);

    await expect(
      placeEvent(db.manager, USER, placed, TX, "tracking", [
        locked({ trackingNumber: "RR123456789CA" }),
      ]),
    ).resolves.toBe(D2);

    const insert = db.query.mock.calls.find(([sql]) =>
      /INSERT INTO deliveries/.test(sql),
    );
    expect(insert?.[1]).toEqual([
      USER,
      TX,
      "1Z999AA10123456784",
      "UPS",
      "in_transit",
      placed.occurredAt,
    ]);
    expect(insert?.[0]).toContain("ON CONFLICT DO NOTHING");
  });

  it("creates a second delivery for a parcel shipped after the order was ready for pickup", async () => {
    const db = fakeDeliveryDb([[/INSERT INTO deliveries/, [{ id: D2 }]]]);
    withRecompute(db);
    const waiting = locked({
      status: "ready_for_pickup",
      atCounterSince: at("2026-12-01T18:00:00Z"),
    });

    await expect(
      placeEvent(db.manager, USER, placed, TX, "reference", [waiting]),
    ).resolves.toBe(D2);

    // The waiting order adopts neither the number nor the carrier.
    expect(db.deliveries.update).not.toHaveBeenCalledWith(
      { id: D1 },
      expect.objectContaining({ trackingNumber: expect.anything() }),
    );
    expect(db.events.update).toHaveBeenCalledWith(
      { id: EVENT, userId: USER },
      { deliveryId: D2, matchKind: "reference", dismissedAt: null },
    );
  });

  it("ignores locked deliveries of another transaction", async () => {
    const db = fakeDeliveryDb([[/INSERT INTO deliveries/, [{ id: D2 }]]]);
    withRecompute(db);

    await placeEvent(db.manager, USER, placed, TX, "manual", [
      locked({ transactionId: "other" }),
    ]);

    expect(db.deliveries.update).not.toHaveBeenCalled();
  });

  it("chooses again over the deliveries as they now are when a concurrent writer created one first", async () => {
    let inserts = 0;
    const db = fakeDeliveryDb([
      TARGET_LOCKED,
      [
        /INSERT INTO deliveries/,
        () => {
          inserts++;
          return [];
        },
      ],
      [
        /FROM deliveries d/,
        [
          {
            id: D2,
            transaction_id: TX,
            tracking_number: "1Z999AA10123456784",
            carrier: "UPS",
            status: "in_transit",
            status_at: "2026-12-02T09:00:00Z",
            created_at: "2026-12-02T10:00:00Z",
          },
        ],
      ],
    ]);
    withRecompute(db);

    await expect(
      placeEvent(db.manager, USER, placed, TX, "tracking", []),
    ).resolves.toBe(D2);
    expect(inserts).toBe(1);
  });

  it("gives up with a conflict after losing every race", async () => {
    const db = fakeDeliveryDb([[/INSERT INTO deliveries/, []]]);

    await expect(
      placeEvent(db.manager, USER, placed, TX, "tracking", []),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(db.events.update).not.toHaveBeenCalled();
  });
});

describe("insertEmailEvent (INV-DELIVERY-002)", () => {
  const email: DeliveryEmail = {
    id: "email-1",
    fromAddress: "track@ups.com",
    fromDomain: "ups.com",
    subject: "Out for delivery",
    bodyText: "",
    emailDate: at("2026-12-03T08:00:00Z"),
    transactionId: null,
    deliveryScannedAt: null,
  };

  it("inserts one event per email, with the carrier of the sender", async () => {
    const db = fakeDeliveryDb([
      [/INSERT INTO delivery_events/, [{ id: EVENT }]],
    ]);

    const placed = await insertEmailEvent(db.manager, USER, email, {
      status: "out_for_delivery",
      trackingNumber: null,
      detectedBy: "rules",
    });

    expect(placed).toEqual({
      id: EVENT,
      status: "out_for_delivery",
      occurredAt: email.emailDate,
      trackingNumber: null,
      carrier: "UPS",
    });
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toMatch(
      /ON CONFLICT \(email_receipt_id\) WHERE email_receipt_id IS NOT NULL\s+DO NOTHING/,
    );
    expect(params).toEqual([
      USER,
      "email-1",
      "out_for_delivery",
      email.emailDate,
      "rules",
      null,
      "UPS",
    ]);
  });

  it("answers null when the email already has its event", async () => {
    const db = fakeDeliveryDb([[/INSERT INTO delivery_events/, []]]);
    await expect(
      insertEmailEvent(db.manager, USER, email, {
        status: "delivered",
        trackingNumber: null,
        detectedBy: "ai",
      }),
    ).resolves.toBeNull();
  });
});

describe("the small writers", () => {
  it("markDeliveryScanned sets only delivery_scanned_at on the user's email", async () => {
    const db = fakeDeliveryDb();
    await markDeliveryScanned(db.manager, USER, "email-1");
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toMatch(
      /UPDATE email_receipts SET delivery_scanned_at = NOW\(\)/,
    );
    expect(params).toEqual(["email-1", USER]);
  });

  it("dismissEmailEvent takes the event off its delivery and dismisses it", async () => {
    const db = fakeDeliveryDb();
    await dismissEmailEvent(db.manager, USER, EVENT);
    expect(db.events.update).toHaveBeenCalledWith(
      { id: EVENT, userId: USER },
      { deliveryId: null, matchKind: null, dismissedAt: expect.any(Date) },
    );
  });
});
