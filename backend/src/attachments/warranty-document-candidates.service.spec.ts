import { NotFoundException } from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { WarrantyDocumentCandidatesService } from "./warranty-document-candidates.service";

jest.mock("../common/db/scoped-db", () => ({ withScopedDb: jest.fn() }));

describe("WarrantyDocumentCandidatesService", () => {
  let query: jest.Mock;
  let warranties: { id: string }[];
  let rows: Record<string, unknown>[];
  let service: WarrantyDocumentCandidatesService;

  const row = (patch: Record<string, unknown> = {}) => ({
    id: "a1",
    transaction_id: "tx-1",
    warranty_id: null,
    document_kind: "other",
    filename: "receipt.pdf",
    content_type: "application/pdf",
    byte_size: "2048",
    created_at: new Date("2026-11-01T10:00:00Z"),
    orig_id: null,
    tx_date: "2026-10-31",
    tx_payee: "Hardware Store",
    tx_description: "Drill",
    tx_amount: "-129.99000000",
    tx_currency: "CAD",
    w_name: null,
    w_purchase_date: null,
    ...patch,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    warranties = [{ id: "w-1" }];
    rows = [];
    query = jest.fn((sql: string) =>
      Promise.resolve(
        sql.includes("FROM warranties WHERE") ? warranties : rows,
      ),
    );
    (withScopedDb as jest.Mock).mockImplementation(
      (_dataSource: DataSource, fn: (m: EntityManager) => unknown) =>
        fn({ query } as unknown as EntityManager),
    );
    service = new WarrantyDocumentCandidatesService({} as DataSource);
  });

  it("answers not found for a warranty that is not the reader's, reading no documents", async () => {
    warranties = [];
    await expect(service.list("owner", "w-1", {})).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][1]).toEqual(["w-1", "owner"]);
  });

  it("labels a transaction's document with its purchase, the amount a number", async () => {
    rows = [row()];
    const page = await service.list("owner", "w-1", {});
    expect(page).toEqual({
      hasMore: false,
      data: [
        {
          id: "a1",
          transactionId: "tx-1",
          warrantyId: null,
          documentKind: "other",
          filename: "receipt.pdf",
          contentType: "application/pdf",
          byteSize: 2048,
          createdAt: "2026-11-01T10:00:00.000Z",
          originalAttachmentId: null,
          source: {
            kind: "transaction",
            transactionId: "tx-1",
            date: "2026-10-31",
            payeeName: "Hardware Store",
            description: "Drill",
            amount: -129.99,
            currencyCode: "CAD",
          },
        },
      ],
    });
  });

  it("labels another warranty's document with that warranty", async () => {
    rows = [
      row({
        transaction_id: null,
        warranty_id: "w-2",
        document_kind: "manual",
        w_name: "Dishwasher",
        w_purchase_date: "2025-06-01",
        tx_date: null,
        tx_payee: null,
        tx_description: null,
        tx_amount: null,
        tx_currency: null,
      }),
    ];
    const page = await service.list("owner", "w-1", {});
    expect(page.data[0].source).toEqual({
      kind: "warranty",
      warrantyId: "w-2",
      name: "Dishwasher",
      purchaseDate: "2025-06-01",
    });
    expect(page.data[0].documentKind).toBe("manual");
  });

  it("keeps an unknown amount unknown, never zero", async () => {
    rows = [row({ tx_amount: null, tx_date: null, tx_payee: null })];
    const page = await service.list("owner", "w-1", {});
    expect(page.data[0].source).toMatchObject({
      kind: "transaction",
      amount: null,
      date: null,
    });
  });

  it("asks for one row past the page and reports it as hasMore, never returning it", async () => {
    rows = [row({ id: "a1" }), row({ id: "a2" }), row({ id: "a3" })];
    const page = await service.list("owner", "w-1", { limit: 2, offset: 4 });
    expect(page.hasMore).toBe(true);
    expect(page.data.map((c) => c.id)).toEqual(["a1", "a2"]);
    expect(query.mock.calls[1][1]).toEqual(["owner", "w-1", 3, 4]);
  });

  it("leaves out what the warranty already lists, its linked purchase's attachments included", async () => {
    await service.list("owner", "w-1", {});
    const sql = query.mock.calls[1][0] as string;
    // The warranty's own rows and its purchase's, by content, through the
    // one reach fragment.
    expect(sql).toContain("NOT EXISTS");
    expect(sql).toContain("held.sha256 = ta.sha256");
    expect(sql).toContain("reach_p.transaction_id");
    // The reader's own private documents only: never a shared group's.
    expect(sql).toContain("ta.user_id = $1");
    expect(sql).toContain(
      "(ta.transaction_id IS NOT NULL OR ta.warranty_id IS NOT NULL)",
    );
    expect(sql).toContain("original_of_attachment_id IS NULL");
  });

  it("matches a search as an escaped, case-insensitive pattern", async () => {
    await service.list("owner", "w-1", { q: "  50%_off  " });
    const [sql, params] = query.mock.calls[1] as [string, unknown[]];
    expect(params[4]).toBe("%50\\%\\_off%");
    expect(sql).toContain("ta.filename ILIKE $5");
    expect(sql).toContain("sw.name ILIKE $5");
  });

  it("adds no search clause for a blank search", async () => {
    await service.list("owner", "w-1", { q: "   " });
    const [sql, params] = query.mock.calls[1] as [string, unknown[]];
    expect(sql).not.toContain("ILIKE");
    expect(params).toHaveLength(4);
  });
});
