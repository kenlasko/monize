import { fakeDeliveryDb } from "../test-helpers/delivery-testing";
import {
  relinkRestoredDeliveryEvents,
  settleRestoredDeliveries,
} from "./delivery-restore";

const USER = "11111111-1111-4111-8111-111111111111";
const D1 = "33333333-3333-4333-8333-333333333333";
const D2 = "44444444-4444-4444-8444-444444444444";
const MINE = "aaaaaaaa-0000-4000-8000-000000000001";
const GONE = "aaaaaaaa-0000-4000-8000-000000000002";

const event = (over: Record<string, unknown>) => ({
  id: "e",
  user_id: USER,
  delivery_id: D1,
  email_receipt_id: null,
  status: "in_transit",
  source: "email",
  ...over,
});

/** The user's emails here: only MINE (another user's would not be returned). */
const OWNED = [/FROM email_receipts/, [{ id: MINE }]] as const;

describe("relinkRestoredDeliveryEvents (delivery tracking spec section 3)", () => {
  it("keeps an email the restoring user has here and severs one they do not", async () => {
    const db = fakeDeliveryDb([OWNED]);
    const rows = [
      event({ id: "a", email_receipt_id: MINE }),
      event({ id: "b", email_receipt_id: GONE }),
    ];

    const kept = await relinkRestoredDeliveryEvents(db.manager, USER, rows);

    expect(kept).toEqual([
      event({ id: "a", email_receipt_id: MINE }),
      event({ id: "b", email_receipt_id: null }),
    ]);
    // The input document is not modified.
    expect(rows[1].email_receipt_id).toBe(GONE);
  });

  it("asks only for the restoring user's own emails, so a file cannot link to another user's", async () => {
    const db = fakeDeliveryDb([OWNED]);

    await relinkRestoredDeliveryEvents(db.manager, USER, [
      event({ email_receipt_id: MINE }),
      event({ email_receipt_id: MINE }),
    ]);

    const [[sql, params]] = db.query.mock.calls;
    expect(sql).toMatch(/WHERE user_id = \$1 AND id = ANY\(\$2::uuid\[\]\)/);
    expect(params).toEqual([USER, [MINE]]);
  });

  it("links an email to one event only (INV-DELIVERY-002)", async () => {
    const db = fakeDeliveryDb([OWNED]);

    const kept = await relinkRestoredDeliveryEvents(db.manager, USER, [
      event({ id: "a", email_receipt_id: MINE }),
      event({ id: "b", delivery_id: D2, email_receipt_id: MINE }),
    ]);

    expect(kept?.map((row) => row.email_receipt_id)).toEqual([MINE, null]);
  });

  it("drops an unmatched event left with no email, and keeps one whose email is here", async () => {
    const db = fakeDeliveryDb([OWNED]);

    const kept = await relinkRestoredDeliveryEvents(db.manager, USER, [
      event({ id: "here", delivery_id: null, email_receipt_id: MINE }),
      event({ id: "gone", delivery_id: null, email_receipt_id: GONE }),
      event({ id: "manual", source: "manual", email_receipt_id: null }),
    ]);

    expect(kept?.map((row) => row.id)).toEqual(["here", "manual"]);
  });

  it("asks nothing when no event names an email", async () => {
    const db = fakeDeliveryDb();

    const kept = await relinkRestoredDeliveryEvents(db.manager, USER, [
      event({ id: "manual", source: "manual" }),
    ]);

    expect(kept).toHaveLength(1);
    expect(db.query).not.toHaveBeenCalled();
  });

  it("passes a backup without the table through as absent", async () => {
    const db = fakeDeliveryDb();
    await expect(
      relinkRestoredDeliveryEvents(db.manager, USER, undefined),
    ).resolves.toBeUndefined();
    expect(db.query).not.toHaveBeenCalled();
  });
});

describe("settleRestoredDeliveries", () => {
  it("recomputes every restored delivery from its events (INV-DELIVERY-001)", async () => {
    const db = fakeDeliveryDb([
      [/SELECT id FROM deliveries/, [{ id: D1 }, { id: D2 }]],
    ]);

    await settleRestoredDeliveries(db.manager, USER);

    expect(db.deliveries.findOne.mock.calls).toEqual([
      [{ where: { id: D1 }, lock: { mode: "pessimistic_write" } }],
      [{ where: { id: D2 }, lock: { mode: "pessimistic_write" } }],
    ]);
  });

  it("marks unread only the user's scanned emails that have no event", async () => {
    const db = fakeDeliveryDb();

    await settleRestoredDeliveries(db.manager, USER);

    const update = db
      .statements()
      .map((sql) => sql.replace(/\s+/g, " "))
      .find((sql) => sql.startsWith("UPDATE email_receipts"));
    expect(update).toMatch(/SET delivery_scanned_at = NULL/);
    expect(update).toMatch(/r\.user_id = \$1/);
    expect(update).toMatch(
      /NOT EXISTS \( SELECT 1 FROM delivery_events e WHERE e\.email_receipt_id = r\.id/,
    );
    expect(db.query.mock.calls.every(([, params]) => params[0] === USER)).toBe(
      true,
    );
  });
});
