import { auditAttachments } from "./export-attachments";
import type {
  AttachmentObjectReader,
  AttachmentReadResult,
} from "./export-attachments";
import type { ExportReader } from "./export-cursor";

type Row = Record<string, unknown>;

function fakeReader(blobs: Row[], metadata: Row[]): ExportReader {
  return {
    read: jest.fn(),
    async *rows(sql: string) {
      yield sql.includes("FROM attachment_blobs") ? blobs : metadata;
    },
  } as ExportReader;
}

const meta = (id: string, provider: string): Row => ({
  id,
  storage_provider: provider,
  byte_size: 5,
  sha256: null,
});
const blob = (id: string, byteSize: number): Row => ({
  attachment_id: id,
  byte_size: byteSize,
  sha256: "abc",
});
const external = (status: AttachmentReadResult["status"]) =>
  (status === "ok"
    ? { status, bytes: Buffer.from("hello") }
    : { status }) as AttachmentReadResult;

describe("auditAttachments", () => {
  it("does not count an inconsistent external object as included", async () => {
    const readObject: AttachmentObjectReader = async () =>
      external("inconsistent");
    const { report } = await auditAttachments(
      fakeReader([], [meta("a", "local")]),
      (p) => p === "local",
      readObject,
    );
    expect(report).toMatchObject({
      includedAttachments: 0,
      missingAttachments: 1,
      inconsistentAttachments: 1,
      complete: false,
    });
  });

  it("does not count a database blob that contradicts its metadata", async () => {
    const { report } = await auditAttachments(
      fakeReader([blob("a", 99)], [meta("a", "database")]),
      () => false,
      jest.fn(),
    );
    expect(report).toMatchObject({
      includedAttachments: 0,
      inconsistentAttachments: 1,
      missingAttachments: 0,
    });
  });

  it("counts only rows whose bytes are present and consistent", async () => {
    const statuses: Record<string, AttachmentReadResult["status"]> = {
      ok: "ok",
      gone: "unreadable",
      bad: "inconsistent",
    };
    const readObject: AttachmentObjectReader = async (id) =>
      external(statuses[id]);
    const { report } = await auditAttachments(
      fakeReader(
        [{ attachment_id: "db", byte_size: 5, sha256: null }],
        [
          meta("db", "database"),
          meta("ok", "local"),
          meta("gone", "local"),
          meta("bad", "local"),
        ],
      ),
      (p) => p === "local",
      readObject,
    );
    expect(report).toMatchObject({
      expectedAttachments: 4,
      includedAttachments: 2,
      missingAttachments: 2,
      inconsistentAttachments: 1,
    });
  });
});
