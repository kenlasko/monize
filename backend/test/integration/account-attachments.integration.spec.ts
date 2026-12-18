import { NotFoundException } from "@nestjs/common";
import { DataSource } from "typeorm";

import { AttachmentOrphanSweeper } from "@/attachments/attachment-orphan-sweeper.service";
import {
  AttachmentsService,
  UploadedAttachmentFile,
} from "@/attachments/attachments.service";
import { AttachmentParent } from "@/attachments/attachment-parent";
import type { AttachmentStorageProvider } from "@/attachments/storage/attachment-storage.interface";
import { AttachmentStorageRegistry } from "@/attachments/storage/attachment-storage.registry";
import { withScopedDb } from "@/common/db/scoped-db";
import { withSystemContext, withUserContext } from "@/common/db/with-context";

import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01,
]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);

const upload = (name: string, buffer: Buffer): UploadedAttachmentFile => ({
  originalname: name,
  buffer,
  size: buffer.length,
});

/**
 * An account's documents and a statement's files against a real PostgreSQL
 * under RLS enforcement (docs/future-plans/account-documents.md D3, D7;
 * INV-WTY-003's six parent columns). The unit spec mocks the lock helpers, so
 * whether a foreign account or statement really reads as absent, and whether
 * the shipped one-parent CHECK really counts the two new columns, is asked
 * here of the database itself.
 */
describe("Account and statement attachments under RLS enforcement", () => {
  jest.setTimeout(240000);

  let harness: EnforcedIntegrationHarness;
  /** The table owner: seeds and inspects. Never the connection under test. */
  let db: DataSource;
  let attachments: AttachmentsService;
  let objects: Map<string, Buffer>;

  let aliceId: string;
  let bobId: string;
  let accountId: string;
  let statementId: string;

  const rows = (): Promise<
    Array<{
      id: string;
      user_id: string;
      transaction_id: string | null;
      warranty_id: string | null;
      account_id: string | null;
      account_statement_id: string | null;
      original_of_attachment_id: string | null;
    }>
  > =>
    db.query(
      `SELECT id, user_id, transaction_id, warranty_id, account_id,
              account_statement_id, original_of_attachment_id
         FROM transaction_attachments ORDER BY filename`,
    );

  beforeAll(async () => {
    harness = await createEnforcedIntegrationModule([]);
    db = harness.owner;

    const storage: AttachmentStorageProvider = {
      name: "s3",
      addressable: true,
      locate: () => null,
      save: async (key: string, data: Buffer) => {
        objects.set(key, data);
      },
      load: async (key: string) => {
        const found = objects.get(key);
        if (!found) throw new Error(`no object at ${key}`);
        return found;
      },
      delete: async (key: string) => {
        objects.delete(key);
      },
    };
    const registry = new AttachmentStorageRegistry(storage, [storage]);
    attachments = new AttachmentsService(
      harness.app,
      registry,
      new AttachmentOrphanSweeper(harness.app, registry),
    );

    aliceId = (await createTestUserDirect(db, { firstName: "Alice" })).id;
    bobId = (await createTestUserDirect(db, { firstName: "Bob" })).id;
    await db.query(
      `INSERT INTO currencies (code, name, symbol) VALUES ('USD', 'US Dollar', '$')
       ON CONFLICT DO NOTHING`,
    );
    const [account] = await db.query(
      `INSERT INTO accounts (user_id, name, account_type, currency_code,
                             current_balance, opening_balance)
       VALUES ($1, 'Chequing', 'CHEQUING', 'USD', 0, 0) RETURNING id`,
      [aliceId],
    );
    accountId = account.id;
  });

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "attachment_blob_tombstones",
      "transaction_attachments",
      "account_statements",
    ]);
    objects = new Map();
    const [statement] = await db.query(
      `INSERT INTO account_statements (user_id, account_id, statement_date,
                                       statement_balance)
       VALUES ($1, $2, '2026-11-30', 1234.5) RETURNING id`,
      [aliceId, accountId],
    );
    statementId = statement.id;
  });

  const parents = (): Array<[string, AttachmentParent, string]> => [
    ["an account", { kind: "account", id: accountId }, "account_id"],
    [
      "a statement",
      { kind: "account-statement", id: statementId },
      "account_statement_id",
    ],
  ];

  it("stores a scan pair under each new parent alone, and lists it to its owner", async () => {
    for (const [, parent, column] of parents()) {
      const visible = await withUserContext(aliceId, () =>
        attachments.create(
          aliceId,
          parent,
          upload(`${column}-scan.png`, PNG),
          upload(`${column}-orig.jpg`, JPEG),
        ),
      );

      const stored = (await rows()).filter(
        (r) => r[column as keyof typeof r] === parent.id,
      );
      expect(stored).toHaveLength(2);
      for (const row of stored) {
        expect(row.user_id).toBe(aliceId);
        expect(row.transaction_id).toBeNull();
        expect(row.warranty_id).toBeNull();
      }
      expect(
        stored.find((r) => r.original_of_attachment_id !== null)
          ?.original_of_attachment_id,
      ).toBe(visible.id);

      const listed = await withUserContext(aliceId, () =>
        attachments.findAllFor(aliceId, parent),
      );
      expect(listed.map((a) => a.id)).toEqual([visible.id]);
      expect(listed[0].originalAttachmentId).not.toBeNull();
    }
    expect(objects.size).toBe(4);
  });

  it("answers another user 404 on upload and an empty list, writing nothing", async () => {
    await withUserContext(aliceId, () =>
      attachments.create(
        aliceId,
        { kind: "account", id: accountId },
        upload("alice.png", PNG),
      ),
    );
    const before = await rows();
    const objectsBefore = objects.size;

    for (const [, parent] of parents()) {
      await expect(
        withUserContext(bobId, () =>
          attachments.create(bobId, parent, upload("bob.png", PNG)),
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(
        await withUserContext(bobId, () =>
          attachments.findAllFor(bobId, parent),
        ),
      ).toEqual([]);
    }

    expect(await rows()).toEqual(before);
    expect(objects.size).toBe(objectsBefore);
  });

  it("takes a statement's files with it when the statement is deleted", async () => {
    await withUserContext(aliceId, () =>
      attachments.create(
        aliceId,
        { kind: "account-statement", id: statementId },
        upload("statement.png", PNG),
      ),
    );

    await db.query(`DELETE FROM account_statements WHERE id = $1`, [
      statementId,
    ]);

    expect(await rows()).toEqual([]);
    const [tombstones] = await db.query(
      `SELECT COUNT(*)::int AS n FROM attachment_blob_tombstones`,
    );
    expect(tombstones.n).toBe(1);
  });

  describe("chk_attachment_one_parent over the six parent columns", () => {
    const insertRaw = (
      accountCol: string | null,
      statementCol: string | null,
    ) =>
      withSystemContext(() =>
        withScopedDb(harness.app, (m) =>
          m.query(
            `INSERT INTO transaction_attachments
               (user_id, account_id, account_statement_id, filename,
                content_type, byte_size, sha256, storage_provider, storage_key)
             VALUES ($1, $2, $3, 'raw.png', 'image/png', 10, $4, 's3',
                     gen_random_uuid()::text)
             RETURNING id`,
            [aliceId, accountCol, statementCol, "a".repeat(64)],
          ),
        ),
      );

    it("refuses a row naming both the account and the statement", async () => {
      await expect(insertRaw(accountId, statementId)).rejects.toThrow(
        /chk_attachment_one_parent/,
      );
      expect(await rows()).toEqual([]);
    });

    it("admits a row naming exactly one of them", async () => {
      await insertRaw(accountId, null);
      await insertRaw(null, statementId);
      expect(await rows()).toHaveLength(2);
    });
  });
});
