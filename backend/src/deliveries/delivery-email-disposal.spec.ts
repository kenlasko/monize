import { fakeDeliveryDb } from "../test-helpers/delivery-testing";
import { deleteUnmatchedEventsOfEmails } from "./delivery-email-disposal";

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
