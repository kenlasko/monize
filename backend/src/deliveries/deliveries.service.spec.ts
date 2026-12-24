import { BadRequestException } from "@nestjs/common";
import type { DataSource } from "typeorm";
import {
  fakeDeliveryDb,
  isWrite,
  TARGET_LOCKED,
  type FakeDeliveryDb,
  type QueryAnswer,
} from "../test-helpers/delivery-testing";
import { DeliveriesService } from "./deliveries.service";
import { FINISHED_STATUSES } from "./delivery-status";
import { DeliveryEvent } from "./entities/delivery-event.entity";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

const USER = "11111111-1111-4111-8111-111111111111";
const TX = "22222222-2222-4222-8222-222222222222";
const D1 = "33333333-3333-4333-8333-333333333333";
const EVENT = "55555555-5555-4555-8555-555555555555";
const EMAIL = "77777777-7777-4777-8777-777777777777";

const at = (iso: string) => new Date(iso);

const emailRow = (over: Record<string, unknown> = {}) => ({
  id: EMAIL,
  from_address: "orders@shop.example.com",
  from_domain: "shop.example.com",
  subject: "Your order ABCD1234 has shipped",
  body_text: "Order ABCD1234 is on its way",
  original_sent_at: null,
  received_at: at("2026-12-02T10:00:00Z"),
  transaction_id: null,
  delivery_scanned_at: null,
  ...over,
});

/** A candidate row whose Ref # the email names (strategy 3). */
const candidateRow = {
  id: TX,
  transaction_date: "2026-11-30",
  reference_number: "ABCD1234",
  payee_id: null,
  payee_website: null,
  delivery_statuses: [],
};

function setup(answers: ReadonlyArray<readonly [RegExp, QueryAnswer]>) {
  const db = fakeDeliveryDb(answers);
  const transaction = jest.fn((fn: (m: unknown) => unknown) => fn(db.manager));
  const service = new DeliveriesService({
    transaction,
  } as unknown as DataSource);
  return { db, service, transaction };
}

const writes = (db: FakeDeliveryDb) => db.log.filter(isWrite);

function eventEntity(over: Partial<DeliveryEvent> = {}): DeliveryEvent {
  return {
    id: EVENT,
    userId: USER,
    deliveryId: null,
    emailReceiptId: EMAIL,
    status: "in_transit",
    occurredAt: at("2026-12-02T10:00:00Z"),
    source: "email",
    detectedBy: "rules",
    matchKind: null,
    trackingNumber: null,
    carrier: null,
    dismissedAt: null,
    createdAt: at("2026-12-02T10:00:01Z"),
    ...over,
  };
}

describe("DeliveriesService.recordEmailEvent", () => {
  const read = {
    status: "in_transit" as const,
    trackingNumber: null,
    detectedBy: "rules" as const,
  };

  it("does nothing to an email already scanned, so a second pass is a no-op", async () => {
    const { db, service } = setup([
      [
        /FROM email_receipts r/,
        [emailRow({ delivery_scanned_at: at("2026-12-02T11:00:00Z") })],
      ],
    ]);

    await expect(service.recordEmailEvent(USER, EMAIL, read)).resolves.toEqual({
      kind: "already_scanned",
    });
    expect(writes(db)).toEqual([]);
  });

  it("answers missing for an email the user does not have", async () => {
    const { db, service } = setup([]);
    await expect(service.recordEmailEvent(USER, EMAIL, read)).resolves.toEqual({
      kind: "missing",
    });
    expect(writes(db)).toEqual([]);
  });

  it("marks an email no status was read from scanned under the email's lock alone", async () => {
    const { db, service, transaction } = setup([
      [/FROM email_receipts r/, [emailRow()]],
    ]);

    await expect(service.recordScanned(USER, EMAIL)).resolves.toEqual({
      kind: "scanned",
      eventId: null,
      transactionId: null,
      deliveryId: null,
      matchKind: null,
    });
    expect(transaction).toHaveBeenCalledTimes(1);
    const [read, locked, ...rest] = db.statements();
    expect(read).not.toMatch(/FOR UPDATE/);
    expect(locked).toMatch(/FROM email_receipts r[\s\S]*FOR UPDATE/);
    expect(
      rest.some((sql) => /FROM transactions|FROM deliveries/.test(sql)),
    ).toBe(false);
    expect(writes(db)).toEqual([
      expect.stringMatching(
        /^sql:UPDATE email_receipts SET delivery_scanned_at/,
      ),
    ]);
  });

  it("records the event, matches it by Ref #, places it and marks the email, in ONE transaction", async () => {
    const { db, service, transaction } = setup([
      TARGET_LOCKED,
      [/FROM email_receipts r/, [emailRow()]],
      [/INSERT INTO delivery_events/, [{ id: EVENT }]],
      [/FROM transactions t/, [candidateRow]],
      [/INSERT INTO deliveries/, [{ id: D1 }]],
    ]);
    db.deliveries.findOne.mockResolvedValue({
      id: D1,
      status: "in_transit",
      statusAt: at("2026-12-02T10:00:00Z"),
    });
    db.events.find.mockResolvedValue([
      { status: "in_transit", occurredAt: at("2026-12-02T10:00:00Z") },
    ]);

    await expect(service.recordEmailEvent(USER, EMAIL, read)).resolves.toEqual({
      kind: "scanned",
      eventId: EVENT,
      transactionId: TX,
      deliveryId: D1,
      matchKind: "reference",
    });
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(db.events.update).toHaveBeenCalledWith(
      { id: EVENT, userId: USER },
      { deliveryId: D1, matchKind: "reference", dismissedAt: null },
    );
    const statements = db.statements();
    expect(statements[statements.length - 1]).toMatch(
      /UPDATE email_receipts SET delivery_scanned_at/,
    );
    // The lock order: the transaction, its deliveries, the email, the event.
    const position = (pattern: RegExp) =>
      statements.findIndex((sql) => pattern.test(sql));
    const order = [
      position(/FOR KEY SHARE OF t/),
      position(/FROM deliveries d[\s\S]*FOR UPDATE/),
      position(/FROM email_receipts r[\s\S]*FOR UPDATE/),
      position(/INSERT INTO delivery_events/),
    ];
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(
      statements
        .slice(0, position(/FOR KEY SHARE OF t/))
        .some((sql) => /FOR UPDATE/.test(sql)),
    ).toBe(false);
  });

  it.each([
    ["is gone (a delete committed first)", []],
    ["may no longer be named for an email", [{ linkable: false }]],
  ])(
    "leaves the event unmatched, and the email scanned, when the matched transaction %s",
    async (_case, lockAnswer) => {
      const { db, service } = setup([
        [/FOR KEY SHARE OF t/, lockAnswer],
        [/FROM email_receipts r/, [emailRow()]],
        [/INSERT INTO delivery_events/, [{ id: EVENT }]],
        [/FROM transactions t/, [candidateRow]],
      ]);

      await expect(
        service.recordEmailEvent(USER, EMAIL, read),
      ).resolves.toEqual({
        kind: "scanned",
        eventId: EVENT,
        transactionId: null,
        deliveryId: null,
        matchKind: null,
      });
      expect(
        db
          .statements()
          .some((sql) => /FROM deliveries d[\s\S]*FOR UPDATE/.test(sql)),
      ).toBe(false);
      expect(db.events.update).not.toHaveBeenCalled();
      expect(
        db
          .statements()
          .some((sql) =>
            /UPDATE email_receipts SET delivery_scanned_at/.test(sql),
          ),
      ).toBe(true);
    },
  );

  it("leaves the event unmatched when the receipt link moved between the match and the email's lock", async () => {
    let reads = 0;
    const { db, service } = setup([
      TARGET_LOCKED,
      [
        /FROM email_receipts r/,
        () => {
          reads++;
          return [
            emailRow({
              subject: "Shipped",
              body_text: "",
              transaction_id: reads === 1 ? TX : null,
            }),
          ];
        },
      ],
      [/INSERT INTO delivery_events/, [{ id: EVENT }]],
    ]);

    await expect(service.recordEmailEvent(USER, EMAIL, read)).resolves.toEqual({
      kind: "scanned",
      eventId: EVENT,
      transactionId: null,
      deliveryId: null,
      matchKind: null,
    });
    expect(reads).toBe(2);
    expect(db.events.update).not.toHaveBeenCalled();
  });

  it("answers already_scanned when a concurrent pass marked the email while the target was being locked", async () => {
    let reads = 0;
    const { db, service } = setup([
      TARGET_LOCKED,
      [
        /FROM email_receipts r/,
        () => {
          reads++;
          return [
            emailRow({
              delivery_scanned_at:
                reads === 1 ? null : at("2026-12-02T11:00:00Z"),
            }),
          ];
        },
      ],
      [/FROM transactions t/, [candidateRow]],
    ]);

    await expect(service.recordEmailEvent(USER, EMAIL, read)).resolves.toEqual({
      kind: "already_scanned",
    });
    expect(writes(db)).toEqual([]);
  });

  it("leaves an event no transaction was found for unmatched, and still marks the email", async () => {
    const { db, service } = setup([
      [
        /FROM email_receipts r/,
        [emailRow({ subject: "Shipped", body_text: "" })],
      ],
      [/INSERT INTO delivery_events/, [{ id: EVENT }]],
    ]);

    await expect(service.recordEmailEvent(USER, EMAIL, read)).resolves.toEqual({
      kind: "scanned",
      eventId: EVENT,
      transactionId: null,
      deliveryId: null,
      matchKind: null,
    });
    expect(db.events.update).not.toHaveBeenCalled();
    expect(
      db.statements().some((sql) => /UPDATE email_receipts/.test(sql)),
    ).toBe(true);
  });

  it("does not place again an event the email already had", async () => {
    const { db, service } = setup([
      TARGET_LOCKED,
      [/FROM email_receipts r/, [emailRow()]],
      [/INSERT INTO delivery_events/, []],
      [/FROM transactions t/, [candidateRow]],
    ]);

    const outcome = await service.recordEmailEvent(USER, EMAIL, read);

    expect(outcome).toMatchObject({ kind: "scanned", eventId: null });
    expect(db.events.update).not.toHaveBeenCalled();
    expect(
      db.statements().some((sql) => /INSERT INTO deliveries/.test(sql)),
    ).toBe(false);
  });
});

describe("DeliveriesService.matchInputFor", () => {
  it("reads the matcher's input without a lock or a write", async () => {
    const { db, service } = setup([
      [/FROM email_receipts r/, [emailRow()]],
      [/FROM transactions t/, [candidateRow]],
      [
        /FROM email_receipt_parsers/,
        [{ payee_id: "payee-1", domain: "shop.example.com" }],
      ],
    ]);

    const input = await service.matchInputFor(USER, EMAIL, {
      status: "in_transit",
      trackingNumber: null,
    });

    expect(input?.candidates.map((c) => c.id)).toEqual([TX]);
    expect(input?.profilePayeeDomains).toEqual([
      { payeeId: "payee-1", domain: "shop.example.com" },
    ]);
    expect(input?.event.isCarrier).toBe(false);
    expect(db.statements().some((sql) => /FOR UPDATE/.test(sql))).toBe(false);
    expect(writes(db)).toEqual([]);
  });

  it("answers null for an email the user does not have", async () => {
    const { service } = setup([]);
    await expect(
      service.matchInputFor(USER, EMAIL, {
        status: "in_transit",
        trackingNumber: null,
      }),
    ).resolves.toBeNull();
  });
});

describe("DeliveriesService.rematchUnmatched", () => {
  const NOW = at("2026-12-10T00:00:00Z");

  it("selects only unmatched, undismissed, recent events (INV-DELIVERY-005)", async () => {
    const { db, service } = setup([]);

    await expect(service.rematchUnmatched(USER, { now: NOW })).resolves.toEqual(
      { examined: 0, matched: 0 },
    );

    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain("e.delivery_id IS NULL");
    expect(sql).toContain("e.dismissed_at IS NULL");
    expect(params).toEqual([USER, at("2026-10-26T00:00:00Z"), 200]);
  });

  it("narrows a write's rematch to the events its transactions' dates can match, still within the last 45 days", async () => {
    const { db, service } = setup([]);

    await service.rematchUnmatched(USER, {
      now: NOW,
      transactionDates: ["2026-12-01", "2026-11-20", "2026-12-01"],
    });

    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain("e.occurred_at >= $2");
    expect(sql).toContain("unnest($4::timestamptz[], $5::timestamptz[])");
    // [date - 3 days, date + 120 days] by UTC day (the end exclusive at the
    // next midnight), the two dates' windows merged into one.
    expect(params).toEqual([
      USER,
      at("2026-10-26T00:00:00Z"),
      200,
      [at("2026-11-17T00:00:00Z")],
      [at("2027-04-01T00:00:00Z")],
    ]);
  });

  it("selects nothing for a write that named no date", async () => {
    const { db, service } = setup([]);

    await expect(
      service.rematchUnmatched(USER, { now: NOW, transactionDates: [] }),
    ).resolves.toEqual({ examined: 0, matched: 0 });
    expect(db.query).not.toHaveBeenCalled();
  });

  it("reads the receipt profile domains once for the run, not once per event", async () => {
    const { db, service } = setup([
      [
        /SELECT e\.id\s+FROM delivery_events e/,
        [{ id: EVENT }, { id: "66666666-6666-4666-8666-666666666666" }],
      ],
      [
        /FROM delivery_events e\s+JOIN email_receipts r/,
        [
          {
            ...emailRow({ subject: "Shipped", body_text: "" }),
            event_id: EVENT,
            status: "in_transit",
            tracking_number: null,
          },
        ],
      ],
      [/FROM email_receipt_parsers/, []],
    ]);

    await expect(service.rematchUnmatched(USER, { now: NOW })).resolves.toEqual(
      { examined: 2, matched: 0 },
    );
    expect(
      db.statements().filter((sql) => /FROM email_receipt_parsers/.test(sql)),
    ).toHaveLength(1);
  });

  it("places each match in its own transaction, re-checked under the event's lock", async () => {
    const { db, service, transaction } = setup([
      [/SELECT e\.id\s+FROM delivery_events e/, [{ id: EVENT }]],
      [
        /FROM delivery_events e\s+JOIN email_receipts r/,
        [
          {
            ...emailRow(),
            event_id: EVENT,
            status: "in_transit",
            tracking_number: null,
          },
        ],
      ],
      TARGET_LOCKED,
      [/FROM transactions t/, [candidateRow]],
      [/INSERT INTO deliveries/, [{ id: D1 }]],
    ]);
    db.events.findOne.mockResolvedValue(eventEntity());

    await expect(service.rematchUnmatched(USER, { now: NOW })).resolves.toEqual(
      { examined: 1, matched: 1 },
    );
    expect(transaction).toHaveBeenCalledTimes(2);
    expect(db.events.findOne).toHaveBeenCalledWith({
      where: { id: EVENT, userId: USER },
      lock: { mode: "pessimistic_write" },
    });
    expect(db.events.update).toHaveBeenCalledWith(
      { id: EVENT, userId: USER },
      { deliveryId: D1, matchKind: "reference", dismissedAt: null },
    );
  });

  it("does not attach an event dismissed while it was being matched", async () => {
    const { db, service } = setup([
      [/SELECT e\.id\s+FROM delivery_events e/, [{ id: EVENT }]],
      [
        /FROM delivery_events e\s+JOIN email_receipts r/,
        [
          {
            ...emailRow(),
            event_id: EVENT,
            status: "in_transit",
            tracking_number: null,
          },
        ],
      ],
      TARGET_LOCKED,
      [/FROM transactions t/, [candidateRow]],
    ]);
    db.events.findOne.mockResolvedValue(
      eventEntity({ dismissedAt: at("2026-12-09T00:00:00Z") }),
    );

    await expect(service.rematchUnmatched(USER, { now: NOW })).resolves.toEqual(
      { examined: 1, matched: 0 },
    );
    expect(writes(db)).toEqual([]);
  });

  it("does not attach an event to a transaction that may no longer be named for an email", async () => {
    const { db, service } = setup([
      [/SELECT e\.id\s+FROM delivery_events e/, [{ id: EVENT }]],
      [
        /FROM delivery_events e\s+JOIN email_receipts r/,
        [
          {
            ...emailRow(),
            event_id: EVENT,
            status: "in_transit",
            tracking_number: null,
          },
        ],
      ],
      [/FOR KEY SHARE OF t/, [{ linkable: false }]],
      [/FROM transactions t/, [candidateRow]],
    ]);

    await expect(service.rematchUnmatched(USER, { now: NOW })).resolves.toEqual(
      { examined: 1, matched: 0 },
    );
    expect(db.events.findOne).not.toHaveBeenCalled();
    expect(writes(db)).toEqual([]);
  });

  it("logs a failure on one event and goes on to the next", async () => {
    let reads = 0;
    const { db, service } = setup([
      [
        /SELECT e\.id\s+FROM delivery_events e/,
        [{ id: "broken" }, { id: EVENT }],
      ],
      [
        /FROM delivery_events e\s+JOIN email_receipts r/,
        () => {
          reads++;
          if (reads === 1) throw new Error("boom");
          return [];
        },
      ],
    ]);

    await expect(service.rematchUnmatched(USER, { now: NOW })).resolves.toEqual(
      { examined: 2, matched: 0 },
    );
    expect(reads).toBe(2);
    expect(writes(db)).toEqual([]);
  });
});

describe("DeliveriesService manual inputs", () => {
  it("refuses a tracking number that is not one before opening a transaction", async () => {
    const { service, transaction } = setup([]);
    await expect(
      service.start(USER, {
        transactionId: TX,
        status: "in_transit",
        trackingNumber: "abc",
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(transaction).not.toHaveBeenCalled();
  });

  it("refuses a status dated in the future", async () => {
    const { service, transaction } = setup([]);
    await expect(
      service.addEvent(USER, D1, {
        status: "delivered",
        occurredAt: new Date(Date.now() + 3 * 24 * 3600 * 1000).toISOString(),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(transaction).not.toHaveBeenCalled();
  });

  it("normalizes the tracking number, clears a blank carrier, and answers the delivery", async () => {
    const { db, service } = setup([
      TARGET_LOCKED,
      [
        /FROM deliveries d\s+WHERE d\.user_id/,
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
      [
        /FROM deliveries d\s+JOIN transactions t/,
        [
          {
            id: D1,
            transaction_id: TX,
            tracking_number: "1Z999AA10123456784",
            carrier: null,
            status: "in_transit",
            status_at: at("2026-12-02T10:00:00Z"),
            created_at: at("2026-12-01T10:00:00Z"),
            updated_at: at("2026-12-03T10:00:00Z"),
            last_event_at: at("2026-12-02T10:00:00Z"),
            transaction_date: "2026-11-30",
            payee_name: "Shop",
            amount: "-25.5",
            currency_code: "CAD",
            account_id: "acc-1",
            account_name: "Chequing",
          },
        ],
      ],
    ]);
    db.deliveries.findOne.mockResolvedValue({ id: D1, transactionId: TX });

    const view = await service.update(USER, D1, {
      trackingNumber: "1z 999 aa1 0123 4567 84",
      carrier: "  ",
    });

    expect(db.deliveries.update).toHaveBeenCalledWith(
      { id: D1, userId: USER },
      { trackingNumber: "1Z999AA10123456784", carrier: null },
    );
    expect(view).toMatchObject({
      id: D1,
      trackingNumber: "1Z999AA10123456784",
      transaction: {
        amount: -25.5,
        payeeName: "Shop",
        accountName: "Chequing",
      },
      events: [],
    });
  });
});

describe("DeliveriesService reads", () => {
  it("defaults the list to the active deliveries", async () => {
    const { db, service } = setup([]);
    await expect(service.list(USER)).resolves.toEqual([]);
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain("NOT (d.status = ANY($3::varchar[]))");
    expect(params[2]).toEqual([...FINISHED_STATUSES]);
  });

  it("reads one transaction's deliveries", async () => {
    const { db, service } = setup([]);
    await service.forTransaction(USER, TX);
    expect(db.query.mock.calls[0][1]).toContain(TX);
  });

  it("reads the unmatched list", async () => {
    const { service } = setup([]);
    await expect(service.unmatched(USER)).resolves.toEqual([]);
  });
});

describe("DeliveriesService.reopenForRescan", () => {
  it("reopens the email in ONE transaction under its row lock", async () => {
    const { db, service, transaction } = setup([
      [/FROM email_receipts r/, [{ status: "no_parser" }]],
      [/FROM delivery_events e/, []],
    ]);
    await expect(service.reopenForRescan(USER, EMAIL)).resolves.toBe(
      "reopened",
    );
    expect(transaction).toHaveBeenCalledTimes(1);
    const statements = db.statements();
    expect(statements[0]).toMatch(/FROM email_receipts r[\s\S]*FOR UPDATE/);
    expect(statements[statements.length - 1]).toMatch(
      /UPDATE email_receipts SET delivery_scanned_at = NULL/,
    );
  });
});
