import { fakeDeliveryDb } from "../test-helpers/delivery-testing";
import {
  deleteUnmatchedEventsOfEmails,
  forgetDeliveriesForRestore,
} from "./delivery-email-disposal";

const USER = "11111111-1111-4111-8111-111111111111";

describe("deleteUnmatchedEventsOfEmails (delivery tracking spec section 3)", () => {
  it("deletes only the unmatched events of the user's emails, in one statement", async () => {
    const db = fakeDeliveryDb();

    await deleteUnmatchedEventsOfEmails(db.manager, USER, ["e-1", "e-2"]);

    const [[sql, params]] = db.query.mock.calls;
    expect(sql).toMatch(/DELETE FROM delivery_events/);
    expect(sql).toMatch(/email_receipt_id = ANY\(\$1::uuid\[\]\)/);
    expect(sql).toMatch(/user_id = \$2/);
    // A matched event outlives the mailbox copy.
    expect(sql).toMatch(/delivery_id IS NULL/);
    expect(params).toEqual([["e-1", "e-2"], USER]);
  });

  it("issues nothing for no email", async () => {
    const db = fakeDeliveryDb();
    await deleteUnmatchedEventsOfEmails(db.manager, USER, []);
    expect(db.query).not.toHaveBeenCalled();
  });
});

describe("forgetDeliveriesForRestore", () => {
  it("deletes the user's events and deliveries and marks every scanned email unread", async () => {
    const db = fakeDeliveryDb();

    await forgetDeliveriesForRestore(db.manager, USER);

    const statements = db.statements().map((sql) => sql.replace(/\s+/g, " "));
    expect(statements).toEqual([
      expect.stringMatching(/^DELETE FROM delivery_events WHERE user_id = \$1/),
      expect.stringMatching(/^DELETE FROM deliveries WHERE user_id = \$1/),
      expect.stringMatching(
        /^UPDATE email_receipts SET delivery_scanned_at = NULL WHERE user_id = \$1 AND delivery_scanned_at IS NOT NULL/,
      ),
    ]);
    expect(db.query.mock.calls.every(([, params]) => params[0] === USER)).toBe(
      true,
    );
  });
});
