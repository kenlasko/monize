import type { EntityManager } from "typeorm";
import { reopenEmailForRescan } from "./delivery-rescan";

const USER = "11111111-1111-4111-8111-111111111111";
const EMAIL = "77777777-7777-4777-8777-777777777771";

/** A manager answering the email read and the event read; every write is recorded. */
function manager(
  email: { status: string } | null,
  event: {
    id: string;
    delivery_id: string | null;
    dismissed_at: Date | null;
  } | null,
) {
  const query = jest.fn(async (sql: string, _params?: unknown[]) => {
    if (sql.includes("FROM email_receipts r")) return email ? [email] : [];
    if (sql.includes("FROM delivery_events e")) return event ? [event] : [];
    return [];
  });
  return { m: { query } as unknown as EntityManager, query };
}

const writes = (query: jest.Mock) =>
  query.mock.calls
    .map(([sql]) => String(sql))
    .filter((sql) => /^\s*(DELETE|UPDATE)/.test(sql));

describe("reopenEmailForRescan", () => {
  it("locks the email before its event, the delivery lock order's steps 3 and 4", async () => {
    const { m, query } = manager({ status: "no_parser" }, null);
    await reopenEmailForRescan(m, USER, EMAIL);
    const [emailSql, emailParams] = query.mock.calls[0];
    const [eventSql, eventParams] = query.mock.calls[1];
    expect(emailSql).toContain("FROM email_receipts r");
    expect(emailSql).toContain("FOR UPDATE");
    expect(emailParams).toEqual([EMAIL, USER]);
    expect(eventSql).toContain("FROM delivery_events e");
    expect(eventSql).toContain("FOR UPDATE");
    expect(eventParams).toEqual([EMAIL, USER]);
  });

  it("clears delivery_scanned_at of an email with no event, so the pass reads it again", async () => {
    const { m, query } = manager({ status: "no_parser" }, null);
    await expect(reopenEmailForRescan(m, USER, EMAIL)).resolves.toBe(
      "reopened",
    );
    const [update] = writes(query);
    expect(update).toContain(
      "UPDATE email_receipts SET delivery_scanned_at = NULL",
    );
    expect(writes(query)).toHaveLength(1);
  });

  it("deletes an unmatched event and reopens the email", async () => {
    const { m, query } = manager(
      { status: "unmatched" },
      { id: "ev-1", delivery_id: null, dismissed_at: null },
    );
    await expect(reopenEmailForRescan(m, USER, EMAIL)).resolves.toBe(
      "reopened",
    );
    const [del, update] = writes(query);
    expect(del).toContain("DELETE FROM delivery_events");
    expect(del).toContain("delivery_id IS NULL");
    expect(update).toContain("delivery_scanned_at = NULL");
    const delCall = query.mock.calls.find(([sql]) =>
      String(sql).includes("DELETE FROM delivery_events"),
    );
    expect(delCall?.[1]).toEqual(["ev-1", USER]);
  });

  it("revives a dismissed event: the person's reprocess is the one path that does (INV-DELIVERY-005)", async () => {
    const { m, query } = manager(
      { status: "no_parser" },
      { id: "ev-1", delivery_id: null, dismissed_at: new Date() },
    );
    await expect(reopenEmailForRescan(m, USER, EMAIL)).resolves.toBe(
      "reopened",
    );
    expect(writes(query)).toHaveLength(2);
  });

  it("leaves an email whose event is on a delivery as it is", async () => {
    const { m, query } = manager(
      { status: "no_parser" },
      { id: "ev-1", delivery_id: "d-1", dismissed_at: null },
    );
    await expect(reopenEmailForRescan(m, USER, EMAIL)).resolves.toBe("tracked");
    expect(writes(query)).toEqual([]);
  });

  it("never reopens a skipped email, which the pass never reads", async () => {
    const { m, query } = manager({ status: "skipped" }, null);
    await expect(reopenEmailForRescan(m, USER, EMAIL)).resolves.toBe("skipped");
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("answers missing for an email the user does not have", async () => {
    const { m, query } = manager(null, null);
    await expect(reopenEmailForRescan(m, USER, EMAIL)).resolves.toBe("missing");
    expect(query).toHaveBeenCalledTimes(1);
  });
});
