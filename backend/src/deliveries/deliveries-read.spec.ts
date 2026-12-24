import { fakeDeliveryDb } from "../test-helpers/delivery-testing";
import { readDeliveries, readUnmatched } from "./deliveries-read";
import { FINISHED_STATUSES } from "./delivery-status";

const USER = "11111111-1111-4111-8111-111111111111";
const TX = "22222222-2222-4222-8222-222222222222";
const TX2 = "66666666-6666-4666-8666-666666666666";
const D1 = "33333333-3333-4333-8333-333333333333";
const D2 = "44444444-4444-4444-8444-444444444444";

const at = (iso: string) => new Date(iso);
const NOW = at("2026-12-10T00:00:00Z");

const deliveryRow = (over: Record<string, unknown> = {}) => ({
  id: D1,
  transaction_id: TX,
  tracking_number: null,
  carrier: null,
  status: "in_transit",
  status_at: at("2026-12-02T10:00:00Z"),
  created_at: at("2026-12-01T10:00:00Z"),
  updated_at: at("2026-12-02T10:00:00Z"),
  last_event_at: at("2026-12-02T10:00:00Z"),
  transaction_date: "2026-11-30",
  payee_name: null,
  amount: "-12.5",
  currency_code: "USD",
  account_id: "acc-1",
  account_name: "Chequing",
  ...over,
});

const eventRow = (over: Record<string, unknown> = {}) => ({
  id: "e1",
  delivery_id: D1,
  status: "in_transit",
  occurred_at: at("2026-12-02T10:00:00Z"),
  source: "email",
  detected_by: "rules",
  match_kind: "reference",
  tracking_number: null,
  carrier: null,
  email_receipt_id: null,
  created_at: at("2026-12-02T10:00:01Z"),
  ...over,
});

describe("readDeliveries", () => {
  it("answers each delivery with its transaction and its events, oldest first", async () => {
    const db = fakeDeliveryDb([
      [
        /FROM deliveries d/,
        [
          deliveryRow(),
          deliveryRow({
            id: D2,
            status: "delivered",
            last_event_at: at("2026-10-01T00:00:00Z"),
          }),
        ],
      ],
      [
        /FROM delivery_events e/,
        [
          eventRow({ id: "e0", status: "order_received" }),
          eventRow({ id: "e1" }),
          eventRow({ id: "e2", delivery_id: D2, email_receipt_id: "m1" }),
        ],
      ],
    ]);

    const views = await readDeliveries(
      db.manager,
      USER,
      { kind: "state", state: "all" },
      NOW,
    );

    expect(views.map((v) => [v.id, v.events.map((e) => e.id)])).toEqual([
      [D1, ["e0", "e1"]],
      [D2, ["e2"]],
    ]);
    expect(views[0]).toMatchObject({
      stale: false,
      lastEventAt: "2026-12-02T10:00:00.000Z",
      transaction: {
        id: TX,
        transactionDate: "2026-11-30",
        payeeName: null,
        amount: -12.5,
        currencyCode: "USD",
        accountName: "Chequing",
      },
    });
    // A delivered package is never stale; an event whose email was deleted has no email id.
    expect(views[1].stale).toBe(false);
    expect(views[0].events[1].emailReceiptId).toBeNull();
    expect(views[1].events[0].emailReceiptId).toBe("m1");
  });

  it("answers each event with what it counts as on its own delivery", async () => {
    const db = fakeDeliveryDb([
      [
        /FROM deliveries d/,
        [
          deliveryRow({ status: "collected" }),
          deliveryRow({ id: D2, status: "picked_up" }),
        ],
      ],
      [
        /FROM delivery_events e/,
        [
          eventRow({
            id: "e0",
            status: "ready_for_pickup",
            occurred_at: at("2026-12-02T10:00:00Z"),
          }),
          eventRow({
            id: "e1",
            delivery_id: D2,
            status: "picked_up",
            occurred_at: at("2026-12-03T10:00:00Z"),
          }),
          eventRow({
            id: "e2",
            status: "picked_up",
            occurred_at: at("2026-12-04T10:00:00Z"),
          }),
        ],
      ],
    ]);

    const views = await readDeliveries(
      db.manager,
      USER,
      { kind: "state", state: "all" },
      NOW,
    );

    expect(
      views.map((view) => view.events.map((e) => [e.id, e.status])),
    ).toEqual([
      [
        ["e0", "ready_for_pickup"],
        ["e2", "collected"],
      ],
      // The other package's "ready" says nothing about this one.
      [["e1", "picked_up"]],
    ]);
  });

  it.each([
    ["ready_for_pickup", true],
    ["collected", false],
    ["delivered", false],
  ])("a quiet %s order is stale: %s", async (status, stale) => {
    const db = fakeDeliveryDb([
      [
        /FROM deliveries d/,
        [deliveryRow({ status, last_event_at: at("2026-11-09T23:59:59Z") })],
      ],
    ]);

    const [view] = await readDeliveries(
      db.manager,
      USER,
      { kind: "state", state: "past" },
      NOW,
    );

    expect(view.stale).toBe(stale);
  });

  it("flags a package not finished with no event for DELIVERY_STALE_DAYS as stale", async () => {
    const db = fakeDeliveryDb([
      [
        /FROM deliveries d/,
        [deliveryRow({ last_event_at: at("2026-11-09T23:59:59Z") })],
      ],
    ]);

    const [view] = await readDeliveries(
      db.manager,
      USER,
      { kind: "state", state: "past" },
      NOW,
    );

    expect(view.stale).toBe(true);
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toMatch(
      /\(d\.status = ANY\(\$3::varchar\[\]\)\s+OR x\.last_event_at < \$2\)/,
    );
    expect(params[1]).toEqual(at("2026-11-10T00:00:00Z"));
    // The one list, bound: no status is spelled out in the SQL.
    expect(params[2]).toEqual([...FINISHED_STATUSES]);
    expect(sql).not.toContain("'delivered'");
  });

  it("falls back to the transaction's own payee name in SQL", async () => {
    const db = fakeDeliveryDb();
    await readDeliveries(db.manager, USER, { kind: "state", state: "active" });
    expect(db.statements()[0]).toContain(
      "COALESCE(p.name, t.payee_name) AS payee_name",
    );
    expect(db.statements()[0]).toMatch(
      /NOT \(d\.status = ANY\(\$3::varchar\[\]\)\)\s+AND x\.last_event_at >= \$2/,
    );
  });
});

describe("readUnmatched", () => {
  const unmatchedRow = (over: Record<string, unknown> = {}) => ({
    event_id: "e1",
    status: "in_transit",
    occurred_at: at("2026-12-02T10:00:00Z"),
    detected_by: "rules",
    tracking_number: null,
    carrier: null,
    id: "email-1",
    from_address: "orders@shop.example.com",
    from_domain: "shop.example.com",
    subject: "Your order has shipped",
    body_text: "",
    original_sent_at: at("2026-12-02T09:00:00Z"),
    received_at: at("2026-12-02T10:00:00Z"),
    transaction_id: null,
    delivery_scanned_at: at("2026-12-02T10:05:00Z"),
    ...over,
  });

  const summaryRow = (id: string) => ({
    transaction_id: id,
    transaction_date: "2026-11-30",
    payee_name: "Shop",
    amount: "-20",
    currency_code: "USD",
    account_id: "acc-1",
    account_name: "Chequing",
  });

  it("offers the payee-domain transactions when the matcher names none", async () => {
    const db = fakeDeliveryDb([
      [/FROM delivery_events e\s+JOIN email_receipts r/, [unmatchedRow()]],
      [
        /ORDER BY ABS/,
        [
          { id: TX2, payee_id: null, payee_website: null },
          {
            id: TX,
            payee_id: "p1",
            payee_website: "https://www.shop.example.com",
          },
        ],
      ],
      [/SELECT t\.id AS transaction_id/, [summaryRow(TX)]],
    ]);

    const [view] = await readUnmatched(db.manager, USER);

    expect(view).toMatchObject({
      id: "e1",
      emailReceiptId: "email-1",
      email: {
        fromDomain: "shop.example.com",
        subject: "Your order has shipped",
        date: "2026-12-02T09:00:00.000Z",
      },
    });
    expect(view.candidates.map((c) => c.id)).toEqual([TX]);
  });

  it("offers the nearest transactions of the window when no payee matches", async () => {
    const db = fakeDeliveryDb([
      [/FROM delivery_events e\s+JOIN email_receipts r/, [unmatchedRow()]],
      [/ORDER BY ABS/, [{ id: TX2, payee_id: null, payee_website: null }]],
      [/SELECT t\.id AS transaction_id/, [summaryRow(TX2)]],
    ]);

    const [view] = await readUnmatched(db.manager, USER);
    expect(view.candidates.map((c) => c.id)).toEqual([TX2]);
  });

  it("offers the transaction the matcher now finds", async () => {
    const db = fakeDeliveryDb([
      [
        /FROM delivery_events e\s+JOIN email_receipts r/,
        [unmatchedRow({ transaction_id: TX })],
      ],
      [/SELECT t\.id AS transaction_id/, [summaryRow(TX)]],
    ]);

    const [view] = await readUnmatched(db.manager, USER);
    expect(view.candidates.map((c) => c.id)).toEqual([TX]);
    expect(db.statements().some((sql) => /ORDER BY ABS/.test(sql))).toBe(false);
  });

  it("keeps what the email read: an unmatched event is on no delivery to count on", async () => {
    const db = fakeDeliveryDb([
      [
        /FROM delivery_events e\s+JOIN email_receipts r/,
        [
          unmatchedRow({ event_id: "e2", status: "picked_up" }),
          unmatchedRow({
            status: "ready_for_pickup",
            occurred_at: at("2026-12-01T10:00:00Z"),
          }),
        ],
      ],
    ]);

    const views = await readUnmatched(db.manager, USER);
    expect(views.map((view) => view.status)).toEqual([
      "picked_up",
      "ready_for_pickup",
    ]);
  });

  it("selects only unmatched, undismissed events whose email is stored", async () => {
    const db = fakeDeliveryDb();
    await expect(readUnmatched(db.manager, USER)).resolves.toEqual([]);
    const [sql] = db.query.mock.calls[0];
    expect(sql).toContain("JOIN email_receipts r ON r.id = e.email_receipt_id");
    expect(sql).toContain("e.delivery_id IS NULL");
    expect(sql).toContain("e.dismissed_at IS NULL");
  });
});
