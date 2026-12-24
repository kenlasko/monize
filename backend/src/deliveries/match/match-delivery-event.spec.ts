import {
  candidateWindow,
  type DeliveryMatchCandidate,
  type DeliveryMatchInput,
  matchDeliveryEvent,
} from "./match-delivery-event";

/** The email arrived on 2026-12-10 (UTC). */
const EMAIL_DATE = new Date("2026-12-10T15:30:00Z");

const candidate = (
  id: string,
  overrides: Partial<DeliveryMatchCandidate> = {},
): DeliveryMatchCandidate => ({
  id,
  transactionDate: "2026-12-08",
  referenceNumber: null,
  payeeId: "payee-shop",
  payeeWebsite: "https://www.shop.com/",
  deliveryStatuses: [],
  ...overrides,
});

const input = (
  overrides: Partial<Omit<DeliveryMatchInput, "event">> & {
    event?: Partial<DeliveryMatchInput["event"]>;
  } = {},
): DeliveryMatchInput => ({
  trackedDeliveries: [],
  receiptTransactionId: null,
  candidates: [],
  profilePayeeDomains: [],
  ...overrides,
  event: {
    status: "in_transit",
    trackingNumber: null,
    senderDomain: "email.shop.com",
    isCarrier: false,
    emailDate: EMAIL_DATE,
    subject: "Your order has shipped",
    body: "",
    ...overrides.event,
  },
});

const UNMATCHED = { kind: "unmatched", candidateIds: [] };

describe("candidateWindow", () => {
  it("runs from 120 days before the email's UTC date to 3 days after", () => {
    expect(candidateWindow(EMAIL_DATE)).toEqual({
      from: "2026-08-12",
      to: "2026-12-13",
    });
    expect(candidateWindow(new Date("2026-12-31T23:59:59Z"), 45)).toEqual({
      from: "2026-11-16",
      to: "2027-01-03",
    });
  });
});

describe("matchDeliveryEvent: strategy 1, tracking", () => {
  const tracked = {
    deliveryId: "delivery-1",
    transactionId: "tx-1",
    trackingNumber: "1Z999AA10123456784",
  };

  it("an existing delivery with the event's tracking number is the answer", () => {
    expect(
      matchDeliveryEvent(
        input({
          event: { trackingNumber: "1Z999AA10123456784" },
          trackedDeliveries: [tracked],
        }),
      ),
    ).toEqual({
      kind: "matched",
      matchKind: "tracking",
      transactionId: "tx-1",
      deliveryId: "delivery-1",
    });
  });

  it("is not limited by date and reaches a carrier's email", () => {
    expect(
      matchDeliveryEvent(
        input({
          event: {
            trackingNumber: "1Z999AA10123456784",
            senderDomain: "ups.com",
            isCarrier: true,
            emailDate: new Date("2027-09-01T00:00:00Z"),
          },
          trackedDeliveries: [tracked],
        }),
      ),
    ).toMatchObject({ kind: "matched", matchKind: "tracking" });
  });

  it("does not answer when the event has no tracking number, or two deliveries share it", () => {
    expect(matchDeliveryEvent(input({ trackedDeliveries: [tracked] }))).toEqual(
      UNMATCHED,
    );
    expect(
      matchDeliveryEvent(
        input({
          event: {
            trackingNumber: "1Z999AA10123456784",
            senderDomain: "other.org",
          },
          trackedDeliveries: [
            tracked,
            { ...tracked, deliveryId: "delivery-2", transactionId: "tx-2" },
          ],
        }),
      ),
    ).toEqual(UNMATCHED);
  });

  it("ignores a delivery tracked under another number", () => {
    expect(
      matchDeliveryEvent(
        input({
          event: { trackingNumber: "RR123456789CN", senderDomain: "other.org" },
          trackedDeliveries: [tracked],
        }),
      ),
    ).toEqual(UNMATCHED);
  });
});

describe("matchDeliveryEvent: strategy 2, receipt", () => {
  it("the transaction the receipt pipeline linked the email to", () => {
    expect(
      matchDeliveryEvent(
        input({
          receiptTransactionId: "tx-receipt",
          candidates: [candidate("tx-other")],
        }),
      ),
    ).toEqual({
      kind: "matched",
      matchKind: "receipt",
      transactionId: "tx-receipt",
    });
  });

  it("comes after tracking", () => {
    expect(
      matchDeliveryEvent(
        input({
          event: { trackingNumber: "T12345678" },
          trackedDeliveries: [
            {
              deliveryId: "d1",
              transactionId: "tx-1",
              trackingNumber: "T12345678",
            },
          ],
          receiptTransactionId: "tx-receipt",
        }),
      ),
    ).toMatchObject({ matchKind: "tracking", transactionId: "tx-1" });
  });

  it("does not reach a carrier's email", () => {
    expect(
      matchDeliveryEvent(
        input({
          event: { senderDomain: "ups.com", isCarrier: true },
          receiptTransactionId: "tx-receipt",
        }),
      ),
    ).toEqual(UNMATCHED);
  });
});

describe("matchDeliveryEvent: strategy 3, reference", () => {
  const unrelatedSender = { senderDomain: "unrelated.org" };

  it("a candidate's Ref # in the subject or the body, case-insensitively", () => {
    const candidates = [
      candidate("tx-1", { referenceNumber: "AB-1234" }),
      candidate("tx-2", { referenceNumber: "CD-5678" }),
    ];
    expect(
      matchDeliveryEvent(
        input({
          event: { ...unrelatedSender, subject: "Order ab-1234 has shipped" },
          candidates,
        }),
      ),
    ).toEqual({
      kind: "matched",
      matchKind: "reference",
      transactionId: "tx-1",
    });
    expect(
      matchDeliveryEvent(
        input({
          event: {
            ...unrelatedSender,
            subject: "Shipped",
            body: "Order: CD-5678.",
          },
          candidates,
        }),
      ),
    ).toMatchObject({ matchKind: "reference", transactionId: "tx-2" });
  });

  it("only as a whole token", () => {
    const candidates = [candidate("tx-1", { referenceNumber: "1234" })];
    for (const subject of [
      "Order 412345 shipped",
      "Order 12345",
      "Order A1234",
    ]) {
      expect(
        matchDeliveryEvent(
          input({ event: { ...unrelatedSender, subject }, candidates }),
        ),
      ).toEqual(UNMATCHED);
    }
    expect(
      matchDeliveryEvent(
        input({
          event: { ...unrelatedSender, subject: "Order #1234 shipped" },
          candidates,
        }),
      ),
    ).toMatchObject({ matchKind: "reference" });
  });

  it("a Ref # with a regex metacharacter is matched literally", () => {
    const candidates = [candidate("tx-1", { referenceNumber: "A.B+1" })];
    expect(
      matchDeliveryEvent(
        input({
          event: { ...unrelatedSender, subject: "Order AxBB1" },
          candidates,
        }),
      ),
    ).toEqual(UNMATCHED);
    expect(
      matchDeliveryEvent(
        input({
          event: { ...unrelatedSender, subject: "Order A.B+1" },
          candidates,
        }),
      ),
    ).toMatchObject({ matchKind: "reference" });
  });

  it("ignores a Ref # shorter than 4 characters", () => {
    expect(
      matchDeliveryEvent(
        input({
          event: { ...unrelatedSender, subject: "Order 123 shipped" },
          candidates: [candidate("tx-1", { referenceNumber: " 123 " })],
        }),
      ),
    ).toEqual(UNMATCHED);
  });

  it("two transactions with one Ref # is unmatched, listing both, and no later strategy picks", () => {
    expect(
      matchDeliveryEvent(
        input({
          event: { subject: "Order 98765 has shipped" },
          candidates: [
            candidate("tx-far", {
              referenceNumber: "98765",
              transactionDate: "2026-11-01",
            }),
            candidate("tx-near", {
              referenceNumber: "98765",
              transactionDate: "2026-12-09",
              deliveryStatuses: ["order_received"],
            }),
          ],
        }),
      ),
    ).toEqual({ kind: "unmatched", candidateIds: ["tx-near", "tx-far"] });
  });

  it("only among candidates inside the 120-day window", () => {
    const candidates = [
      candidate("tx-old", {
        referenceNumber: "55555",
        transactionDate: "2026-08-11",
      }),
      candidate("tx-late", {
        referenceNumber: "55555",
        transactionDate: "2026-12-14",
      }),
      candidate("tx-in", {
        referenceNumber: "55555",
        transactionDate: "2026-08-12",
      }),
    ];
    expect(
      matchDeliveryEvent(
        input({
          event: { ...unrelatedSender, subject: "Order 55555" },
          candidates,
        }),
      ),
    ).toMatchObject({ matchKind: "reference", transactionId: "tx-in" });
  });

  it("reaches a carrier's email", () => {
    expect(
      matchDeliveryEvent(
        input({
          event: {
            senderDomain: "ups.com",
            isCarrier: true,
            body: "Reference: PO-7788",
          },
          candidates: [candidate("tx-1", { referenceNumber: "PO-7788" })],
        }),
      ),
    ).toMatchObject({ matchKind: "reference", transactionId: "tx-1" });
  });

  it("comes after the receipt link", () => {
    expect(
      matchDeliveryEvent(
        input({
          event: { subject: "Order 55555" },
          receiptTransactionId: "tx-receipt",
          candidates: [candidate("tx-1", { referenceNumber: "55555" })],
        }),
      ),
    ).toMatchObject({ matchKind: "receipt" });
  });
});

describe("matchDeliveryEvent: strategy 4, payee_domain", () => {
  it("the sender matches the payee's website and one candidate: it", () => {
    expect(
      matchDeliveryEvent(input({ candidates: [candidate("tx-1")] })),
    ).toEqual({
      kind: "matched",
      matchKind: "payee_domain",
      transactionId: "tx-1",
    });
  });

  it("an approved receipt profile's domain counts as the payee's", () => {
    expect(
      matchDeliveryEvent(
        input({
          event: { senderDomain: "mailer.shopmail.net" },
          candidates: [
            candidate("tx-1", { payeeWebsite: null }),
            candidate("tx-other", {
              payeeId: "payee-other",
              payeeWebsite: null,
            }),
          ],
          profilePayeeDomains: [
            { payeeId: "payee-shop", domain: "shopmail.net" },
          ],
        }),
      ),
    ).toMatchObject({ matchKind: "payee_domain", transactionId: "tx-1" });
  });

  it("only the matching payee's candidates count", () => {
    expect(
      matchDeliveryEvent(
        input({
          candidates: [
            candidate("tx-1"),
            candidate("tx-2", {
              payeeId: "payee-other",
              payeeWebsite: "https://other.com",
            }),
            candidate("tx-3", { payeeId: null, payeeWebsite: null }),
          ],
        }),
      ),
    ).toMatchObject({ matchKind: "payee_domain", transactionId: "tx-1" });
  });

  it("only candidates within 45 days before to 3 days after the email", () => {
    expect(
      matchDeliveryEvent(
        input({
          candidates: [
            candidate("tx-old", { transactionDate: "2026-10-25" }),
            candidate("tx-in", { transactionDate: "2026-10-26" }),
            candidate("tx-late", { transactionDate: "2026-12-14" }),
          ],
        }),
      ),
    ).toMatchObject({ matchKind: "payee_domain", transactionId: "tx-in" });
  });

  it("no payee matches the sender: unmatched with no candidates", () => {
    expect(
      matchDeliveryEvent(
        input({
          event: { senderDomain: "news.elsewhere.org" },
          candidates: [candidate("tx-1")],
        }),
      ),
    ).toEqual(UNMATCHED);
  });

  it("a carrier's email never matches a payee", () => {
    expect(
      matchDeliveryEvent(
        input({
          event: { senderDomain: "ups.com", isCarrier: true },
          candidates: [
            candidate("tx-1", { payeeWebsite: "https://www.ups.com" }),
          ],
        }),
      ),
    ).toEqual(UNMATCHED);
  });

  describe("singling one out among several", () => {
    it("order_received: the one with no delivery nearest the email date", () => {
      expect(
        matchDeliveryEvent(
          input({
            event: { status: "order_received" },
            candidates: [
              candidate("tx-far", { transactionDate: "2026-12-01" }),
              candidate("tx-near", { transactionDate: "2026-12-11" }),
              candidate("tx-tracked", {
                transactionDate: "2026-12-10",
                deliveryStatuses: ["order_received"],
              }),
            ],
          }),
        ),
      ).toMatchObject({ matchKind: "payee_domain", transactionId: "tx-near" });
    });

    it("order_received: two equally near is unmatched, listing the candidates", () => {
      expect(
        matchDeliveryEvent(
          input({
            event: { status: "order_received" },
            candidates: [
              candidate("tx-b", { transactionDate: "2026-12-09" }),
              candidate("tx-a", { transactionDate: "2026-12-11" }),
              candidate("tx-c", { transactionDate: "2026-12-01" }),
            ],
          }),
        ),
      ).toEqual({ kind: "unmatched", candidateIds: ["tx-a", "tx-b", "tx-c"] });
    });

    it("order_received: all already tracked is unmatched", () => {
      expect(
        matchDeliveryEvent(
          input({
            event: { status: "order_received" },
            candidates: [
              candidate("tx-1", { deliveryStatuses: ["in_transit"] }),
              candidate("tx-2", { deliveryStatuses: ["delivered"] }),
            ],
          }),
        ),
      ).toMatchObject({ kind: "unmatched" });
    });

    it("a later status: the one with a delivery not yet finished", () => {
      expect(
        matchDeliveryEvent(
          input({
            event: { status: "out_for_delivery" },
            candidates: [
              candidate("tx-new"),
              candidate("tx-done", { deliveryStatuses: ["delivered"] }),
              candidate("tx-open", {
                deliveryStatuses: ["delivered", "in_transit"],
              }),
            ],
          }),
        ),
      ).toMatchObject({ matchKind: "payee_domain", transactionId: "tx-open" });
    });

    it("a pickup: an order waiting at the counter is open, one collected is not", () => {
      expect(
        matchDeliveryEvent(
          input({
            event: {
              status: "picked_up",
              subject: "Your order has been picked up",
            },
            candidates: [
              candidate("tx-collected", { deliveryStatuses: ["collected"] }),
              candidate("tx-waiting", {
                deliveryStatuses: ["ready_for_pickup"],
              }),
            ],
          }),
        ),
      ).toMatchObject({
        matchKind: "payee_domain",
        transactionId: "tx-waiting",
      });
    });

    describe("a pickup, with another order of the shop on its way", () => {
      const onItsWay = candidate("tx-way", {
        deliveryStatuses: ["in_transit"],
      });
      const waiting = candidate("tx-waiting", {
        deliveryStatuses: ["ready_for_pickup"],
      });
      const marked = candidate("tx-marked", {
        deliveryStatuses: ["collected"],
      });
      const pickedUp = (
        status: "collected" | "picked_up",
        ...candidates: ReturnType<typeof candidate>[]
      ) => matchDeliveryEvent(input({ event: { status }, candidates }));

      it("collected: the one waiting at the counter", () => {
        expect(pickedUp("collected", onItsWay, waiting)).toMatchObject({
          transactionId: "tx-waiting",
        });
      });

      it.each(["collected", "picked_up"] as const)(
        "%s: the one the person marked before the email came",
        (status) => {
          expect(pickedUp(status, onItsWay, marked)).toMatchObject({
            transactionId: "tx-marked",
          });
        },
      );

      it("picked_up while one waits may be a carrier's: unmatched", () => {
        expect(pickedUp("picked_up", onItsWay, waiting).kind).toBe("unmatched");
      });

      it("two that fit are unmatched", () => {
        const other = { ...waiting, id: "tx-other" };
        expect(pickedUp("collected", waiting, other).kind).toBe("unmatched");
      });
    });

    it("a later status: two open deliveries is unmatched", () => {
      expect(
        matchDeliveryEvent(
          input({
            candidates: [
              candidate("tx-1", { deliveryStatuses: ["ready_to_ship"] }),
              candidate("tx-2", { deliveryStatuses: ["picked_up"] }),
            ],
          }),
        ),
      ).toEqual({ kind: "unmatched", candidateIds: ["tx-1", "tx-2"] });
    });

    it("a later status: none open is unmatched", () => {
      expect(
        matchDeliveryEvent(
          input({ candidates: [candidate("tx-1"), candidate("tx-2")] }),
        ),
      ).toEqual({ kind: "unmatched", candidateIds: ["tx-1", "tx-2"] });
    });
  });

  it("comes after the reference", () => {
    expect(
      matchDeliveryEvent(
        input({
          event: { subject: "Order 55555 shipped" },
          candidates: [
            candidate("tx-payee"),
            candidate("tx-ref", {
              payeeId: "payee-other",
              referenceNumber: "55555",
            }),
          ],
        }),
      ),
    ).toMatchObject({ matchKind: "reference", transactionId: "tx-ref" });
  });
});
