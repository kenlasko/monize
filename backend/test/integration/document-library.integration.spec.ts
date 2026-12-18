import { randomUUID } from "crypto";
import { DataSource } from "typeorm";

import { DocumentLibraryService } from "@/attachments/document-library.service";
import type { AttachmentStorageProvider } from "@/attachments/storage/attachment-storage.interface";
import { AttachmentStorageRegistry } from "@/attachments/storage/attachment-storage.registry";
import { withUserContext } from "@/common/db/with-context";
import { ExchangeRateService } from "@/currencies/exchange-rate.service";
import { SharedExpensesModule } from "@/shared-expenses/shared-expenses.module";
import { SharedEntriesService } from "@/shared-expenses/shared-entries.service";
import { SharedGroupsService } from "@/shared-expenses/shared-groups.service";
import { SharedInvitationsService } from "@/shared-expenses/shared-invitations.service";

import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";

/** The controller's `revealPaths`, as it decides it from the JWT's role. */
const ADMIN = { revealPaths: true };
const MEMBER = { revealPaths: false };

const fakeStore = (
  name: string,
  locate: AttachmentStorageProvider["locate"],
): AttachmentStorageProvider => ({
  name,
  addressable: true,
  locate,
  save: async () => undefined,
  load: async () => Buffer.alloc(0),
  delete: async () => undefined,
});

/**
 * Settings > Documents against a real PostgreSQL under RLS enforcement: the
 * page and summary SQL (eleven LEFT JOINs, a JSON aggregate) run as the
 * unprivileged runtime role, so a column typo, a join that drops a row, a
 * summary that breaks its own invariants, or another user's row leaking in
 * fails here rather than in a mocked `query`.
 */
describe("Document library under RLS enforcement", () => {
  jest.setTimeout(240000);

  let harness: EnforcedIntegrationHarness;
  /** The table owner: seeds and inspects. Never the connection under test. */
  let db: DataSource;
  let library: DocumentLibraryService;

  let aliceId: string;
  let bobId: string;
  let aliceAccountId: string;
  let aliceTxId: string;
  let warrantyId: string;
  let statementId: string;
  let bobTxId: string;

  const attach = async (
    userId: string,
    parent: Record<string, string>,
    filename: string,
    contentType: string,
    byteSize: number,
    provider: string,
    originalOf: string | null = null,
  ): Promise<string> => {
    const columns = Object.keys(parent);
    const [row] = await db.query(
      `INSERT INTO transaction_attachments
         (user_id, ${columns.join(", ")}, filename, content_type, byte_size,
          sha256, storage_provider, storage_key, original_of_attachment_id)
       VALUES ($1, ${columns.map((_c, i) => `$${i + 2}`).join(", ")},
               $${columns.length + 2}, $${columns.length + 3}, $${columns.length + 4},
               repeat('a', 64), $${columns.length + 5}, gen_random_uuid()::text,
               $${columns.length + 6})
       RETURNING id`,
      [
        userId,
        ...Object.values(parent),
        filename,
        contentType,
        byteSize,
        provider,
        originalOf,
      ],
    );
    return row.id;
  };

  const previousEncryptionKey = process.env.ENCRYPTION_KEY;

  beforeAll(async () => {
    // The shared-expenses module is loaded for its services alone, to build a
    // real group with a second member (the fixture shared-expenses.integration
    // uses); it needs an encryption key and asks for no live rate.
    process.env.ENCRYPTION_KEY = "document-library-integration-key-32-chars";
    harness = await createEnforcedIntegrationModule([SharedExpensesModule]);
    jest
      .spyOn(harness.module.get(ExchangeRateService), "getRateForDate")
      .mockResolvedValue(null);
    db = harness.owner;

    const database = fakeStore("database", () => null);
    const local = fakeStore("local", (key) => ({
      path: `/data/attachments/${key}`,
      pathKind: "container",
    }));
    library = new DocumentLibraryService(
      harness.app,
      new AttachmentStorageRegistry(database, [database, local]),
    );

    aliceId = (await createTestUserDirect(db, { firstName: "Alice" })).id;
    bobId = (await createTestUserDirect(db, { firstName: "Bob" })).id;
    await db.query(
      `INSERT INTO currencies (code, name, symbol) VALUES ('USD', 'US Dollar', '$')
       ON CONFLICT DO NOTHING`,
    );
    const account = async (userId: string, name: string): Promise<string> => {
      const [row] = await db.query(
        `INSERT INTO accounts (user_id, name, account_type, currency_code,
                               current_balance, opening_balance)
         VALUES ($1, $2, 'CHEQUING', 'USD', 0, 0) RETURNING id`,
        [userId, name],
      );
      return row.id;
    };
    aliceAccountId = await account(aliceId, "Chequing");
    const bobAccountId = await account(bobId, "Bob's Chequing");
    const [payee] = await db.query(
      `INSERT INTO payees (user_id, name) VALUES ($1, 'Hardware Store') RETURNING id`,
      [aliceId],
    );
    const [tx] = await db.query(
      `INSERT INTO transactions (user_id, account_id, payee_id, amount,
                                 transaction_date, currency_code)
       VALUES ($1, $2, $3, -129.99, '2026-10-31', 'USD') RETURNING id`,
      [aliceId, aliceAccountId, payee.id],
    );
    aliceTxId = tx.id;
    const [bobTx] = await db.query(
      `INSERT INTO transactions (user_id, account_id, amount, transaction_date,
                                 currency_code, payee_name)
       VALUES ($1, $2, -5, '2026-10-01', 'USD', 'Bob Payee') RETURNING id`,
      [bobId, bobAccountId],
    );
    bobTxId = bobTx.id;
    const [warranty] = await db.query(
      `INSERT INTO warranties (user_id, name, purchase_date, expires_on)
       VALUES ($1, 'Dishwasher', '2026-10-01', '2028-10-01') RETURNING id`,
      [aliceId],
    );
    warrantyId = warranty.id;
    const [statement] = await db.query(
      `INSERT INTO account_statements (user_id, account_id, statement_date,
                                       statement_balance)
       VALUES ($1, $2, '2026-11-30', 10) RETURNING id`,
      [aliceId, aliceAccountId],
    );
    statementId = statement.id;
  });

  afterAll(async () => {
    if (harness) await harness.close();
    if (previousEncryptionKey === undefined) delete process.env.ENCRYPTION_KEY;
    else process.env.ENCRYPTION_KEY = previousEncryptionKey;
  });

  let receiptId: string;
  let originalId: string;
  let manualId: string;
  let bobDocId: string;

  beforeEach(async () => {
    await cleanTables(db, [
      "attachment_blob_tombstones",
      "transaction_attachments",
    ]);
    receiptId = await attach(
      aliceId,
      { transaction_id: aliceTxId },
      "receipt.png",
      "image/png",
      100,
      "database",
    );
    originalId = await attach(
      aliceId,
      { transaction_id: aliceTxId },
      "receipt-original.jpg",
      "image/jpeg",
      400,
      "local",
      receiptId,
    );
    manualId = await attach(
      aliceId,
      { warranty_id: warrantyId },
      "manual_50%.pdf",
      "application/pdf",
      1000,
      "local",
    );
    await attach(
      aliceId,
      { account_id: aliceAccountId },
      "agreement.pdf",
      "application/pdf",
      300,
      "s3",
    );
    await attach(
      aliceId,
      { account_statement_id: statementId },
      "nov.pdf",
      "application/pdf",
      200,
      "database",
    );
    bobDocId = await attach(
      bobId,
      { transaction_id: bobTxId },
      "bob.pdf",
      "application/pdf",
      5000,
      "database",
    );
  });

  const asAlice = <T>(fn: () => Promise<T>): Promise<T> =>
    withUserContext(aliceId, fn);

  it("is enforcing: outside a scoped transaction the runtime role sees no rows", async () => {
    const outside = await harness.app.query(
      "SELECT count(*)::int AS n FROM transaction_attachments",
    );
    expect(outside[0].n).toBe(0);
  });

  it("lists the caller's primaries with their parents' labels and scan originals folded in", async () => {
    const page = await asAlice(() =>
      library.list(aliceId, { sort: "filename", order: "asc" }, ADMIN),
    );

    expect(page.pagination).toEqual({
      page: 1,
      limit: 25,
      total: 4,
      totalPages: 1,
      hasMore: false,
    });
    expect(page.data.map((d) => d.filename)).toEqual([
      "agreement.pdf",
      "manual_50%.pdf",
      "nov.pdf",
      "receipt.png",
    ]);
    expect(page.data.map((d) => d.id)).not.toContain(originalId);
    expect(page.data.map((d) => d.id)).not.toContain(bobDocId);

    const receipt = page.data.find((d) => d.id === receiptId)!;
    expect(receipt).toMatchObject({
      byteSize: 100,
      originalAttachmentId: originalId,
      originalByteSize: 400,
      location: {
        provider: "database",
        path: null,
        pathKind: null,
        pathWithheld: false,
      },
      parent: {
        kind: "transaction",
        id: aliceTxId,
        date: "2026-10-31",
        payeeName: "Hardware Store",
        amount: -129.99,
        currencyCode: "USD",
        accountId: aliceAccountId,
        accountName: "Chequing",
        linkedInvestmentTransactionId: null,
      },
    });
    expect(receipt.createdAt).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
    );

    const manual = page.data.find((d) => d.id === manualId)!;
    expect(manual.location).toEqual({
      provider: "local",
      path: expect.stringContaining("/data/attachments/"),
      pathKind: "container",
      pathWithheld: false,
    });
    expect(manual.parent).toEqual({
      kind: "warranty",
      id: warrantyId,
      name: "Dishwasher",
    });
    expect(manual.originalByteSize).toBeNull();

    expect(page.data.find((d) => d.filename === "nov.pdf")!.parent).toEqual({
      kind: "account-statement",
      id: statementId,
      accountId: aliceAccountId,
      accountName: "Chequing",
      statementDate: "2026-11-30",
    });
    expect(
      page.data.find((d) => d.filename === "agreement.pdf")!.parent,
    ).toEqual({ kind: "account", id: aliceAccountId, name: "Chequing" });
    // s3 is not registered in this deployment's registry.
    expect(
      page.data.find((d) => d.filename === "agreement.pdf")!.location,
    ).toEqual({
      provider: "s3",
      path: null,
      pathKind: null,
      pathWithheld: false,
    });
  });

  it("withholds every storage path from a non-administrator", async () => {
    const page = await asAlice(() => library.list(aliceId, {}, MEMBER));
    expect(page.data).toHaveLength(4);
    expect(page.data.map((d) => [d.filename, d.location]).sort()).toEqual(
      [
        ["agreement.pdf", "s3"],
        ["manual_50%.pdf", "local"],
        ["nov.pdf", "database"],
        ["receipt.png", "database"],
      ].map(([filename, provider]) => [
        filename,
        { provider, path: null, pathKind: null, pathWithheld: true },
      ]),
    );
  });

  it("treats LIKE wildcards in the search as literal text", async () => {
    for (const search of ["%", "_", "50%"]) {
      const page = await asAlice(() =>
        library.list(aliceId, { search }, ADMIN),
      );
      expect([search, page.data.map((d) => d.filename)]).toEqual([
        search,
        ["manual_50%.pdf"],
      ]);
    }
    const insensitive = await asAlice(() =>
      library.list(aliceId, { search: "RECEIPT" }, ADMIN),
    );
    expect(insensitive.data.map((d) => d.id)).toEqual([receiptId]);
  });

  it("filters by parent kind and pages with a stable order", async () => {
    const accounts = await asAlice(() =>
      library.list(aliceId, { parentKind: "account" }, ADMIN),
    );
    expect(accounts.data.map((d) => d.filename)).toEqual(["agreement.pdf"]);

    const first = await asAlice(() =>
      library.list(
        aliceId,
        { limit: 3, sort: "byteSize", order: "desc" },
        ADMIN,
      ),
    );
    const second = await asAlice(() =>
      library.list(
        aliceId,
        {
          limit: 3,
          page: 2,
          sort: "byteSize",
          order: "desc",
        },
        ADMIN,
      ),
    );
    expect(first.data.map((d) => d.byteSize)).toEqual([1000, 300, 200]);
    expect(second.data.map((d) => d.byteSize)).toEqual([100]);
    expect(first.pagination).toMatchObject({ total: 4, hasMore: true });
    expect(second.pagination).toMatchObject({ total: 4, hasMore: false });
  });

  it("summarizes every stored row, holding its invariants", async () => {
    const summary = await asAlice(() => library.summary(aliceId));

    expect(summary).toEqual({
      totalItems: 4,
      totalBytes: 2000,
      scanOriginals: { count: 1, bytes: 400 },
      // A document's bytes include its scan original: the PNG receipt is
      // 100 bytes plus its 400-byte JPEG original, counted as one PNG.
      byContentType: [
        { contentType: "application/pdf", count: 3, bytes: 1500 },
        { contentType: "image/png", count: 1, bytes: 500 },
      ],
      byParentKind: [
        { kind: "account", count: 1, bytes: 300 },
        { kind: "account-statement", count: 1, bytes: 200 },
        { kind: "transaction", count: 1, bytes: 500 },
        { kind: "warranty", count: 1, bytes: 1000 },
      ],
      byStorageProvider: [
        { provider: "database", count: 2, bytes: 300 },
        { provider: "local", count: 2, bytes: 1400 },
        { provider: "s3", count: 1, bytes: 300 },
      ],
      activeStorageProvider: "database",
      largest: { id: manualId, filename: "manual_50%.pdf", byteSize: 1000 },
    });
    const sum = (
      xs: Array<{ count: number; bytes: number }>,
      key: "count" | "bytes",
    ): number => xs.reduce((acc, x) => acc + x[key], 0);
    expect(sum(summary.byContentType, "bytes")).toBe(summary.totalBytes);
    expect(sum(summary.byParentKind, "bytes")).toBe(summary.totalBytes);
    expect(sum(summary.byStorageProvider, "bytes")).toBe(summary.totalBytes);
    expect(sum(summary.byContentType, "count")).toBe(summary.totalItems);
    expect(sum(summary.byParentKind, "count")).toBe(summary.totalItems);
    expect(sum(summary.byStorageProvider, "count")).toBe(
      summary.totalItems + summary.scanOriginals.count,
    );
  });

  it("answers an empty library with zeros", async () => {
    await cleanTables(db, [
      "attachment_blob_tombstones",
      "transaction_attachments",
    ]);
    await expect(asAlice(() => library.summary(aliceId))).resolves.toEqual({
      totalItems: 0,
      totalBytes: 0,
      scanOriginals: { count: 0, bytes: 0 },
      byContentType: [],
      byParentKind: [],
      byStorageProvider: [],
      activeStorageProvider: "database",
      largest: null,
    });
    await expect(
      asAlice(() => library.list(aliceId, {}, ADMIN)),
    ).resolves.toEqual({
      data: [],
      pagination: {
        page: 1,
        limit: 25,
        total: 0,
        totalPages: 0,
        hasMore: false,
      },
    });
  });

  // The service's own `ta.user_id = $1` is one wall; the policy is the other.
  // Asked for Alice's id under Bob's identity, the policy alone must answer
  // with nothing.
  it("never shows another user's rows, even when asked for them by id", async () => {
    const page = await withUserContext(bobId, () =>
      library.list(aliceId, {}, ADMIN),
    );
    expect(page.data).toEqual([]);
    const summary = await withUserContext(bobId, () =>
      library.summary(aliceId),
    );
    expect(summary.totalItems).toBe(0);
    expect(summary.totalBytes).toBe(0);

    const own = await withUserContext(bobId, () =>
      library.list(bobId, {}, ADMIN),
    );
    expect(own.data.map((d) => d.id)).toEqual([bobDocId]);
  });

  // A parent row the reader cannot read under RLS comes back from the LEFT
  // JOINs as NULLs: the document is still listed, its labels unknown.
  it("lists a document whose parent the caller cannot read, with null labels", async () => {
    const foreign = await attach(
      aliceId,
      { transaction_id: bobTxId },
      "foreign.pdf",
      "application/pdf",
      10,
      "database",
    );
    const page = await asAlice(() =>
      library.list(aliceId, { search: "foreign" }, ADMIN),
    );
    expect(page.data.map((d) => [d.id, d.parent])).toEqual([
      [
        foreign,
        {
          kind: "transaction",
          id: bobTxId,
          date: null,
          payeeName: null,
          amount: null,
          currencyCode: null,
          accountId: null,
          accountName: null,
          linkedInvestmentTransactionId: null,
        },
      ],
    ]);
  });

  // The register opens a cash leg of an investment transaction on the
  // investments page, never in the transaction form; the library carries the
  // same link so its Edit can do the same.
  it("carries a transaction's investment link", async () => {
    const [cashLeg] = await db.query(
      `INSERT INTO transactions (user_id, account_id, amount, transaction_date,
                                 currency_code, payee_name)
       VALUES ($1, $2, 12.5, '2026-11-15', 'USD', 'Dividend') RETURNING id`,
      [aliceId, aliceAccountId],
    );
    const [investment] = await db.query(
      `INSERT INTO investment_transactions (user_id, account_id, action,
                                            transaction_date, total_amount,
                                            transaction_id)
       VALUES ($1, $2, 'DIVIDEND', '2026-11-15', 12.5, $3) RETURNING id`,
      [aliceId, aliceAccountId, cashLeg.id],
    );
    await attach(
      aliceId,
      { transaction_id: cashLeg.id },
      "dividend-slip.pdf",
      "application/pdf",
      10,
      "database",
    );

    const page = await asAlice(() =>
      library.list(aliceId, { search: "dividend-slip" }, ADMIN),
    );
    expect(page.data.map((d) => d.parent)).toEqual([
      expect.objectContaining({
        kind: "transaction",
        id: cashLeg.id,
        linkedInvestmentTransactionId: investment.id,
      }),
    ]);
  });

  describe("shared expenses", () => {
    let groupId: string;
    let entryId: string;

    // A real group, owned by Alice, with Bob claimed into it as a member, and
    // one entry: the fixture shared-expenses.integration.spec.ts builds.
    beforeAll(async () => {
      const groups = harness.module.get(SharedGroupsService);
      const entries = harness.module.get(SharedEntriesService);
      const invitations = harness.module.get(SharedInvitationsService);
      groupId = (
        await asAlice(() =>
          groups.create(aliceId, {
            operationId: randomUUID(),
            name: "Cottage",
            myName: "Alice",
            currencyCode: "USD",
            participants: [{ name: "Bob" }],
          }),
        )
      ).id;
      const detail = await asAlice(() => groups.detail(aliceId, groupId));
      const me = detail.myParticipantId!;
      const bobParticipant = detail.participants.find(
        (p) => p.name === "Bob",
      )!.id;
      const invite = await asAlice(() =>
        invitations.create(aliceId, groupId, {
          operationId: randomUUID(),
          expectedRevision: detail.revision,
          participantId: bobParticipant,
          role: "EDITOR",
        }),
      );
      await withUserContext(bobId, () =>
        invitations.claim(bobId, invite.token),
      );
      entryId = (
        await asAlice(() =>
          entries.save(aliceId, groupId, {
            operationId: randomUUID(),
            expectedRevision: 0,
            type: "EXPENSE",
            title: "Groceries",
            amount: "60",
            currencyCode: "USD",
            date: "2026-07-04",
            splitMode: "EQUAL",
            shares: [me, bobParticipant].map((participantId) => ({
              participantId,
            })),
            contributions: [{ participantId: me, value: "60" }],
          }),
        )
      ).id;
    });

    it("lists the caller's own shared uploads with their labels, never another member's", async () => {
      const groupDoc = await attach(
        aliceId,
        { shared_group_id: groupId },
        "cottage-lease.pdf",
        "application/pdf",
        70,
        "database",
      );
      const entryDoc = await attach(
        aliceId,
        { shared_entry_id: entryId },
        "groceries.pdf",
        "application/pdf",
        30,
        "database",
      );
      const bobsGroupDoc = await attach(
        bobId,
        { shared_group_id: groupId },
        "bob-cottage-photo.pdf",
        "application/pdf",
        9000,
        "database",
      );

      // The policy lets a member read another member's shared document; only
      // the library's own `user_id` predicate keeps it out.
      const visibleToAlice = await asAlice(() =>
        library.list(aliceId, { parentKind: "shared-group" }, ADMIN),
      );
      expect(visibleToAlice.data.map((d) => d.id)).toEqual([groupDoc]);
      expect(visibleToAlice.data.map((d) => d.id)).not.toContain(bobsGroupDoc);
      expect(visibleToAlice.data[0].parent).toEqual({
        kind: "shared-group",
        id: groupId,
        name: "Cottage",
      });

      const entryPage = await asAlice(() =>
        library.list(aliceId, { parentKind: "shared-entry" }, ADMIN),
      );
      expect(entryPage.data.map((d) => [d.id, d.parent])).toEqual([
        [
          entryDoc,
          {
            kind: "shared-entry",
            id: entryId,
            groupId,
            groupName: "Cottage",
            title: "Groceries",
            entryDate: "2026-07-04",
          },
        ],
      ]);

      const summary = await asAlice(() => library.summary(aliceId));
      expect(summary.totalItems).toBe(6);
      expect(summary.totalBytes).toBe(2100);
      expect(summary.byParentKind).toEqual(
        expect.arrayContaining([
          { kind: "shared-group", count: 1, bytes: 70 },
          { kind: "shared-entry", count: 1, bytes: 30 },
        ]),
      );

      const bobs = await withUserContext(bobId, () =>
        library.list(bobId, { parentKind: "shared-group" }, ADMIN),
      );
      expect(bobs.data.map((d) => d.id)).toEqual([bobsGroupDoc]);
    });
  });
});
