import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import {
  lockAccountRow,
  lockAccountStatementRow,
  lockTransactionRow,
  lockWarrantyRow,
} from "../common/db/locks";
import {
  AttachmentsService,
  MAX_ACCOUNT_ATTACHMENTS,
  MAX_STATEMENT_ATTACHMENTS,
  UploadedAttachmentFile,
} from "./attachments.service";
import { AttachmentParent } from "./attachment-parent";
import { AttachmentStorageProvider } from "./storage/attachment-storage.interface";
import { AttachmentStorageRegistry } from "./storage/attachment-storage.registry";
import { AttachmentOrphanSweeper } from "./attachment-orphan-sweeper.service";
import { TransactionAttachment } from "./entities/transaction-attachment.entity";

jest.mock("../common/db/scoped-db");
jest.mock("../common/db/locks", () =>
  jest.requireActual("../test-helpers/locks-testing").locksMockModule(),
);
const mockedTenantTx = withScopedDb as jest.MockedFunction<typeof withScopedDb>;

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01,
]);
const JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
]);

const ACCOUNT: AttachmentParent = { kind: "account", id: "acc-1" };
const STATEMENT: AttachmentParent = { kind: "account-statement", id: "stm-1" };

function png(name = "statement.png"): UploadedAttachmentFile {
  return { originalname: name, buffer: PNG_BYTES, size: PNG_BYTES.length };
}

function jpeg(name = "statement.jpg"): UploadedAttachmentFile {
  return { originalname: name, buffer: JPEG_BYTES, size: JPEG_BYTES.length };
}

/**
 * The two account-documents parents (D3): an account and one of its
 * statements. The same upload path as a transaction's, so these specs pin what
 * differs per kind: which row is locked, which column the count and the insert
 * name, the cap (D9) and its wording, and that no kind is accepted (D8). The
 * transaction and warranty cases live in `attachments.service.spec.ts`.
 */
describe("AttachmentsService: account and statement parents", () => {
  let service: AttachmentsService;
  let storage: jest.Mocked<AttachmentStorageProvider>;
  let attRepo: {
    count: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    findOne: jest.Mock;
    createQueryBuilder: jest.Mock;
  };
  let qb: Record<string, jest.Mock>;
  let manager: EntityManager;

  beforeEach(() => {
    (lockAccountRow as jest.Mock).mockImplementation(
      async (_m, id: string, userId: string) =>
        id === ACCOUNT.id && userId === "user-1" ? { id } : null,
    );
    (lockAccountStatementRow as jest.Mock).mockImplementation(
      async (_m, id: string, userId: string) =>
        id === STATEMENT.id && userId === "user-1"
          ? { id, accountId: ACCOUNT.id }
          : null,
    );
    qb = {
      leftJoin: jest.fn(() => qb),
      addSelect: jest.fn(() => qb),
      where: jest.fn(() => qb),
      andWhere: jest.fn(() => qb),
      orderBy: jest.fn(() => qb),
      addOrderBy: jest.fn(() => qb),
      getRawAndEntities: jest.fn().mockResolvedValue({ entities: [], raw: [] }),
    };
    attRepo = {
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn((x) => x),
      save: jest.fn((x) => Promise.resolve(x)),
      findOne: jest.fn(),
      createQueryBuilder: jest.fn(() => qb),
    };
    manager = {
      getRepository: jest.fn(() => attRepo),
      query: jest.fn().mockResolvedValue([]),
    } as unknown as EntityManager;
    mockedTenantTx.mockImplementation((_dataSource, fn) => fn(manager));
    storage = {
      name: "database",
      addressable: true,
      locate: jest.fn().mockReturnValue(null),
      save: jest.fn().mockResolvedValue(undefined),
      load: jest.fn(),
      delete: jest.fn().mockResolvedValue(undefined),
    };
    service = new AttachmentsService(
      {} as DataSource,
      new AttachmentStorageRegistry(storage, [storage]),
      { sweepKey: jest.fn() } as unknown as AttachmentOrphanSweeper,
    );
  });

  afterEach(() => jest.clearAllMocks());

  describe.each([
    {
      parent: ACCOUNT,
      lock: lockAccountRow,
      column: "accountId",
      cap: MAX_ACCOUNT_ATTACHMENTS,
      notFound: "Account not found",
      tooMany: `This account already has the maximum of ${MAX_ACCOUNT_ATTACHMENTS} documents`,
    },
    {
      parent: STATEMENT,
      lock: lockAccountStatementRow,
      column: "accountStatementId",
      cap: MAX_STATEMENT_ATTACHMENTS,
      notFound: "Statement not found",
      tooMany: `This statement already has the maximum of ${MAX_STATEMENT_ATTACHMENTS} files`,
    },
  ])(
    "under $parent.kind",
    ({ parent, lock, column, cap, notFound, tooMany }) => {
      it("locks its own row, owner-scoped, before counting", async () => {
        await service.create("user-1", parent, png());

        expect(lock).toHaveBeenCalledWith(
          expect.anything(),
          parent.id,
          "user-1",
        );
        expect(lockTransactionRow).not.toHaveBeenCalled();
        expect(lockWarrantyRow).not.toHaveBeenCalled();
        expect((lock as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(
          attRepo.count.mock.invocationCallOrder[0],
        );
      });

      it("refuses a foreign or missing parent with a 404 named for it, writing nothing", async () => {
        for (const [userId, id] of [
          ["user-2", parent.id],
          ["user-1", "missing"],
        ]) {
          const attempt = service.create(userId, { ...parent, id }, png());
          await expect(attempt).rejects.toBeInstanceOf(NotFoundException);
          await expect(attempt).rejects.toThrow(notFound);
        }
        expect(attRepo.count).not.toHaveBeenCalled();
        expect(attRepo.save).not.toHaveBeenCalled();
        expect(storage.save).not.toHaveBeenCalled();
      });

      it("counts the cap on its own column's primaries, scoped to the owner", async () => {
        await service.create("user-1", parent, png());

        const where = attRepo.count.mock.calls[0][0].where;
        expect(where).toMatchObject({ [column]: parent.id, userId: "user-1" });
        expect(Object.keys(where)).not.toContain("transactionId");
        expect(where.originalOfAttachmentId).toBeDefined();
      });

      it("refuses an upload at the cap, writing nothing", async () => {
        attRepo.count.mockResolvedValue(cap);

        const attempt = service.create("user-1", parent, png());
        await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
        await expect(attempt).rejects.toThrow(tooMany);
        expect(attRepo.save).not.toHaveBeenCalled();
        expect(storage.save).not.toHaveBeenCalled();
      });

      it("accepts one below the cap", async () => {
        attRepo.count.mockResolvedValue(cap - 1);

        await expect(
          service.create("user-1", parent, png()),
        ).resolves.toBeDefined();
      });

      it("refuses a document kind other than the default before any write", async () => {
        await expect(
          service.create("user-1", parent, png(), undefined, "receipt"),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(mockedTenantTx).not.toHaveBeenCalled();
        expect(storage.save).not.toHaveBeenCalled();
      });

      it("stores both halves of a scan pair under the parent alone", async () => {
        await service.create("user-1", parent, png("scan.png"), jpeg());

        expect(attRepo.save).toHaveBeenCalledTimes(2);
        const [[visible], [original]] = attRepo.save.mock.calls;
        for (const row of [visible, original]) {
          expect(row).toMatchObject({
            [column]: parent.id,
            documentKind: "other",
          });
          // Every other parent column is written as null, so the row the
          // one-parent CHECK sees names exactly one parent.
          const others = [
            "transactionId",
            "warrantyId",
            "sharedGroupId",
            "sharedEntryId",
            "accountId",
            "accountStatementId",
          ].filter((c) => c !== column);
          for (const other of others) expect(row[other]).toBeNull();
        }
        expect(original.originalOfAttachmentId).toBe(visible.id);
        expect(storage.save).toHaveBeenCalledTimes(2);
      });

      it("lists the owner's primaries under its own column in upload order", async () => {
        const rows = [{ id: "a1" }, { id: "a2" }] as TransactionAttachment[];
        qb.getRawAndEntities.mockResolvedValue({
          entities: rows,
          raw: [{ orig_id: "o1" }, { orig_id: null }],
        });
        const columnSql =
          parent.kind === "account" ? "account_id" : "account_statement_id";

        const result = await service.findAllFor("user-1", parent);

        expect(result.map((r) => [r.id, r.originalAttachmentId])).toEqual([
          ["a1", "o1"],
          ["a2", null],
        ]);
        expect(qb.where).toHaveBeenCalledWith(`ta.${columnSql} = :parentId`, {
          parentId: parent.id,
        });
        expect(qb.andWhere).toHaveBeenCalledWith("ta.user_id = :userId", {
          userId: "user-1",
        });
        expect(qb.andWhere).toHaveBeenCalledWith(
          expect.stringContaining("original_of_attachment_id IS NULL"),
        );
        expect(qb.addOrderBy).toHaveBeenCalledWith("ta.created_at", "ASC");
      });
    },
  );

  describe("after upload", () => {
    const row = {
      id: "a1",
      userId: "user-1",
      transactionId: null,
      warrantyId: null,
      sharedGroupId: null,
      sharedEntryId: null,
      accountId: "acc-1",
      accountStatementId: null,
      documentKind: "other",
      originalOfAttachmentId: null,
      contentType: "image/png",
      filename: "s.png",
      byteSize: 10,
      storageProvider: "database",
      storageKey: "a1",
    } as TransactionAttachment;

    it("refuses an acting delegate's download before reading a byte (D7)", async () => {
      attRepo.findOne.mockResolvedValue(row);

      await expect(
        service.getForDownload("user-1", "a1", { isDelegate: true }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(storage.load).not.toHaveBeenCalled();
    });

    it("serves the owner's download", async () => {
      attRepo.findOne.mockResolvedValue({
        ...row,
        accountId: null,
        accountStatementId: "stm-1",
      });
      storage.load.mockResolvedValue(PNG_BYTES);

      const result = await service.getForDownload("user-1", "a1");

      expect(result.data).toBe(PNG_BYTES);
    });

    it("refuses a kind change on an account's or a statement's document (D8), writing nothing", async () => {
      for (const parentColumns of [
        { accountId: "acc-1", accountStatementId: null },
        { accountId: null, accountStatementId: "stm-1" },
      ]) {
        attRepo.findOne.mockResolvedValue({ ...row, ...parentColumns });

        await expect(
          service.updateDocumentKind("user-1", "a1", "receipt"),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
      const queries = (manager.query as jest.Mock).mock.calls.map(([sql]) =>
        String(sql),
      );
      expect(queries.some((sql) => sql.includes("UPDATE"))).toBe(false);
    });
  });
});
