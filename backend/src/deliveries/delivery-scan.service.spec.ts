import { Logger } from "@nestjs/common";
import type { DataSource } from "typeorm";
import { fakeDeliveryDb } from "../test-helpers/delivery-testing";
import type {
  DeliveriesService,
  RecordEmailOutcome,
} from "./deliveries.service";
import {
  DELIVERY_SCAN_DAYS,
  DeliveryScanService,
  MAX_SCANNED_PER_POLL,
  type DeliveryScanOptions,
} from "./delivery-scan.service";
import type { DeliveryStatusAiService } from "./delivery-status-ai.service";
import type {
  DeliveryMatchCandidate,
  DeliveryMatchInput,
} from "./match/match-delivery-event";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

const USER = "11111111-1111-4111-8111-111111111111";
const MAILBOX = "22222222-2222-4222-8222-222222222222";
const TX = "33333333-3333-4333-8333-333333333333";
const TX2 = "44444444-4444-4444-8444-444444444444";
const E1 = "77777777-7777-4777-8777-777777777771";
const E2 = "77777777-7777-4777-8777-777777777772";
const E3 = "77777777-7777-4777-8777-777777777773";
const NOW = new Date("2026-12-18T12:00:00Z");
const DAY_MS = 86_400_000;

interface EmailFixture {
  subject: string;
  body: string;
  fromDomain?: string;
  scannedAt?: Date | null;
}

const SHIPPED: EmailFixture = {
  subject: "Your order has shipped",
  body: "Tracking number: 1Z999AA10123456784",
};
const UNREADABLE: EmailFixture = {
  subject: "An update about order 5521",
  body: "Something happened to your parcel.",
};

const scanned = (eventId: string | null = null): RecordEmailOutcome => ({
  kind: "scanned",
  eventId,
  transactionId: null,
  deliveryId: null,
  matchKind: null,
});

/** A matcher input whose answer is decided by `candidates` / `receiptTransactionId`. */
function matchInput(
  over: Partial<DeliveryMatchInput> = {},
): DeliveryMatchInput {
  return {
    event: {
      status: "in_transit",
      trackingNumber: null,
      senderDomain: "shop.example.com",
      isCarrier: false,
      emailDate: new Date("2026-12-10T10:00:00Z"),
      subject: UNREADABLE.subject,
      body: UNREADABLE.body,
    },
    trackedDeliveries: [],
    receiptTransactionId: null,
    candidates: [],
    profilePayeeDomains: [],
    ...over,
  };
}

const payeeCandidate = (id: string): DeliveryMatchCandidate => ({
  id,
  transactionDate: "2026-12-09",
  referenceNumber: null,
  payeeId: "payee-1",
  payeeWebsite: "https://shop.example.com",
  deliveryStatuses: [],
});

function setup(emails: Record<string, EmailFixture>) {
  const ids = Object.keys(emails);
  const state = { inTransaction: false };
  const db = fakeDeliveryDb([
    [/delivery_scanned_at IS NULL/, ids.map((id) => ({ id }))],
    [
      /WHERE r\.id = \$1 AND r\.user_id = \$2/,
      (params: unknown[]) => {
        const email = emails[params[0] as string];
        if (!email) return [];
        return [
          {
            id: params[0],
            from_address: `orders@${email.fromDomain ?? "shop.example.com"}`,
            from_domain: email.fromDomain ?? "shop.example.com",
            subject: email.subject,
            body_text: email.body,
            original_sent_at: null,
            received_at: new Date("2026-12-10T10:00:00Z"),
            transaction_id: null,
            delivery_scanned_at: email.scannedAt ?? null,
          },
        ];
      },
    ],
  ]);
  const transaction = jest.fn(async (fn: (m: unknown) => unknown) => {
    state.inTransaction = true;
    try {
      return await fn(db.manager);
    } finally {
      state.inTransaction = false;
    }
  });
  const deliveries = {
    recordEmailEvent: jest.fn(async () => scanned("event-1")),
    recordScanned: jest.fn(async () => scanned()),
    matchInputFor: jest.fn(
      async () => matchInput() as DeliveryMatchInput | null,
    ),
    rematchUnmatched: jest.fn(async () => ({ examined: 0, matched: 0 })),
    reopenForRescan: jest.fn(async () => "reopened" as const),
  } as unknown as jest.Mocked<DeliveriesService>;
  const insideTransactionWhenAsked: boolean[] = [];
  const statusAi = {
    canAnswerNow: jest.fn(async () => true),
    readStatus: jest.fn(async () => {
      insideTransactionWhenAsked.push(state.inTransaction);
      return "delivered" as const;
    }),
  } as unknown as jest.Mocked<DeliveryStatusAiService>;
  const service = new DeliveryScanService(
    { transaction } as unknown as DataSource,
    deliveries,
    statusAi,
  );
  return { service, db, deliveries, statusAi, insideTransactionWhenAsked };
}

const options = (
  over: Partial<DeliveryScanOptions> = {},
): DeliveryScanOptions => ({
  aiMode: "on_demand",
  aiBudget: { remaining: 10 },
  deadline: Date.now() + 60_000,
  now: NOW,
  ...over,
});

let warn: jest.SpyInstance;
beforeEach(() => {
  warn = jest.spyOn(Logger.prototype, "warn").mockImplementation();
});
afterEach(() => jest.restoreAllMocks());

describe("the selection", () => {
  it("reads the mailbox's unscanned, unskipped emails dated in the last 60 days, newest first, at most 200", async () => {
    const h = setup({});
    await h.service.scanMailbox(USER, MAILBOX, options());

    const [sql, params] = h.db.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("r.user_id = $1");
    expect(sql).toContain("r.mailbox_id = $2");
    expect(sql).toContain("r.delivery_scanned_at IS NULL");
    expect(sql).toContain("r.status <> 'skipped'");
    // The index's column, so idx_email_receipts_delivery_scan serves it...
    expect(sql).toContain("r.received_at >= $3");
    // ...and the email date the spec bounds.
    expect(sql).toContain("COALESCE(r.original_sent_at, r.received_at) >= $3");
    expect(sql).toMatch(
      /ORDER BY COALESCE\(r\.original_sent_at, r\.received_at\) DESC, r\.id\s+LIMIT \$4/,
    );
    expect(params).toEqual([
      USER,
      MAILBOX,
      new Date(NOW.getTime() - 60 * DAY_MS),
      200,
    ]);
    expect(DELIVERY_SCAN_DAYS).toBe(60);
    expect(MAX_SCANNED_PER_POLL).toBe(200);
  });
});

describe("reading and recording", () => {
  it("records what the rules read, with the tracking number, and asks no AI", async () => {
    const h = setup({ [E1]: SHIPPED });
    const result = await h.service.scanMailbox(USER, MAILBOX, options());

    expect(h.deliveries.recordEmailEvent).toHaveBeenCalledWith(USER, E1, {
      status: "in_transit",
      trackingNumber: "1Z999AA10123456784",
      detectedBy: "rules",
    });
    expect(h.deliveries.recordScanned).not.toHaveBeenCalled();
    expect(h.statusAi.canAnswerNow).not.toHaveBeenCalled();
    expect(h.statusAi.readStatus).not.toHaveBeenCalled();
    expect(result).toEqual({ scanned: 1, events: 1, failed: 0, aiAsked: 0 });
  });

  it("marks an email the rules read nothing from as scanned", async () => {
    const h = setup({ [E1]: UNREADABLE });
    await h.service.scanMailbox(USER, MAILBOX, options({ aiMode: "off" }));
    expect(h.deliveries.recordScanned).toHaveBeenCalledWith(USER, E1);
    expect(h.deliveries.recordEmailEvent).not.toHaveBeenCalled();
  });

  it("scans an email once: one already scanned is read no further and recorded again never", async () => {
    const h = setup({ [E1]: { ...SHIPPED, scannedAt: NOW } });
    const result = await h.service.scanMailbox(USER, MAILBOX, options());
    expect(h.deliveries.recordEmailEvent).not.toHaveBeenCalled();
    expect(h.deliveries.recordScanned).not.toHaveBeenCalled();
    expect(result.scanned).toBe(0);
  });

  it("does not count an email another pass scanned between the read and the record", async () => {
    const h = setup({ [E1]: SHIPPED });
    h.deliveries.recordEmailEvent.mockResolvedValue({
      kind: "already_scanned",
    });
    const result = await h.service.scanMailbox(USER, MAILBOX, options());
    expect(result).toMatchObject({ scanned: 0, events: 0 });
  });

  it("a failure on one email is logged and the pass goes on to the next and to the rematch", async () => {
    const h = setup({ [E1]: SHIPPED, [E2]: SHIPPED, [E3]: UNREADABLE });
    h.deliveries.recordEmailEvent
      .mockRejectedValueOnce(new Error("deadlock"))
      .mockResolvedValueOnce(scanned("event-2"));
    const result = await h.service.scanMailbox(
      USER,
      MAILBOX,
      options({ aiMode: "off" }),
    );
    expect(h.deliveries.recordEmailEvent).toHaveBeenCalledTimes(2);
    expect(h.deliveries.recordScanned).toHaveBeenCalledWith(USER, E3);
    expect(result).toEqual({ scanned: 2, events: 1, failed: 1, aiAsked: 0 });
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(`Delivery scan of email ${E1} failed`),
    );
    expect(h.deliveries.rematchUnmatched).toHaveBeenCalledWith(USER, {
      now: NOW,
    });
  });
});

describe("the work deadline", () => {
  it("starts no new email and no rematch once the poll's deadline has passed", async () => {
    const h = setup({ [E1]: SHIPPED, [E2]: SHIPPED });
    const start = Date.now();
    const now = jest.spyOn(Date, "now").mockReturnValue(start);
    h.deliveries.recordEmailEvent.mockImplementation(async () => {
      now.mockReturnValue(start + 2_000);
      return scanned("event-1");
    });
    await h.service.scanMailbox(
      USER,
      MAILBOX,
      options({ deadline: start + 1_000 }),
    );
    expect(h.deliveries.recordEmailEvent).toHaveBeenCalledTimes(1);
    expect(h.deliveries.rematchUnmatched).not.toHaveBeenCalled();
  });
});

describe("the rematch", () => {
  it("runs after the emails, and its failure does not fail the pass", async () => {
    const h = setup({ [E1]: SHIPPED });
    h.deliveries.rematchUnmatched.mockRejectedValue(new Error("down"));
    await expect(
      h.service.scanMailbox(USER, MAILBOX, options()),
    ).resolves.toMatchObject({ scanned: 1 });
    expect(
      h.deliveries.recordEmailEvent.mock.invocationCallOrder[0],
    ).toBeLessThan(h.deliveries.rematchUnmatched.mock.invocationCallOrder[0]);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("Delivery rematch failed"),
    );
  });
});

describe("the AI fallback (spec section 5)", () => {
  it("asks for an email from a known carrier, between transactions, and records the answer as the AI's", async () => {
    const h = setup({ [E1]: { ...UNREADABLE, fromDomain: "email.ups.com" } });
    const budget = { remaining: 3 };
    const result = await h.service.scanMailbox(
      USER,
      MAILBOX,
      options({ aiBudget: budget }),
    );

    expect(h.statusAi.readStatus).toHaveBeenCalledWith(USER, {
      subject: UNREADABLE.subject,
      bodyText: UNREADABLE.body,
    });
    expect(h.insideTransactionWhenAsked).toEqual([false]);
    // A carrier sender is a basis on its own: no matcher read.
    expect(h.deliveries.matchInputFor).not.toHaveBeenCalled();
    expect(h.deliveries.recordEmailEvent).toHaveBeenCalledWith(USER, E1, {
      status: "delivered",
      trackingNumber: null,
      detectedBy: "ai",
    });
    expect(budget.remaining).toBe(2);
    expect(result.aiAsked).toBe(1);
  });

  it("an answer of none marks the email scanned, and the question is still spent", async () => {
    const h = setup({ [E1]: { ...UNREADABLE, fromDomain: "ups.com" } });
    h.statusAi.readStatus.mockResolvedValue(null);
    const budget = { remaining: 1 };
    await h.service.scanMailbox(USER, MAILBOX, options({ aiBudget: budget }));
    expect(h.deliveries.recordScanned).toHaveBeenCalledWith(USER, E1);
    expect(budget.remaining).toBe(0);
  });

  it("asks when the matcher finds the transaction (the receipt pipeline's link)", async () => {
    const h = setup({ [E1]: UNREADABLE });
    h.deliveries.matchInputFor.mockResolvedValue(
      matchInput({ receiptTransactionId: TX }),
    );
    await h.service.scanMailbox(USER, MAILBOX, options());
    expect(h.deliveries.matchInputFor).toHaveBeenCalledWith(USER, E1, {
      status: "in_transit",
      trackingNumber: null,
    });
    expect(h.statusAi.readStatus).toHaveBeenCalledTimes(1);
  });

  it("asks when the sender's payee has candidates the matcher cannot choose between", async () => {
    const h = setup({ [E1]: UNREADABLE });
    h.deliveries.matchInputFor.mockResolvedValue(
      matchInput({ candidates: [payeeCandidate(TX), payeeCandidate(TX2)] }),
    );
    await h.service.scanMailbox(USER, MAILBOX, options());
    expect(h.statusAi.readStatus).toHaveBeenCalledTimes(1);
  });

  it("never asks about an email with no basis: a newsletter costs nothing", async () => {
    const h = setup({ [E1]: UNREADABLE });
    const budget = { remaining: 10 };
    await h.service.scanMailbox(USER, MAILBOX, options({ aiBudget: budget }));
    expect(h.statusAi.canAnswerNow).not.toHaveBeenCalled();
    expect(h.statusAi.readStatus).not.toHaveBeenCalled();
    expect(budget.remaining).toBe(10);
    expect(h.deliveries.recordScanned).toHaveBeenCalledWith(USER, E1);
  });

  it("never asks when the mailbox's AI mode is off", async () => {
    const h = setup({ [E1]: { ...UNREADABLE, fromDomain: "ups.com" } });
    await h.service.scanMailbox(USER, MAILBOX, options({ aiMode: "off" }));
    expect(h.deliveries.matchInputFor).not.toHaveBeenCalled();
    expect(h.statusAi.canAnswerNow).not.toHaveBeenCalled();
    expect(h.statusAi.readStatus).not.toHaveBeenCalled();
  });

  it("never asks once the poll's budget is spent, and spends it one question at a time", async () => {
    const carrier = { ...UNREADABLE, fromDomain: "ups.com" };
    const h = setup({ [E1]: carrier, [E2]: carrier, [E3]: carrier });
    const budget = { remaining: 2 };
    await h.service.scanMailbox(USER, MAILBOX, options({ aiBudget: budget }));
    expect(h.statusAi.readStatus).toHaveBeenCalledTimes(2);
    expect(budget.remaining).toBe(0);
    expect(h.deliveries.recordScanned).toHaveBeenCalledWith(USER, E3);
  });

  it("never asks when the provider cannot answer now, and spends nothing", async () => {
    const h = setup({ [E1]: { ...UNREADABLE, fromDomain: "ups.com" } });
    h.statusAi.canAnswerNow.mockResolvedValue(false);
    const budget = { remaining: 5 };
    await h.service.scanMailbox(USER, MAILBOX, options({ aiBudget: budget }));
    expect(h.statusAi.readStatus).not.toHaveBeenCalled();
    expect(budget.remaining).toBe(5);
    expect(h.deliveries.recordScanned).toHaveBeenCalledWith(USER, E1);
  });

  it("a failing provider check is a no, not a failed email", async () => {
    const h = setup({ [E1]: { ...UNREADABLE, fromDomain: "ups.com" } });
    h.statusAi.canAnswerNow.mockRejectedValue(new Error("down"));
    const result = await h.service.scanMailbox(USER, MAILBOX, options());
    expect(h.statusAi.readStatus).not.toHaveBeenCalled();
    expect(result).toMatchObject({ scanned: 1, failed: 0 });
  });
});

describe("rescanEmail: a person reprocessed one email (spec section 13)", () => {
  it("reopens the email, then reads and records it as the pass does, AI fallback included", async () => {
    const h = setup({ [E1]: UNREADABLE });
    h.deliveries.matchInputFor.mockResolvedValue(
      matchInput({ receiptTransactionId: TX }),
    );
    const aiBudget = { remaining: 1 };
    await h.service.rescanEmail(USER, E1, { aiMode: "on_demand", aiBudget });

    expect(h.deliveries.reopenForRescan).toHaveBeenCalledWith(USER, E1);
    expect(
      h.deliveries.reopenForRescan.mock.invocationCallOrder[0],
    ).toBeLessThan(h.deliveries.recordEmailEvent.mock.invocationCallOrder[0]);
    expect(h.deliveries.recordEmailEvent).toHaveBeenCalledWith(USER, E1, {
      status: "delivered",
      trackingNumber: null,
      detectedBy: "ai",
    });
    expect(aiBudget.remaining).toBe(0);
    // One email, not the mailbox: no selection and no rematch of the rest.
    expect(h.deliveries.rematchUnmatched).not.toHaveBeenCalled();
  });

  it("reads only the email the person named: no selection of the mailbox", async () => {
    const h = setup({ [E1]: SHIPPED });
    await h.service.rescanEmail(USER, E1, {
      aiMode: "off",
      aiBudget: { remaining: 0 },
    });
    expect(h.deliveries.recordEmailEvent).toHaveBeenCalledWith(USER, E1, {
      status: "in_transit",
      trackingNumber: "1Z999AA10123456784",
      detectedBy: "rules",
    });
    const selected = h.db.query.mock.calls.some(([sql]) =>
      String(sql).includes("delivery_scanned_at IS NULL"),
    );
    expect(selected).toBe(false);
  });

  it.each(["tracked", "skipped", "missing"] as const)(
    "reads nothing more when the email is %s",
    async (outcome) => {
      const h = setup({ [E1]: SHIPPED });
      h.deliveries.reopenForRescan.mockResolvedValue(outcome);
      await h.service.rescanEmail(USER, E1, {
        aiMode: "on_demand",
        aiBudget: { remaining: 1 },
      });
      expect(h.deliveries.recordEmailEvent).not.toHaveBeenCalled();
      expect(h.deliveries.recordScanned).not.toHaveBeenCalled();
      expect(h.statusAi.readStatus).not.toHaveBeenCalled();
    },
  );
});
