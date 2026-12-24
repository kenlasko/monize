import {
  fakeDeliveryDb,
  isWrite,
  TARGET_LOCKED,
} from "../test-helpers/delivery-testing";
import {
  carryHeldDeliveries,
  holdDeliveriesOf,
  type HeldDeliveries,
} from "./delivery-carry-over";

const USER = "11111111-1111-4111-8111-111111111111";
const OLD_TX = "22222222-2222-4222-8222-222222222222";
const NEW_TX = "66666666-6666-4666-8666-666666666666";
const D1 = "33333333-3333-4333-8333-333333333333";
const D2 = "44444444-4444-4444-8444-444444444444";

const at = (iso: string) => new Date(iso);

const deliveryRow = (over: Record<string, unknown> = {}) => ({
  id: D1,
  transaction_id: OLD_TX,
  tracking_number: "1Z999AA10123456784",
  carrier: "UPS",
  status: "delivered",
  status_at: "2026-12-04T15:00:00Z",
  created_at: "2026-12-01T10:00:00Z",
  ...over,
});

const eventRow = (over: Record<string, unknown> = {}) => ({
  id: "ev-1",
  delivery_id: D1,
  email_receipt_id: "email-1",
  status: "in_transit",
  occurred_at: "2026-12-02T10:00:00Z",
  source: "email",
  detected_by: "rules",
  match_kind: "reference",
  tracking_number: "1Z999AA10123456784",
  carrier: "UPS",
  dismissed_at: null,
  created_at: "2026-12-02T10:00:01Z",
  ...over,
});

const held = (over: Partial<HeldDeliveries["deliveries"][number]> = {}) => ({
  deliveries: [
    {
      id: D1,
      trackingNumber: "1Z999AA10123456784",
      carrier: "UPS",
      createdAt: at("2026-12-01T10:00:00Z"),
      events: [
        {
          id: "ev-1",
          emailReceiptId: "email-1",
          status: "in_transit" as const,
          occurredAt: at("2026-12-02T10:00:00Z"),
          source: "email",
          detectedBy: "rules",
          matchKind: "reference",
          trackingNumber: "1Z999AA10123456784",
          carrier: "UPS",
          dismissedAt: null,
          createdAt: at("2026-12-02T10:00:01Z"),
        },
        {
          id: "ev-2",
          emailReceiptId: null,
          status: "delivered" as const,
          occurredAt: at("2026-12-04T15:00:00Z"),
          source: "manual",
          detectedBy: "manual",
          matchKind: "manual",
          trackingNumber: null,
          carrier: null,
          dismissedAt: null,
          createdAt: at("2026-12-04T15:00:01Z"),
        },
      ],
      ...over,
    },
  ],
});

describe("holdDeliveriesOf", () => {
  it("locks the replaced row's deliveries, then their events, and reads them whole", async () => {
    const db = fakeDeliveryDb([
      TARGET_LOCKED,
      [/FROM deliveries d/, [deliveryRow()]],
      [
        /FROM delivery_events e/,
        [
          eventRow(),
          eventRow({
            id: "ev-2",
            email_receipt_id: null,
            status: "delivered",
            source: "manual",
            detected_by: "manual",
            match_kind: "manual",
            tracking_number: null,
            carrier: null,
            occurred_at: "2026-12-04T15:00:00Z",
            created_at: "2026-12-04T15:00:01Z",
          }),
        ],
      ],
    ]);

    await expect(holdDeliveriesOf(db.manager, USER, OLD_TX)).resolves.toEqual(
      held(),
    );

    const statements = db.statements();
    expect(statements[0]).toMatch(/FOR KEY SHARE OF t/);
    expect(statements[1]).toMatch(/FROM deliveries d[\s\S]*FOR UPDATE/);
    expect(statements[2]).toMatch(
      /FROM delivery_events e[\s\S]*ORDER BY e\.id\s+FOR UPDATE/,
    );
    expect(db.query.mock.calls[2][1]).toEqual([[D1], USER]);
    expect(db.log.filter(isWrite)).toEqual([]);
  });

  it("holds nothing, and reads no event, for a row without deliveries", async () => {
    const db = fakeDeliveryDb([TARGET_LOCKED]);
    await expect(holdDeliveriesOf(db.manager, USER, OLD_TX)).resolves.toEqual({
      deliveries: [],
    });
    expect(db.statements()).toHaveLength(2);
  });
});

describe("carryHeldDeliveries", () => {
  const recomputes = (db: ReturnType<typeof fakeDeliveryDb>) => {
    db.deliveries.findOne.mockImplementation(async ({ where }) => ({
      id: where.id,
      status: "delivered",
      statusAt: at("2026-12-04T15:00:00Z"),
    }));
    db.events.find.mockResolvedValue([
      { status: "in_transit", occurredAt: at("2026-12-02T10:00:00Z") },
      { status: "delivered", occurredAt: at("2026-12-04T15:00:00Z") },
    ]);
  };

  it("writes each delivery back on the new row with its id, its state from its events, and its events", async () => {
    const db = fakeDeliveryDb([TARGET_LOCKED]);
    recomputes(db);

    await carryHeldDeliveries(db.manager, USER, held(), NEW_TX);

    const statements = db.statements();
    expect(statements[0]).toMatch(/FOR KEY SHARE OF t/);
    expect(db.query.mock.calls[0][1]).toEqual([NEW_TX, USER]);
    const lock = statements.findIndex((sql) =>
      /FROM deliveries d[\s\S]*FOR UPDATE/.test(sql),
    );
    const insert = statements.findIndex((sql) =>
      /INSERT INTO deliveries/.test(sql),
    );
    expect(lock).toBeGreaterThan(0);
    expect(insert).toBeGreaterThan(lock);
    const delivery = db.query.mock.calls.find(([sql]) =>
      /INSERT INTO deliveries/.test(sql),
    );
    expect(delivery?.[1]).toEqual([
      D1,
      USER,
      NEW_TX,
      "1Z999AA10123456784",
      "UPS",
      "delivered",
      at("2026-12-04T15:00:00Z"),
      at("2026-12-01T10:00:00Z"),
    ]);
    const events = db.query.mock.calls.filter(([sql]) =>
      /INSERT INTO delivery_events/.test(sql),
    );
    expect(
      events.map(([, params]) => [params[0], params[2], params[8]]),
    ).toEqual([
      ["ev-1", D1, "reference"],
      ["ev-2", D1, "manual"],
    ]);
    expect(db.deliveries.findOne).toHaveBeenCalledWith({
      where: { id: D1 },
      lock: { mode: "pessimistic_write" },
    });
  });

  it("writes an order picked up at the counter back as collected, its events as they were read", async () => {
    const db = fakeDeliveryDb([TARGET_LOCKED]);
    recomputes(db);
    const [ready, handedOver] = held().deliveries[0].events;

    await carryHeldDeliveries(
      db.manager,
      USER,
      held({
        events: [
          { ...ready, status: "ready_for_pickup" },
          { ...handedOver, status: "picked_up" },
        ],
      }),
      NEW_TX,
    );

    const params = (pattern: RegExp) =>
      db.query.mock.calls
        .filter(([sql]) => pattern.test(sql))
        .map(([, values]) => values);
    expect(params(/INSERT INTO deliveries/)[0].slice(5, 7)).toEqual([
      "collected",
      handedOver.occurredAt,
    ]);
    expect(
      params(/INSERT INTO delivery_events/).map((values) => values[4]),
    ).toEqual(["ready_for_pickup", "picked_up"]);
  });

  it("joins a delivery the new row already tracks under the same number, adopting its carrier, and recomputes it", async () => {
    const db = fakeDeliveryDb([
      TARGET_LOCKED,
      [
        /FROM deliveries d/,
        [deliveryRow({ id: D2, transaction_id: NEW_TX, carrier: null })],
      ],
    ]);
    recomputes(db);

    await carryHeldDeliveries(db.manager, USER, held(), NEW_TX);

    const statements = db.statements();
    expect(statements.some((sql) => /INSERT INTO deliveries/.test(sql))).toBe(
      false,
    );
    const carrier = db.query.mock.calls.find(([sql]) =>
      /UPDATE deliveries SET carrier/.test(sql),
    );
    expect(carrier?.[1]).toEqual(["UPS", D2, USER]);
    const events = db.query.mock.calls.filter(([sql]) =>
      /INSERT INTO delivery_events/.test(sql),
    );
    expect(events.map(([, params]) => params[2])).toEqual([D2, D2]);
    expect(db.deliveries.findOne).toHaveBeenCalledWith({
      where: { id: D2 },
      lock: { mode: "pessimistic_write" },
    });
  });

  it("treats two deliveries without a tracking number as the same one (NULLS NOT DISTINCT)", async () => {
    const db = fakeDeliveryDb([
      TARGET_LOCKED,
      [
        /FROM deliveries d/,
        [
          deliveryRow({
            id: D2,
            transaction_id: NEW_TX,
            tracking_number: null,
          }),
        ],
      ],
    ]);
    recomputes(db);

    await carryHeldDeliveries(
      db.manager,
      USER,
      held({ trackingNumber: null }),
      NEW_TX,
    );

    expect(
      db.statements().some((sql) => /INSERT INTO deliveries/.test(sql)),
    ).toBe(false);
    expect(
      db.statements().some((sql) => /UPDATE deliveries SET carrier/.test(sql)),
    ).toBe(false);
  });

  it("puts the email events back on the unmatched list when the new row may not be named for an email", async () => {
    const db = fakeDeliveryDb([[/FOR KEY SHARE OF t/, [{ linkable: false }]]]);

    await carryHeldDeliveries(db.manager, USER, held(), NEW_TX);

    const writes = db.query.mock.calls.filter(([sql]) =>
      /^\s*INSERT/.test(sql),
    );
    expect(writes).toHaveLength(1);
    const [sql, params] = writes[0];
    expect(sql).toMatch(/INSERT INTO delivery_events/);
    // No delivery and no match kind: unmatched, for a person to link.
    expect([params[0], params[2], params[8]]).toEqual(["ev-1", null, null]);
    expect(
      db.statements().some((s) => /FROM deliveries d[\s\S]*FOR UPDATE/.test(s)),
    ).toBe(false);
  });

  it("writes nothing when nothing was held", async () => {
    const db = fakeDeliveryDb([TARGET_LOCKED]);
    await carryHeldDeliveries(db.manager, USER, { deliveries: [] }, NEW_TX);
    expect(db.query).not.toHaveBeenCalled();
  });
});
