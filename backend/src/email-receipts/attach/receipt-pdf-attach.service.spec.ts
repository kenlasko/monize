import {
  BadRequestException,
  ConflictException,
  Logger,
  NotFoundException,
  UnsupportedMediaTypeException,
} from "@nestjs/common";
import type { EntityManager } from "typeorm";
import type { AttachmentsService } from "../../attachments/attachments.service";
import { MAX_ATTACHMENTS_PER_TRANSACTION } from "../../attachments/attachments.service";
import { createScopedDbMocks } from "../../test-helpers/scoped-db-testing";
import type {
  ImapMailboxClient,
  MailboxConnection,
  RereadMessage,
} from "../imap/imap-mailbox-client";
import { extractPdfParts } from "../imap/mail-text.util";
import {
  groupByUidValidity,
  MAX_ATTACH_ATTEMPTS,
  MAX_ATTACH_RECEIPTS_PER_RUN,
  ReceiptPdfAttachService,
  receiptPartOperationId,
  type DueReceipt,
} from "./receipt-pdf-attach.service";

jest.mock("../../common/db/scoped-db", () =>
  jest
    .requireActual("../../test-helpers/scoped-db-testing")
    .scopedDbMockModule(),
);
jest.mock("../imap/mail-text.util", () => ({
  extractPdfParts: jest.fn(),
}));

const USER = "0b9c6b1e-0f3a-4a55-9d57-0c5d3d9f1a11";
const MAILBOX = "mb-1";
const TX = "5c0a3c0e-6d0f-4f6e-9a54-2a8f0f5a1b01";
const R1 = "8a1d6f3e-2b4c-4c1a-9e7f-3d2b1a0c9f11";
const R2 = "8a1d6f3e-2b4c-4c1a-9e7f-3d2b1a0c9f22";
const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);

const conn: MailboxConnection = {
  host: "imap.example.com",
  port: 993,
  security: "tls",
  username: "receipts@example.com",
  auth: { kind: "password", password: "pw" },
  folder: "INBOX",
  allowPrivateHost: false,
};

interface DueRow {
  id: string;
  uid_validity: string;
  uid: string;
  pdf_parts: {
    index: number;
    filename: string;
    byteSize: number;
    sha256: string;
  }[];
  transaction_id: string;
  attachments_attempts: number;
}

const dueRow = (over: Partial<DueRow> = {}): DueRow => ({
  id: R1,
  uid_validity: "77",
  uid: "41",
  pdf_parts: [
    { index: 1, filename: "invoice.pdf", byteSize: 3, sha256: SHA_A },
  ],
  transaction_id: TX,
  attachments_attempts: 0,
  ...over,
});

const content = (index: number, sha256: string, filename = "x.pdf") => ({
  index,
  filename,
  byteSize: 3,
  sha256,
  content: Buffer.from(`pdf${index}`),
});

function setup() {
  const { manager, dataSource } = createScopedDbMocks();
  const state = {
    due: [] as DueRow[],
    applied: true,
    count: 0,
    retryRow: null as null | {
      pdf_parts: unknown;
      applied: boolean;
    },
  };
  manager.query.mockImplementation(async (sql: string) => {
    const text = String(sql);
    if (text.includes("JOIN LATERAL")) return state.due;
    if (text.includes("SELECT 1 AS ok"))
      return state.applied ? [{ ok: 1 }] : [];
    if (text.includes("COUNT(*)::text AS n"))
      return [{ n: String(state.count) }];
    if (text.includes("FOR UPDATE OF r")) {
      return state.retryRow ? [state.retryRow] : [];
    }
    return [];
  });
  const attachments = {
    create: jest.fn(
      async (
        _user: string,
        _parent: unknown,
        _file: unknown,
        _original: unknown,
        _kind: unknown,
        _op: unknown,
        precondition?: (m: EntityManager) => Promise<void>,
      ) => {
        if (precondition) await precondition(manager as never);
        return { id: "att" };
      },
    ),
  } as unknown as jest.Mocked<AttachmentsService>;
  const imap = {
    fetchByUids: jest.fn(
      async (): Promise<Map<string, RereadMessage>> =>
        new Map([["41", { kind: "found", source: Buffer.from("raw") }]]),
    ),
  } as unknown as jest.Mocked<ImapMailboxClient>;
  const service = new ReceiptPdfAttachService(
    dataSource as never,
    attachments,
    imap,
  );
  return { service, manager, state, attachments, imap };
}

const run = (h: ReturnType<typeof setup>, deadline = Date.now() + 60_000) =>
  h.service.run(USER, MAILBOX, conn, { maxBytes: 2_000_000, deadline });

/** The outcome UPDATE's parameters: [id, user, status, reason, attempts]. */
function recorded(h: ReturnType<typeof setup>): unknown[][] {
  return h.manager.query.mock.calls
    .filter((c) => String(c[0]).includes("SET attachments_status = $3"))
    .map((c) => c[1] as unknown[]);
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Logger.prototype, "warn").mockImplementation();
});
afterEach(() => jest.restoreAllMocks());

describe("receiptPartOperationId", () => {
  it("is a stable UUID per receipt, transaction and part, and differs when any of them does", () => {
    const id = receiptPartOperationId(R1, TX, 0);
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(id).toHaveLength(36);
    expect(receiptPartOperationId(R1, TX, 0)).toBe(id);
    expect(receiptPartOperationId(R1, TX, 1)).not.toBe(id);
    expect(receiptPartOperationId(R2, TX, 0)).not.toBe(id);
    expect(receiptPartOperationId(R1, R2, 0)).not.toBe(id);
  });
});

describe("groupByUidValidity", () => {
  it("groups by UIDVALIDITY, keeping the order inside each group", () => {
    const r = (id: string, uidValidity: string) =>
      ({ id, uidValidity }) as DueReceipt;
    expect(
      groupByUidValidity([r("a", "1"), r("b", "2"), r("c", "1")]).map((g) =>
        g.map((x) => x.id),
      ),
    ).toEqual([["a", "c"], ["b"]]);
  });
});

describe("ReceiptPdfAttachService.run", () => {
  it("does nothing, and connects to nothing, when no receipt is due", async () => {
    const h = setup();
    expect(await run(h)).toEqual({ receipts: 0, attached: 0 });
    expect(h.imap.fetchByUids).not.toHaveBeenCalled();
  });

  it("selects only applied receipts with a manifest and no final outcome, from a real mailbox UID, bounded", async () => {
    const h = setup();
    await run(h);
    const select = h.manager.query.mock.calls.find((c) =>
      String(c[0]).includes("JOIN LATERAL"),
    ) as [string, unknown[]];
    expect(select[0]).toContain("q.status = 'applied'");
    expect(select[0]).toContain("r.uid_validity <> 0");
    expect(select[0]).toContain("r.pdf_parts <> '[]'::jsonb");
    expect(select[0]).toContain(
      "(r.attachments_status IS NULL OR r.attachments_status = 'pending')",
    );
    // The settlement before its components within one approval.
    expect(select[0]).toContain("(q.email_receipt_id = r.id) DESC");
    expect(select[1]).toEqual([USER, MAILBOX, MAX_ATTACH_RECEIPTS_PER_RUN]);
  });

  it("reads the message again and attaches each PDF to the transaction with a deterministic key", async () => {
    const h = setup();
    h.state.due = [
      dueRow({
        pdf_parts: [
          { index: 1, filename: "invoice.pdf", byteSize: 3, sha256: SHA_A },
          { index: 3, filename: "terms.pdf", byteSize: 3, sha256: SHA_B },
        ],
      }),
    ];
    (extractPdfParts as jest.Mock).mockResolvedValue([
      content(1, SHA_A),
      content(3, SHA_B),
    ]);

    expect(await run(h)).toEqual({ receipts: 1, attached: 2 });

    expect(h.imap.fetchByUids).toHaveBeenCalledWith(
      conn,
      "77",
      ["41"],
      2_000_000,
    );
    expect(h.attachments.create).toHaveBeenCalledTimes(2);
    const [user, parent, file, original, kind, op] =
      h.attachments.create.mock.calls[0];
    expect(user).toBe(USER);
    expect(parent).toEqual({ kind: "transaction", id: TX });
    expect(file).toEqual({
      originalname: "invoice.pdf",
      buffer: Buffer.from("pdf1"),
      size: 4,
    });
    expect(original).toBeUndefined();
    expect(kind).toBe("other");
    expect(op).toBe(receiptPartOperationId(R1, TX, 1));
    expect(h.attachments.create.mock.calls[1][5]).toBe(
      receiptPartOperationId(R1, TX, 3),
    );
    expect(recorded(h)).toEqual([[R1, USER, "attached", null, 0]]);
  });

  it("only records an outcome over a receipt still waiting", async () => {
    const h = setup();
    h.state.due = [dueRow()];
    (extractPdfParts as jest.Mock).mockResolvedValue([content(1, SHA_A)]);
    await run(h);
    const update = h.manager.query.mock.calls.find((c) =>
      String(c[0]).includes("SET attachments_status = $3"),
    ) as [string, unknown[]];
    expect(update[0]).toContain(
      "(attachments_status IS NULL OR attachments_status = 'pending')",
    );
  });

  it("a message gone from the mailbox is unavailable, and nothing is written", async () => {
    const h = setup();
    h.state.due = [dueRow()];
    h.imap.fetchByUids.mockResolvedValue(new Map([["41", { kind: "gone" }]]));
    await run(h);
    expect(h.attachments.create).not.toHaveBeenCalled();
    expect(recorded(h)).toEqual([[R1, USER, "unavailable", "message_gone", 0]]);
  });

  it("a message the mailbox no longer answered about is unavailable too", async () => {
    const h = setup();
    h.state.due = [dueRow()];
    h.imap.fetchByUids.mockResolvedValue(new Map());
    await run(h);
    expect(recorded(h)).toEqual([[R1, USER, "unavailable", "message_gone", 0]]);
  });

  it("a message now over the size cap, or one that no longer parses, fails without writing", async () => {
    const h = setup();
    h.state.due = [dueRow()];
    h.imap.fetchByUids.mockResolvedValue(
      new Map([["41", { kind: "too_large" }]]),
    );
    await run(h);
    h.imap.fetchByUids.mockResolvedValue(
      new Map([["41", { kind: "found", source: Buffer.from("raw") }]]),
    );
    (extractPdfParts as jest.Mock).mockRejectedValue(new Error("bad mime"));
    await run(h);
    expect(h.attachments.create).not.toHaveBeenCalled();
    expect(recorded(h)).toEqual([
      [R1, USER, "failed", "part_rejected", 0],
      [R1, USER, "failed", "part_rejected", 0],
    ]);
  });

  it("a part whose hash differs from the manifest is not attached and the rest are", async () => {
    const h = setup();
    h.state.due = [
      dueRow({
        pdf_parts: [
          { index: 1, filename: "a.pdf", byteSize: 3, sha256: SHA_A },
          { index: 2, filename: "b.pdf", byteSize: 3, sha256: SHA_B },
        ],
      }),
    ];
    (extractPdfParts as jest.Mock).mockResolvedValue([
      content(1, SHA_A),
      content(2, "c".repeat(64)),
    ]);
    expect(await run(h)).toEqual({ receipts: 1, attached: 1 });
    expect(h.attachments.create).toHaveBeenCalledTimes(1);
    expect(recorded(h)).toEqual([[R1, USER, "partial", "part_rejected", 0]]);
  });

  it("a part the upload refuses (too large, not a PDF, key reused) is reported, and nothing else stops", async () => {
    const h = setup();
    h.state.due = [
      dueRow({
        pdf_parts: [
          { index: 1, filename: "a.pdf", byteSize: 3, sha256: SHA_A },
          { index: 2, filename: "b.pdf", byteSize: 3, sha256: SHA_B },
        ],
      }),
    ];
    (extractPdfParts as jest.Mock).mockResolvedValue([
      content(1, SHA_A),
      content(2, SHA_B),
    ]);
    h.attachments.create
      .mockRejectedValueOnce(new UnsupportedMediaTypeException("no"))
      .mockResolvedValueOnce({ id: "att" } as never);
    await run(h);
    expect(recorded(h)).toEqual([[R1, USER, "partial", "part_rejected", 0]]);

    h.attachments.create.mockRejectedValue(new ConflictException("reused"));
    await run(h);
    expect(recorded(h)[1]).toEqual([R1, USER, "failed", "part_rejected", 0]);
  });

  it("a transaction at the attachment cap refuses before any write and stops the receipt", async () => {
    const h = setup();
    h.state.due = [
      dueRow({
        pdf_parts: [
          { index: 1, filename: "a.pdf", byteSize: 3, sha256: SHA_A },
          { index: 2, filename: "b.pdf", byteSize: 3, sha256: SHA_B },
        ],
      }),
    ];
    (extractPdfParts as jest.Mock).mockResolvedValue([
      content(1, SHA_A),
      content(2, SHA_B),
    ]);
    h.state.count = MAX_ATTACHMENTS_PER_TRANSACTION - 1;
    let created = 0;
    h.attachments.create.mockImplementation(async (...args: unknown[]) => {
      const precondition = args[6] as (m: EntityManager) => Promise<void>;
      await precondition(h.manager as never);
      created++;
      h.state.count++;
      return { id: "att" } as never;
    });
    expect(await run(h)).toEqual({ receipts: 1, attached: 1 });
    expect(created).toBe(1);
    expect(h.attachments.create).toHaveBeenCalledTimes(2);
    expect(recorded(h)).toEqual([[R1, USER, "partial", "attachment_cap", 0]]);
  });

  it("re-checks under the lock that the email's request is still applied on this transaction", async () => {
    const h = setup();
    h.state.due = [dueRow()];
    (extractPdfParts as jest.Mock).mockResolvedValue([content(1, SHA_A)]);
    await run(h);
    const check = h.manager.query.mock.calls.find((c) =>
      String(c[0]).includes("SELECT 1 AS ok"),
    ) as [string, unknown[]];
    expect(check[0]).toContain("q.status = 'applied'");
    expect(check[1]).toEqual([R1, USER, TX]);
  });

  it("a transaction deleted or an email re-linked since the selection writes nothing and goes back to not run", async () => {
    const h = setup();
    h.state.due = [dueRow()];
    (extractPdfParts as jest.Mock).mockResolvedValue([content(1, SHA_A)]);
    h.state.applied = false;
    let written = 0;
    h.attachments.create.mockImplementation(async (...args: unknown[]) => {
      await (args[6] as (m: EntityManager) => Promise<void>)(
        h.manager as never,
      );
      written++;
      return { id: "att" } as never;
    });
    expect(await run(h)).toEqual({ receipts: 1, attached: 0 });
    expect(written).toBe(0);
    expect(recorded(h)).toEqual([[R1, USER, null, null, 0]]);

    h.attachments.create.mockRejectedValue(
      new NotFoundException("Transaction not found"),
    );
    await run(h);
    expect(recorded(h)[1]).toEqual([R1, USER, null, null, 0]);
  });

  it("a storage or database failure keeps the receipt waiting with one more attempt", async () => {
    const h = setup();
    h.state.due = [dueRow({ attachments_attempts: 2 })];
    (extractPdfParts as jest.Mock).mockResolvedValue([content(1, SHA_A)]);
    h.attachments.create.mockRejectedValue(new Error("s3 timeout"));
    await run(h);
    expect(recorded(h)).toEqual([[R1, USER, "pending", null, 3]]);
  });

  it("a mailbox that cannot be read keeps every receipt waiting, then fails it after the last attempt", async () => {
    const h = setup();
    h.state.due = [
      dueRow(),
      dueRow({
        id: R2,
        uid: "42",
        attachments_attempts: MAX_ATTACH_ATTEMPTS - 1,
      }),
    ];
    h.imap.fetchByUids.mockRejectedValue(new Error("connection refused"));
    await run(h);
    expect(h.attachments.create).not.toHaveBeenCalled();
    expect(recorded(h)).toEqual([
      [R1, USER, "pending", null, 1],
      [R2, USER, "failed", "mailbox_unreachable", MAX_ATTACH_ATTEMPTS],
    ]);
  });

  it("opens one session per UIDVALIDITY", async () => {
    const h = setup();
    h.state.due = [dueRow(), dueRow({ id: R2, uid_validity: "78", uid: "9" })];
    h.imap.fetchByUids.mockResolvedValue(new Map());
    await run(h);
    expect(h.imap.fetchByUids.mock.calls.map((c) => [c[1], c[2]])).toEqual([
      ["77", ["41"]],
      ["78", ["9"]],
    ]);
  });

  it("starts nothing once the deadline has passed", async () => {
    const h = setup();
    h.state.due = [dueRow()];
    expect(await run(h, Date.now() - 1)).toEqual({ receipts: 0, attached: 0 });
    expect(h.imap.fetchByUids).not.toHaveBeenCalled();
    expect(recorded(h)).toEqual([]);
  });
});

describe("ReceiptPdfAttachService.retry (Attach again)", () => {
  it("puts a settled receipt back to waiting with its attempts reset", async () => {
    const h = setup();
    h.state.retryRow = {
      pdf_parts: [{ index: 0, filename: "a.pdf", byteSize: 1, sha256: SHA_A }],
      applied: true,
    };
    await h.service.retry(USER, R1);
    const update = h.manager.query.mock.calls.find((c) =>
      String(c[0]).includes("SET attachments_status = 'pending'"),
    ) as [string, unknown[]];
    expect(update[0]).toContain(
      "attachments_status IN ('partial', 'unavailable', 'failed')",
    );
    expect(update[1]).toEqual([R1, USER]);
  });

  it("is a 404 for an email that is not the caller's, and writes nothing", async () => {
    const h = setup();
    await expect(h.service.retry(USER, R1)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(
      h.manager.query.mock.calls.some((c) =>
        String(c[0]).includes("UPDATE email_receipts"),
      ),
    ).toBe(false);
  });

  it.each([null, []])(
    "is a 400 for an email with no PDF (manifest %j), and writes nothing",
    async (parts) => {
      const h = setup();
      h.state.retryRow = { pdf_parts: parts, applied: true };
      await expect(h.service.retry(USER, R1)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(
        h.manager.query.mock.calls.some((c) =>
          String(c[0]).includes("UPDATE email_receipts"),
        ),
      ).toBe(false);
    },
  );

  it("is a 409 for an email whose proposal is not applied, and writes nothing", async () => {
    const h = setup();
    h.state.retryRow = {
      pdf_parts: [{ index: 0, filename: "a.pdf", byteSize: 1, sha256: SHA_A }],
      applied: false,
    };
    await expect(h.service.retry(USER, R1)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(
      h.manager.query.mock.calls.some((c) =>
        String(c[0]).includes("UPDATE email_receipts"),
      ),
    ).toBe(false);
  });
});
