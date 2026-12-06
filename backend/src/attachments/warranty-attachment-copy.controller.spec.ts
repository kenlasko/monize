import { ALLOW_DELEGATE_KEY } from "../delegation/decorators/delegate-access.decorator";
import { WarrantyAttachmentCopyController } from "./warranty-attachment-copy.controller";
import { WarrantyAttachmentCopyService } from "./warranty-attachment-copy.service";
import { WarrantyDocumentCandidatesService } from "./warranty-document-candidates.service";

describe("WarrantyAttachmentCopyController", () => {
  it("copies as the signed-in user, never one named in the request", async () => {
    const copyToWarranty = jest.fn().mockResolvedValue({ id: "copy" });
    const controller = new WarrantyAttachmentCopyController(
      { copyToWarranty } as unknown as WarrantyAttachmentCopyService,
      {} as WarrantyDocumentCandidatesService,
    );
    const dto = { sourceAttachmentId: "receipt" };

    await expect(
      controller.copy({ user: { id: "user-1" } }, "warranty-1", dto),
    ).resolves.toEqual({ id: "copy" });
    expect(copyToWarranty).toHaveBeenCalledWith("user-1", "warranty-1", dto);
  });

  it("lists candidates as the signed-in user, never one named in the request", async () => {
    const list = jest.fn().mockResolvedValue({ data: [], hasMore: false });
    const controller = new WarrantyAttachmentCopyController(
      {} as WarrantyAttachmentCopyService,
      { list } as unknown as WarrantyDocumentCandidatesService,
    );
    const query = { q: "receipt", offset: 20 };

    await expect(
      controller.listCandidates(
        { user: { id: "user-1" } },
        "warranty-1",
        query,
      ),
    ).resolves.toEqual({ data: [], hasMore: false });
    expect(list).toHaveBeenCalledWith("user-1", "warranty-1", query);
  });

  it.each(["copy", "listCandidates"] as const)(
    "%s is the owner's alone: a delegate is not admitted",
    (method) => {
      expect(
        Reflect.getMetadata(
          ALLOW_DELEGATE_KEY,
          WarrantyAttachmentCopyController.prototype[method],
        ),
      ).toBeUndefined();
    },
  );
});
