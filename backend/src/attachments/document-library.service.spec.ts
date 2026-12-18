import { DataSource, EntityManager } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import {
  DocumentLibraryRow,
  DocumentLibraryService,
  DocumentLibrarySummaryRow,
  toParent,
  toSummary,
} from "./document-library.service";
import type {
  AttachmentObjectLocation,
  AttachmentStorageProvider,
} from "./storage/attachment-storage.interface";
import { AttachmentStorageRegistry } from "./storage/attachment-storage.registry";

jest.mock("../common/db/scoped-db", () => ({ withScopedDb: jest.fn() }));

const ID = "0f3c9a2e-1111-4222-8333-444455556666";
/** An administrator's read: the only one shown storage paths. */
const ADMIN = { revealPaths: true };
const MEMBER = { revealPaths: false };

function store(
  name: string,
  locate: (key: string) => AttachmentObjectLocation | null,
  addressable = true,
): jest.Mocked<AttachmentStorageProvider> {
  return {
    name,
    addressable,
    save: jest.fn(),
    load: jest.fn(),
    delete: jest.fn(),
    locate: jest.fn(locate),
  };
}

const emptyLabels = {
  transaction_id: null,
  warranty_id: null,
  account_id: null,
  account_statement_id: null,
  shared_group_id: null,
  shared_entry_id: null,
  tx_date: null,
  tx_payee: null,
  tx_amount: null,
  tx_currency: null,
  tx_account_id: null,
  tx_account_name: null,
  tx_investment_id: null,
  w_name: null,
  acc_name: null,
  st_account_id: null,
  st_account_name: null,
  st_date: null,
  sg_name: null,
  se_group_id: null,
  se_group_name: null,
  se_title: null,
  se_date: null,
};

function row(patch: Partial<DocumentLibraryRow> = {}): DocumentLibraryRow {
  return {
    id: ID,
    filename: "receipt.pdf",
    content_type: "application/pdf",
    byte_size: "2048",
    document_kind: "other",
    created_at: "2026-11-01T10:00:00.000Z",
    storage_provider: "database",
    storage_key: ID,
    parent_kind: "transaction",
    ...emptyLabels,
    transaction_id: "tx-1",
    orig_id: null,
    orig_byte_size: null,
    ...patch,
  };
}

describe("DocumentLibraryService", () => {
  let query: jest.Mock;
  let countRows: Array<{ total: string }>;
  let pageRows: DocumentLibraryRow[];
  let summaryRows: DocumentLibrarySummaryRow[];
  let database: jest.Mocked<AttachmentStorageProvider>;
  let local: jest.Mocked<AttachmentStorageProvider>;
  let service: DocumentLibraryService;

  beforeEach(() => {
    jest.clearAllMocks();
    countRows = [{ total: "0" }];
    pageRows = [];
    summaryRows = [];
    query = jest.fn((sql: string) =>
      Promise.resolve(
        sql.includes("WITH docs AS")
          ? summaryRows
          : sql.includes("COUNT(*) AS total")
            ? countRows
            : pageRows,
      ),
    );
    (withScopedDb as jest.Mock).mockImplementation(
      (_dataSource: DataSource, fn: (m: EntityManager) => unknown) =>
        fn({ query } as unknown as EntityManager),
    );
    database = store("database", () => null);
    local = store("local", (key) => ({
      path: `/data/attachments/${key.slice(0, 2)}/${key.slice(2, 4)}/${key}`,
      pathKind: "container",
    }));
    service = new DocumentLibraryService(
      {} as DataSource,
      new AttachmentStorageRegistry(database, [database, local]),
    );
  });

  describe("list", () => {
    it("scopes both statements to the caller and pages with the defaults", async () => {
      countRows = [{ total: "30" }];
      pageRows = [row()];

      const page = await service.list("user-1", {}, ADMIN);

      expect(query).toHaveBeenCalledTimes(2);
      const [countSql, countParams] = query.mock.calls[0];
      const [pageSql, pageParams] = query.mock.calls[1];
      expect(countSql).toContain("ta.user_id = $1");
      expect(countSql).toContain("ta.original_of_attachment_id IS NULL");
      expect(countParams).toEqual(["user-1"]);
      expect(pageSql).toContain("ta.user_id = $1");
      expect(pageSql).toContain("ta.original_of_attachment_id IS NULL");
      expect(pageSql).toContain("LIMIT $2 OFFSET $3");
      expect(pageParams).toEqual(["user-1", 25, 0]);
      expect(pageSql).toContain("ORDER BY ta.created_at DESC, ta.id DESC");
      expect(page.pagination).toEqual({
        page: 1,
        limit: 25,
        total: 30,
        totalPages: 2,
        hasMore: true,
      });
    });

    it("binds the search as an escaped contains pattern, never into the SQL text", async () => {
      await service.list(
        "user-1",
        {
          search: "  50%_off\\x  ",
          page: 3,
          limit: 10,
        },
        ADMIN,
      );

      const [countSql, countParams] = query.mock.calls[0];
      const [pageSql, pageParams] = query.mock.calls[1];
      expect(countSql).toContain("ta.filename ILIKE $2");
      expect(countParams).toEqual(["user-1", "%50\\%\\_off\\\\x%"]);
      expect(pageSql).toContain("ta.filename ILIKE $2");
      expect(pageSql).toContain("LIMIT $3 OFFSET $4");
      expect(pageParams).toEqual(["user-1", "%50\\%\\_off\\\\x%", 10, 20]);
      expect(pageSql).not.toContain("50");
    });

    it("derives the parent kind from every parent column", async () => {
      await service.list("user-1", {}, ADMIN);
      const pageSql: string = query.mock.calls[1][0];
      for (const [column, kind] of [
        ["transaction_id", "transaction"],
        ["warranty_id", "warranty"],
        ["account_id", "account"],
        ["account_statement_id", "account-statement"],
        ["shared_group_id", "shared-group"],
        ["shared_entry_id", "shared-entry"],
      ]) {
        expect(pageSql).toContain(
          `WHEN ta.${column} IS NOT NULL THEN '${kind}'`,
        );
      }
    });

    // The register sends a cash leg's edit to /investments; the library reads
    // the link from the same column the register's investmentLinkMap does.
    it("reads a transaction's investment link from investment_transactions", async () => {
      await service.list("user-1", {}, ADMIN);
      expect(query.mock.calls[1][0]).toContain(
        "(SELECT it.id FROM investment_transactions it WHERE it.transaction_id = t.id ORDER BY it.id LIMIT 1) AS tx_investment_id",
      );
    });

    it("ignores a blank search", async () => {
      await service.list("user-1", { search: "   " }, ADMIN);
      expect(query.mock.calls[0][0]).not.toContain("ILIKE");
      expect(query.mock.calls[0][1]).toEqual(["user-1"]);
    });

    it("filters by the parent kind's own column", async () => {
      await service.list("user-1", { parentKind: "account-statement" }, ADMIN);
      expect(query.mock.calls[0][0]).toContain(
        "ta.account_statement_id IS NOT NULL",
      );
      expect(query.mock.calls[1][0]).toContain(
        "ta.account_statement_id IS NOT NULL",
      );
    });

    it.each([
      ["createdAt", "asc", "ta.created_at ASC, ta.id ASC"],
      ["filename", "desc", "LOWER(ta.filename) DESC, ta.id DESC"],
      ["byteSize", "asc", "ta.byte_size ASC, ta.id ASC"],
      ["contentType", "desc", "ta.content_type DESC, ta.id DESC"],
    ] as const)(
      "orders by the whitelisted %s %s with an id tiebreak",
      async (sort, order, expected) => {
        await service.list("user-1", { sort, order }, ADMIN);
        expect(query.mock.calls[1][0]).toContain(`ORDER BY ${expected}`);
      },
    );

    it("maps a row: numbers at the boundary, the scan original folded in, the location from the row's own provider", async () => {
      pageRows = [
        row({
          storage_provider: "local",
          orig_id: "orig-1",
          orig_byte_size: "4096",
          document_kind: "receipt",
          tx_date: "2026-10-31",
          tx_payee: "Hardware Store",
          tx_amount: "-129.99000000",
          tx_currency: "CAD",
          tx_account_id: "acc-1",
          tx_account_name: "Chequing",
          tx_investment_id: "inv-1",
        }),
      ];
      countRows = [{ total: "1" }];

      const { data } = await service.list("user-1", {}, ADMIN);

      expect(data).toEqual([
        {
          id: ID,
          filename: "receipt.pdf",
          contentType: "application/pdf",
          byteSize: 2048,
          originalAttachmentId: "orig-1",
          originalByteSize: 4096,
          documentKind: "receipt",
          createdAt: "2026-11-01T10:00:00.000Z",
          location: {
            provider: "local",
            path: `/data/attachments/0f/3c/${ID}`,
            pathKind: "container",
            pathWithheld: false,
          },
          parent: {
            kind: "transaction",
            id: "tx-1",
            date: "2026-10-31",
            payeeName: "Hardware Store",
            amount: -129.99,
            currencyCode: "CAD",
            accountId: "acc-1",
            accountName: "Chequing",
            linkedInvestmentTransactionId: "inv-1",
          },
        },
      ]);
      expect(local.locate).toHaveBeenCalledWith(ID);
      expect(database.locate).not.toHaveBeenCalled();
    });

    // A storage path describes the server's filesystem or bucket: only an
    // administrator sees one, and for anyone else nothing is even asked.
    it("withholds every path from a non-administrator without asking a provider", async () => {
      pageRows = [
        row({ id: "a1", storage_provider: "local" }),
        row({ id: "a2", storage_provider: "database" }),
      ];

      const { data } = await service.list("user-1", {}, MEMBER);

      expect(data.map((item) => item.location)).toEqual([
        { provider: "local", path: null, pathKind: null, pathWithheld: true },
        {
          provider: "database",
          path: null,
          pathKind: null,
          pathWithheld: true,
        },
      ]);
      expect(local.locate).not.toHaveBeenCalled();
      expect(database.locate).not.toHaveBeenCalled();
    });

    it("answers no path for the database provider and for a provider this deployment lacks", async () => {
      pageRows = [
        row({ id: "a1", storage_provider: "database" }),
        row({ id: "a2", storage_provider: "s3" }),
      ];

      const { data } = await service.list("user-1", {}, ADMIN);

      expect(data.map((item) => item.location)).toEqual([
        {
          provider: "database",
          path: null,
          pathKind: null,
          pathWithheld: false,
        },
        { provider: "s3", path: null, pathKind: null, pathWithheld: false },
      ]);
      expect(data.map((item) => item.originalByteSize)).toEqual([null, null]);
    });
  });

  describe("summary", () => {
    it("reads every figure in one statement scoped to the caller", async () => {
      summaryRows = [
        {
          total_items: "3",
          total_bytes: "7000",
          scan_count: "1",
          scan_bytes: "4000",
          by_content_type: [
            { content_type: "image/jpeg", count: 2, bytes: 6000 },
            { content_type: "application/pdf", count: 1, bytes: "1000" },
          ],
          by_parent_kind: [
            { kind: "transaction", count: 2, bytes: 6500 },
            { kind: "warranty", count: 1, bytes: 500 },
          ],
          by_storage_provider: [
            { provider: "database", count: 3, bytes: 3000 },
            { provider: "local", count: 1, bytes: 4000 },
          ],
          largest: { id: "a1", filename: "scan.jpg", byteSize: 1500 },
        },
      ];

      const summary = await service.summary("user-1");

      expect(query).toHaveBeenCalledTimes(1);
      const [sql, params] = query.mock.calls[0];
      expect(params).toEqual(["user-1"]);
      expect(sql).toContain("WHERE ta.user_id = $1");
      expect(summary).toEqual({
        totalItems: 3,
        totalBytes: 7000,
        scanOriginals: { count: 1, bytes: 4000 },
        byContentType: [
          { contentType: "image/jpeg", count: 2, bytes: 6000 },
          { contentType: "application/pdf", count: 1, bytes: 1000 },
        ],
        byParentKind: [
          { kind: "transaction", count: 2, bytes: 6500 },
          { kind: "warranty", count: 1, bytes: 500 },
        ],
        byStorageProvider: [
          { provider: "database", count: 3, bytes: 3000 },
          { provider: "local", count: 1, bytes: 4000 },
        ],
        activeStorageProvider: "database",
        largest: { id: "a1", filename: "scan.jpg", byteSize: 1500 },
      });
      // The invariants the client relies on hold through the mapping.
      const sum = (
        xs: Array<{ count: number; bytes: number }>,
        k: "count" | "bytes",
      ) => xs.reduce((acc, x) => acc + x[k], 0);
      expect(sum(summary.byContentType, "bytes")).toBe(summary.totalBytes);
      expect(sum(summary.byParentKind, "bytes")).toBe(summary.totalBytes);
      expect(sum(summary.byStorageProvider, "bytes")).toBe(summary.totalBytes);
      expect(sum(summary.byContentType, "count")).toBe(summary.totalItems);
      expect(sum(summary.byParentKind, "count")).toBe(summary.totalItems);
      expect(sum(summary.byStorageProvider, "count")).toBe(
        summary.totalItems + summary.scanOriginals.count,
      );
    });

    // Two bases: a document (a primary plus its scan original) for the type
    // and parent breakdowns, a stored file for the provider breakdown. The
    // statement must decide which rows are primaries with the shared
    // predicate, and fold each original's bytes into its document.
    it("counts documents for type and parent, files for provider", async () => {
      await service.summary("user-1");
      const sql: string = query.mock.calls[0][0];
      expect(sql).toContain(
        "ta.original_of_attachment_id IS NULL AS is_primary",
      );
      expect(sql).toContain("orig.original_of_attachment_id = ta.id");
      expect(sql).toContain("FROM docs WHERE NOT is_primary");
      expect(sql).toMatch(
        /SUM\(byte_size \+ orig_bytes\) AS bytes\s+FROM docs WHERE is_primary GROUP BY content_type/,
      );
      expect(sql).toMatch(
        /SUM\(byte_size \+ orig_bytes\) AS bytes\s+FROM docs WHERE is_primary GROUP BY parent_kind/,
      );
      expect(sql).toMatch(
        /SUM\(byte_size\) AS bytes\s+FROM docs GROUP BY storage_provider/,
      );
    });

    it("answers an empty library with zeros, empty lists and no largest", async () => {
      summaryRows = [
        {
          total_items: "0",
          total_bytes: "0",
          scan_count: "0",
          scan_bytes: "0",
          by_content_type: [],
          by_parent_kind: [],
          by_storage_provider: [],
          largest: null,
        },
      ];
      const expected = {
        totalItems: 0,
        totalBytes: 0,
        scanOriginals: { count: 0, bytes: 0 },
        byContentType: [],
        byParentKind: [],
        byStorageProvider: [],
        activeStorageProvider: "database",
        largest: null,
      };
      await expect(service.summary("user-1")).resolves.toEqual(expected);
      expect(toSummary(undefined, "database")).toEqual(expected);
    });

    it("names the active provider from the registry", async () => {
      service = new DocumentLibraryService(
        {} as DataSource,
        new AttachmentStorageRegistry(local, [database, local]),
      );
      await expect(service.summary("user-1")).resolves.toMatchObject({
        activeStorageProvider: "local",
      });
    });
  });
});

describe("toParent", () => {
  it.each([
    [
      "warranty",
      row({
        parent_kind: "warranty",
        transaction_id: null,
        warranty_id: "w-1",
        w_name: "Dishwasher",
      }),
      { kind: "warranty", id: "w-1", name: "Dishwasher" },
    ],
    [
      "account",
      row({
        parent_kind: "account",
        transaction_id: null,
        account_id: "acc-1",
        acc_name: "Savings",
      }),
      { kind: "account", id: "acc-1", name: "Savings" },
    ],
    [
      "account-statement",
      row({
        parent_kind: "account-statement",
        transaction_id: null,
        account_statement_id: "st-1",
        st_account_id: "acc-1",
        st_account_name: "Visa",
        st_date: "2026-11-30",
      }),
      {
        kind: "account-statement",
        id: "st-1",
        accountId: "acc-1",
        accountName: "Visa",
        statementDate: "2026-11-30",
      },
    ],
    [
      "shared-group",
      row({
        parent_kind: "shared-group",
        transaction_id: null,
        shared_group_id: "g-1",
        sg_name: "Cottage",
      }),
      { kind: "shared-group", id: "g-1", name: "Cottage" },
    ],
    [
      "shared-entry",
      row({
        parent_kind: "shared-entry",
        transaction_id: null,
        shared_entry_id: "e-1",
        se_group_id: "g-1",
        se_group_name: "Cottage",
        se_title: "Groceries",
        se_date: "2026-07-04",
      }),
      {
        kind: "shared-entry",
        id: "e-1",
        groupId: "g-1",
        groupName: "Cottage",
        title: "Groceries",
        entryDate: "2026-07-04",
      },
    ],
  ])("labels a %s document", (_kind, input, expected) => {
    expect(toParent(input)).toEqual(expected);
  });

  // A parent the reader cannot see under RLS (or one deleted concurrently)
  // comes back from the LEFT JOINs as NULLs: unknown, never "" or 0.
  it.each([
    [
      "transaction",
      row(),
      {
        kind: "transaction",
        id: "tx-1",
        date: null,
        payeeName: null,
        amount: null,
        currencyCode: null,
        accountId: null,
        accountName: null,
        linkedInvestmentTransactionId: null,
      },
    ],
    [
      "warranty",
      row({
        parent_kind: "warranty",
        transaction_id: null,
        warranty_id: "w-1",
      }),
      {
        kind: "warranty",
        id: "w-1",
        name: null,
      },
    ],
    [
      "account",
      row({
        parent_kind: "account",
        transaction_id: null,
        account_id: "acc-1",
      }),
      {
        kind: "account",
        id: "acc-1",
        name: null,
      },
    ],
    [
      "account-statement",
      row({
        parent_kind: "account-statement",
        transaction_id: null,
        account_statement_id: "st-1",
      }),
      {
        kind: "account-statement",
        id: "st-1",
        accountId: null,
        accountName: null,
        statementDate: null,
      },
    ],
    [
      "shared-group",
      row({
        parent_kind: "shared-group",
        transaction_id: null,
        shared_group_id: "g-1",
      }),
      {
        kind: "shared-group",
        id: "g-1",
        name: null,
      },
    ],
    [
      "shared-entry",
      row({
        parent_kind: "shared-entry",
        transaction_id: null,
        shared_entry_id: "e-1",
      }),
      {
        kind: "shared-entry",
        id: "e-1",
        groupId: null,
        groupName: null,
        title: null,
        entryDate: null,
      },
    ],
  ])(
    "leaves an unreadable %s parent's labels null",
    (_kind, input, expected) => {
      expect(toParent(input)).toEqual(expected);
    },
  );

  it("refuses a row with no parent kind rather than inventing one", () => {
    expect(() =>
      toParent(row({ parent_kind: null as unknown as "transaction" })),
    ).toThrow(/no parent kind/);
  });
});
