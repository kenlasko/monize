import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import {
  fakeDeliveryDb,
  isWrite,
  TARGET_LOCKED,
  type FakeDeliveryDb,
} from "../test-helpers/delivery-testing";
import {
  addManualStatus,
  dismissEvent,
  linkEvent,
  removeEvent,
  startTracking,
  stopTracking,
  updateDelivery,
} from "./delivery-overrides";
import { Delivery } from "./entities/delivery.entity";
import { DeliveryEvent } from "./entities/delivery-event.entity";

const USER = "11111111-1111-4111-8111-111111111111";
const TX = "22222222-2222-4222-8222-222222222222";
const OTHER_TX = "66666666-6666-4666-8666-666666666666";
const D1 = "33333333-3333-4333-8333-333333333333";
const D2 = "44444444-4444-4444-8444-444444444444";
const EVENT = "55555555-5555-4555-8555-555555555555";

const at = (iso: string) => new Date(iso);

/** The row `loadLinkableTransaction` reads, as the database answers it. */
const linkable = (over: Record<string, unknown> = {}) => ({
  id: TX,
  amount: "-25.00",
  description: null,
  payee_id: null,
  reference_number: null,
  is_transfer: false,
  status: "UNRECONCILED",
  plain: true,
  ...over,
});

const deliveryRow = (over: Record<string, unknown> = {}) => ({
  id: D1,
  transaction_id: TX,
  tracking_number: null,
  carrier: null,
  status: "in_transit",
  status_at: "2026-12-02T10:00:00Z",
  created_at: "2026-12-01T10:00:00Z",
  ...over,
});

function deliveryEntity(over: Partial<Delivery> = {}): Delivery {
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

function eventEntity(over: Partial<DeliveryEvent> = {}): DeliveryEvent {
  return {
    id: EVENT,
    userId: USER,
    deliveryId: D1,
    emailReceiptId: "email-1",
    status: "delivered",
    occurredAt: at("2026-12-05T12:00:00Z"),
    source: "email",
    detectedBy: "rules",
    matchKind: "payee_domain",
    trackingNumber: null,
    carrier: null,
    dismissedAt: null,
    createdAt: at("2026-12-05T12:00:01Z"),
    ...over,
  };
}

/** Every write the fake recorded. */
const writes = (db: FakeDeliveryDb) => db.log.filter(isWrite);

describe("startTracking", () => {
  const input = {
    transactionId: TX,
    status: "in_transit" as const,
    occurredAt: at("2026-12-02T10:00:00Z"),
    trackingNumber: "1Z999AA10123456784",
    carrier: "UPS",
  };

  it("refuses another user's transaction before any write (INV-DELIVERY-004)", async () => {
    const db = fakeDeliveryDb([[/FROM transactions t/, []]]);

    await expect(startTracking(db.manager, USER, input)).rejects.toBeInstanceOf(
      NotFoundException,
    );

    expect(writes(db)).toEqual([]);
    expect(db.query.mock.calls[0][1]).toEqual([TX, USER]);
  });

  it("locks the transaction before reading it, so a delete that commits first is a 404, not a foreign-key violation", async () => {
    const db = fakeDeliveryDb([[/FROM transactions t/, []]]);

    await expect(startTracking(db.manager, USER, input)).rejects.toBeInstanceOf(
      NotFoundException,
    );

    const [first, second] = db.statements();
    expect(first).toMatch(/FOR KEY SHARE OF t/);
    expect(second).toMatch(/FROM transactions t/);
    expect(second).not.toMatch(/FOR KEY SHARE/);
    expect(writes(db)).toEqual([]);
  });

  it("refuses a transfer, as an email link is refused", async () => {
    const db = fakeDeliveryDb([
      [/FROM transactions t/, [linkable({ is_transfer: true })]],
    ]);
    await expect(startTracking(db.manager, USER, input)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(writes(db)).toEqual([]);
  });

  it("refuses a package the transaction already tracks, rather than joining it", async () => {
    const db = fakeDeliveryDb([
      [/FROM transactions t/, [linkable()]],
      [
        /FROM deliveries d/,
        [deliveryRow({ tracking_number: "1Z999AA10123456784" })],
      ],
    ]);
    await expect(startTracking(db.manager, USER, input)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(writes(db)).toEqual([]);
  });

  it("creates the delivery and its manual event, then recomputes it", async () => {
    const db = fakeDeliveryDb([
      [/FROM transactions t/, [linkable()]],
      [/INSERT INTO deliveries/, [{ id: D2 }]],
    ]);
    db.deliveries.findOne.mockResolvedValue(deliveryEntity({ id: D2 }));
    db.events.find.mockResolvedValue([
      { status: "in_transit", occurredAt: input.occurredAt },
    ]);

    await expect(startTracking(db.manager, USER, input)).resolves.toBe(D2);

    const manual = db.query.mock.calls.find(([sql]) =>
      /INSERT INTO delivery_events/.test(sql),
    );
    expect(manual?.[0]).toContain("'manual', 'manual', 'manual'");
    expect(manual?.[1]).toEqual([USER, D2, "in_transit", input.occurredAt]);
    expect(db.deliveries.findOne).toHaveBeenCalled();
  });

  it("is a conflict when a concurrent start created the delivery first", async () => {
    const db = fakeDeliveryDb([
      [/FROM transactions t/, [linkable()]],
      [/INSERT INTO deliveries/, []],
    ]);
    await expect(startTracking(db.manager, USER, input)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(
      db.statements().some((sql) => /INSERT INTO delivery_events/.test(sql)),
    ).toBe(false);
  });
});

describe("updateDelivery", () => {
  it("refuses a tracking number another package of the transaction holds", async () => {
    const db = fakeDeliveryDb([
      TARGET_LOCKED,
      [
        /FROM deliveries d/,
        [
          deliveryRow(),
          deliveryRow({ id: D2, tracking_number: "RR123456789CA" }),
        ],
      ],
    ]);
    db.deliveries.findOne.mockResolvedValue(deliveryEntity());

    await expect(
      updateDelivery(db.manager, USER, D1, { trackingNumber: "RR123456789CA" }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(writes(db)).toEqual([]);
  });

  it("locks every delivery of the transaction, then writes only what changed", async () => {
    const db = fakeDeliveryDb([
      TARGET_LOCKED,
      [/FROM deliveries d/, [deliveryRow()]],
    ]);
    db.deliveries.findOne.mockResolvedValue(deliveryEntity());

    await updateDelivery(db.manager, USER, D1, {
      trackingNumber: "RR123456789CA",
      carrier: null,
    });

    const lock = db.query.mock.calls.find(([sql]) => /FOR UPDATE/.test(sql));
    expect(lock?.[1]).toEqual([USER, TX, []]);
    expect(db.deliveries.update).toHaveBeenCalledWith(
      { id: D1, userId: USER },
      { trackingNumber: "RR123456789CA" },
    );
  });

  it("is a 404 for a delivery the user does not have", async () => {
    const db = fakeDeliveryDb();
    await expect(
      updateDelivery(db.manager, USER, D1, { carrier: "UPS" }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it("is a 404 when the transaction went away since the delivery was read", async () => {
    const db = fakeDeliveryDb([[/FROM deliveries d/, [deliveryRow()]]]);
    db.deliveries.findOne.mockResolvedValue(deliveryEntity());

    await expect(
      updateDelivery(db.manager, USER, D1, { carrier: "UPS" }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.statements().some((sql) => /FROM deliveries d/.test(sql))).toBe(
      false,
    );
    expect(writes(db)).toEqual([]);
  });
});

describe("addManualStatus", () => {
  it("is a 404 for a delivery the user does not have, before any write", async () => {
    const db = fakeDeliveryDb();
    await expect(
      addManualStatus(
        db.manager,
        USER,
        D1,
        "delivered",
        at("2026-12-05T12:00:00Z"),
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(writes(db)).toEqual([]);
  });

  it("adds the event under the delivery's lock and recomputes it", async () => {
    const db = fakeDeliveryDb([[/FROM deliveries d/, [deliveryRow()]]]);
    db.deliveries.findOne.mockResolvedValue(deliveryEntity());
    db.events.find.mockResolvedValue([
      { status: "delivered", occurredAt: at("2026-12-05T12:00:00Z") },
    ]);

    await addManualStatus(
      db.manager,
      USER,
      D1,
      "delivered",
      at("2026-12-05T12:00:00Z"),
    );

    expect(db.log[0]).toMatch(/FOR UPDATE/);
    expect(db.deliveries.update).toHaveBeenCalledWith(
      { id: D1 },
      { status: "delivered", statusAt: at("2026-12-05T12:00:00Z") },
    );
  });
});

describe("stopTracking", () => {
  it("dismisses the email events, deletes the manual ones and the delivery", async () => {
    const db = fakeDeliveryDb([
      [/FROM deliveries d/, [deliveryRow()]],
      [
        /FROM delivery_events e/,
        [
          { id: "e-email", source: "email" },
          { id: "e-manual", source: "manual" },
        ],
      ],
    ]);

    await stopTracking(db.manager, USER, D1);

    expect(db.events.update).toHaveBeenCalledTimes(1);
    expect(db.events.update).toHaveBeenCalledWith(
      { id: "e-email", userId: USER },
      { deliveryId: null, matchKind: null, dismissedAt: expect.any(Date) },
    );
    expect(db.events.delete).toHaveBeenCalledWith({
      deliveryId: D1,
      userId: USER,
      source: "manual",
    });
    expect(db.deliveries.delete).toHaveBeenCalledWith({ id: D1, userId: USER });
    // The delivery, then its events, then the writes (the lock order).
    const statements = db.statements();
    expect(statements[0]).toMatch(/FROM deliveries d[\s\S]*FOR UPDATE/);
    expect(statements[1]).toMatch(/FROM delivery_events e[\s\S]*FOR UPDATE/);
  });

  it("is a 404 for a delivery the user does not have", async () => {
    const db = fakeDeliveryDb();
    await expect(stopTracking(db.manager, USER, D1)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(writes(db)).toEqual([]);
  });
});

describe("linkEvent", () => {
  it("refuses another user's transaction before any delivery lock or write (INV-DELIVERY-004)", async () => {
    const db = fakeDeliveryDb([[/FROM transactions t/, []]]);
    db.events.findOne.mockResolvedValue(eventEntity({ deliveryId: null }));

    await expect(
      linkEvent(db.manager, USER, EVENT, OTHER_TX),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(writes(db)).toEqual([]);
    expect(db.statements().some((sql) => /FOR UPDATE/.test(sql))).toBe(false);
  });

  it("is a 404 for an event the user does not have", async () => {
    const db = fakeDeliveryDb();
    await expect(linkEvent(db.manager, USER, EVENT, TX)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(db.query).not.toHaveBeenCalled();
  });

  it("moves a matched event to another transaction and recomputes both deliveries", async () => {
    const db = fakeDeliveryDb([
      [/FROM transactions t/, [linkable({ id: OTHER_TX })]],
      [
        /FROM deliveries d/,
        [
          deliveryRow({ id: D1, transaction_id: TX }),
          deliveryRow({ id: D2, transaction_id: OTHER_TX }),
        ],
      ],
    ]);
    db.events.findOne.mockResolvedValue(eventEntity({ deliveryId: D1 }));
    db.deliveries.findOne.mockImplementation(async ({ where }) =>
      deliveryEntity({ id: where.id }),
    );
    db.events.find.mockImplementation(async ({ where }) =>
      where.deliveryId === D2
        ? [{ status: "delivered", occurredAt: at("2026-12-05T12:00:00Z") }]
        : [],
    );

    await expect(linkEvent(db.manager, USER, EVENT, OTHER_TX)).resolves.toBe(
      D2,
    );

    // Both deliveries locked in one statement, before the event's own lock.
    const lock = db.query.mock.calls.find(([sql]) =>
      /FROM deliveries d/.test(sql),
    );
    expect(lock?.[1]).toEqual([USER, OTHER_TX, [D1]]);
    expect(db.events.findOne).toHaveBeenLastCalledWith({
      where: { id: EVENT, userId: USER },
      lock: { mode: "pessimistic_write" },
    });
    expect(db.events.update).toHaveBeenCalledWith(
      { id: EVENT, userId: USER },
      { deliveryId: D2, matchKind: "manual", dismissedAt: null },
    );
    // The new delivery is recomputed, and the one it left (now empty) deleted.
    expect(db.deliveries.update).toHaveBeenCalledWith(
      { id: D2 },
      { status: "delivered", statusAt: at("2026-12-05T12:00:00Z") },
    );
    expect(db.deliveries.delete).toHaveBeenCalledWith({ id: D1 });
  });

  it("refuses when the event moved between the read and the lock", async () => {
    const db = fakeDeliveryDb([[/FROM transactions t/, [linkable()]]]);
    db.events.findOne
      .mockResolvedValueOnce(eventEntity({ deliveryId: null }))
      .mockResolvedValueOnce(eventEntity({ deliveryId: D2 }));

    await expect(linkEvent(db.manager, USER, EVENT, TX)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(writes(db)).toEqual([]);
  });

  it("leaves an event already on one of the transaction's deliveries where it is", async () => {
    const db = fakeDeliveryDb([
      [/FROM transactions t/, [linkable()]],
      [/FROM deliveries d/, [deliveryRow()]],
    ]);
    db.events.findOne.mockResolvedValue(eventEntity({ deliveryId: D1 }));

    await expect(linkEvent(db.manager, USER, EVENT, TX)).resolves.toBe(D1);
    expect(writes(db)).toEqual([]);
  });
});

describe("dismissEvent", () => {
  it("dismisses an unmatched event under its lock", async () => {
    const db = fakeDeliveryDb();
    db.events.findOne.mockResolvedValue(eventEntity({ deliveryId: null }));

    await dismissEvent(db.manager, USER, EVENT);

    expect(db.events.update).toHaveBeenCalledWith(
      { id: EVENT, userId: USER },
      { dismissedAt: expect.any(Date) },
    );
  });

  it("refuses an event that belongs to a delivery", async () => {
    const db = fakeDeliveryDb();
    db.events.findOne.mockResolvedValue(eventEntity({ deliveryId: D1 }));
    await expect(dismissEvent(db.manager, USER, EVENT)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(writes(db)).toEqual([]);
  });

  it("leaves an already dismissed event alone", async () => {
    const db = fakeDeliveryDb();
    db.events.findOne.mockResolvedValue(
      eventEntity({
        deliveryId: null,
        dismissedAt: at("2026-12-06T00:00:00Z"),
      }),
    );
    await dismissEvent(db.manager, USER, EVENT);
    expect(writes(db)).toEqual([]);
  });
});

describe("removeEvent (INV-DELIVERY-005)", () => {
  it("dismisses and detaches an email event, and moves the status back", async () => {
    const db = fakeDeliveryDb([[/FROM deliveries d/, [deliveryRow()]]]);
    db.events.findOne.mockResolvedValue(eventEntity());
    db.deliveries.findOne.mockResolvedValue(
      deliveryEntity({ status: "delivered" }),
    );
    db.events.find.mockResolvedValue([
      { status: "in_transit", occurredAt: at("2026-12-02T10:00:00Z") },
    ]);

    await removeEvent(db.manager, USER, EVENT);

    expect(db.events.update).toHaveBeenCalledWith(
      { id: EVENT, userId: USER },
      { deliveryId: null, matchKind: null, dismissedAt: expect.any(Date) },
    );
    expect(db.events.delete).not.toHaveBeenCalled();
    expect(db.deliveries.update).toHaveBeenCalledWith(
      { id: D1 },
      { status: "in_transit", statusAt: at("2026-12-02T10:00:00Z") },
    );
  });

  it("deletes a manual event, and the delivery it emptied", async () => {
    const db = fakeDeliveryDb([[/FROM deliveries d/, [deliveryRow()]]]);
    db.events.findOne.mockResolvedValue(
      eventEntity({ source: "manual", emailReceiptId: null }),
    );
    db.deliveries.findOne.mockResolvedValue(deliveryEntity());

    await removeEvent(db.manager, USER, EVENT);

    expect(db.events.delete).toHaveBeenCalledWith({ id: EVENT, userId: USER });
    expect(db.deliveries.delete).toHaveBeenCalledWith({ id: D1 });
  });

  it("locks the delivery before the event", async () => {
    const db = fakeDeliveryDb([[/FROM deliveries d/, [deliveryRow()]]]);
    db.events.findOne.mockResolvedValue(eventEntity());
    db.deliveries.findOne.mockResolvedValue(deliveryEntity());

    await removeEvent(db.manager, USER, EVENT);

    const lockDelivery = db.log.findIndex((entry) => /FOR UPDATE/.test(entry));
    const findEvents = db.log
      .map((entry, i) => (entry === "DeliveryEvent.findOne" ? i : -1))
      .filter((i) => i >= 0);
    expect(findEvents).toHaveLength(2);
    expect(lockDelivery).toBeGreaterThan(findEvents[0]);
    expect(lockDelivery).toBeLessThan(findEvents[1]);
  });

  it("dismisses an unmatched event", async () => {
    const db = fakeDeliveryDb();
    db.events.findOne.mockResolvedValue(eventEntity({ deliveryId: null }));
    await removeEvent(db.manager, USER, EVENT);
    expect(db.events.update).toHaveBeenCalledWith(
      { id: EVENT, userId: USER },
      { dismissedAt: expect.any(Date) },
    );
  });

  it("refuses when the event left its delivery between the read and the lock", async () => {
    const db = fakeDeliveryDb([[/FROM deliveries d/, [deliveryRow()]]]);
    db.events.findOne
      .mockResolvedValueOnce(eventEntity())
      .mockResolvedValueOnce(eventEntity({ deliveryId: null }));
    await expect(removeEvent(db.manager, USER, EVENT)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(writes(db)).toEqual([]);
  });

  it("is a 404 for an event the user does not have", async () => {
    const db = fakeDeliveryDb();
    await expect(removeEvent(db.manager, USER, EVENT)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
