import { NotFoundException } from "@nestjs/common";
import { PayeeToolPrepService } from "./payee-tool-prep.service";

describe("PayeeToolPrepService", () => {
  let prep: PayeeToolPrepService;
  let payees: Record<string, jest.Mock>;
  const USER = "u1";

  beforeEach(() => {
    payees = {
      previewCreatePayee: jest.fn(),
      previewUpdatePayee: jest.fn(),
      previewDeletePayee: jest.fn(),
      previewMergePayee: jest.fn(),
    };
    prep = new PayeeToolPrepService(payees as any);
  });

  describe("create", () => {
    it("collects ok previews and rows, skipping failures by index", async () => {
      payees.previewCreatePayee
        .mockResolvedValueOnce({
          name: "A",
          defaultCategoryId: "c1",
          defaultCategoryName: "Cat",
        })
        .mockRejectedValueOnce(new NotFoundException("Unknown category: X"));

      const result = await prep.prepareCreatePayees(USER, [
        { name: "A", categoryName: "Cat" },
        { name: "B", categoryName: "X" },
      ]);

      expect(result.okPreviews).toHaveLength(1);
      expect(result.okRows).toEqual([{ name: "A", defaultCategoryId: "c1" }]);
      expect(result.okIndex).toEqual([0]);
      expect(result.skipped).toEqual([
        { index: 1, reason: "Unknown category: X" },
      ]);
      expect(result.previewRows).toHaveLength(2);
      expect(result.previewRows[0]).toMatchObject({ status: "ok", name: "A" });
      expect(result.previewRows[1]).toMatchObject({
        status: "error",
        name: "B",
      });
    });

    it("prepareCreatePayeeSingle delegates to the service", async () => {
      payees.previewCreatePayee.mockResolvedValue({
        name: "A",
        defaultCategoryId: null,
        defaultCategoryName: null,
      });
      const preview = await prep.prepareCreatePayeeSingle(USER, { name: "A" });
      expect(preview.name).toBe("A");
      expect(payees.previewCreatePayee).toHaveBeenCalledWith(
        USER,
        { name: "A", categoryName: undefined },
        {},
      );
    });
  });

  describe("update", () => {
    it("maps ok previews to batch rows", async () => {
      payees.previewUpdatePayee.mockResolvedValue({
        payeeId: "p1",
        name: "New",
        defaultCategoryId: "c2",
        defaultCategoryName: "Cat2",
      });

      const result = await prep.prepareUpdatePayees(USER, [
        { name: "Old", newName: "New" },
      ]);

      expect(result.okRows).toEqual([
        { payeeId: "p1", name: "New", defaultCategoryId: "c2" },
      ]);
      expect(result.previewRows[0]).toMatchObject({
        status: "ok",
        name: "New",
        categoryName: "Cat2",
      });
    });

    it("flags update rows that fail to resolve", async () => {
      payees.previewUpdatePayee.mockRejectedValue(
        new NotFoundException('Payee "Gone" not found'),
      );

      const result = await prep.prepareUpdatePayees(USER, [{ name: "Gone" }]);

      expect(result.okRows).toEqual([]);
      expect(result.skipped).toEqual([
        { index: 0, reason: 'Payee "Gone" not found' },
      ]);
      expect(result.previewRows[0]).toMatchObject({
        status: "error",
        name: "Gone",
      });
    });
  });

  describe("alias edit and backfill (#3008)", () => {
    it("passes an update row's alias edit and backfill to the preview", async () => {
      payees.previewUpdatePayee.mockResolvedValue({
        payeeId: "p1",
        name: "Biedronka",
        defaultCategoryId: "c1",
        defaultCategoryName: "Groceries",
      });

      await prep.prepareUpdatePayeeSingle(USER, {
        name: "Biedronka",
        addAliases: ["BIEDRONKA*"],
        removeAliases: ["JMP 7495"],
        applyCategoryToUncategorized: true,
      });

      expect(payees.previewUpdatePayee).toHaveBeenCalledWith(
        USER,
        expect.objectContaining({
          addAliases: ["BIEDRONKA*"],
          removeAliases: ["JMP 7495"],
          applyCategoryToUncategorized: true,
        }),
      );
    });

    it("signs the alias ids to remove, the texts to add and the backfill mode", () => {
      expect(
        PayeeToolPrepService.updateToBatchRow({
          payeeId: "p1",
          name: "Biedronka",
          defaultCategoryId: "c1",
          defaultCategoryName: "Groceries",
          addAliases: ["BIEDRONKA*"],
          removeAliases: [{ id: "a1", alias: "JMP 7495" }],
          applyCategoryToTransactions: "uncategorized",
          transactionsToCategorize: 270,
        }),
      ).toEqual({
        payeeId: "p1",
        name: "Biedronka",
        defaultCategoryId: "c1",
        website: undefined,
        address: undefined,
        email: undefined,
        phone: undefined,
        addAliases: ["BIEDRONKA*"],
        removeAliasIds: ["a1"],
        applyCategoryToTransactions: "uncategorized",
      });
    });
  });

  it("skips a batch row whose alias overlaps one an earlier row adds (#3008)", async () => {
    payees.previewUpdatePayee
      .mockResolvedValueOnce({
        payeeId: "p-a",
        name: "Rossmann",
        defaultCategoryId: null,
        defaultCategoryName: null,
        addAliases: ["ROSSMANN*"],
      })
      .mockResolvedValueOnce({
        payeeId: "p-b",
        name: "Rossmann Online",
        defaultCategoryId: null,
        defaultCategoryName: null,
        addAliases: ["ROSSMANN ONLINE"],
      })
      .mockResolvedValueOnce({
        payeeId: "p-c",
        name: "Zabka",
        defaultCategoryId: null,
        defaultCategoryName: null,
        addAliases: ["ZABKA*"],
      });

    const result = await prep.prepareUpdatePayees(USER, [
      { name: "Rossmann", addAliases: ["ROSSMANN*"] },
      { name: "Rossmann Online", addAliases: ["ROSSMANN ONLINE"] },
      { name: "Zabka", addAliases: ["ZABKA*"] },
    ]);

    expect(result.okIndex).toEqual([0, 2]);
    expect(result.skipped).toEqual([
      {
        index: 1,
        reason: expect.stringMatching(
          /overlaps with existing alias "ROSSMANN\*" on payee "Rossmann"/,
        ),
      },
    ]);
  });

  describe("merge (#3008)", () => {
    const merge = (source: string, target: string) => ({
      sourcePayeeId: `id-${source}`,
      sourceName: source,
      targetPayeeId: `id-${target}`,
      targetName: target,
      addAsAlias: true,
      aliasWillBeAdded: true,
      transactionCount: 3,
      ruleCount: 0,
      reportCount: 0,
    });

    beforeEach(() => {
      payees.previewMergePayee.mockImplementation(
        async (_u: string, row: { name: string; into: string }) =>
          merge(row.name, row.into),
      );
    });

    it("maps several variants merged into one payee to id rows", async () => {
      const result = await prep.prepareMergePayees(USER, [
        { name: "ROSSMANN 09", into: "Rossmann" },
        { name: "ROSSMANN 11", into: "Rossmann", addAsAlias: false },
      ]);

      expect(result.okRows).toEqual([
        {
          sourcePayeeId: "id-ROSSMANN 09",
          targetPayeeId: "id-Rossmann",
          addAsAlias: true,
        },
        {
          sourcePayeeId: "id-ROSSMANN 11",
          targetPayeeId: "id-Rossmann",
          addAsAlias: true,
        },
      ]);
      expect(payees.previewMergePayee).toHaveBeenLastCalledWith(USER, {
        name: "ROSSMANN 11",
        into: "Rossmann",
        addAsAlias: false,
      });
      expect(result.previewRows[0]).toMatchObject({
        status: "ok",
        name: "ROSSMANN 09",
        mergeTargetName: "Rossmann",
        mergeTransactionCount: 3,
      });
    });

    it("skips a row merging a payee an earlier row merged into another", async () => {
      const result = await prep.prepareMergePayees(USER, [
        { name: "A", into: "B" },
        { name: "B", into: "C" },
        { name: "D", into: "A" },
      ]);

      expect(result.okIndex).toEqual([0]);
      expect(result.skipped.map((s) => s.index)).toEqual([1, 2]);
      expect(result.skipped[0].reason).toMatch(/already merged/);
    });

    it("skips a row whose preview refuses", async () => {
      payees.previewMergePayee.mockRejectedValueOnce(
        new NotFoundException('Payee "X" not found'),
      );

      const result = await prep.prepareMergePayees(USER, [
        { name: "X", into: "Rossmann" },
        { name: "ROSSMANN 09", into: "Rossmann" },
      ]);

      expect(result.okIndex).toEqual([1]);
      expect(result.skipped).toEqual([
        { index: 0, reason: 'Payee "X" not found' },
      ]);
    });
  });

  describe("delete", () => {
    it("maps ok previews to id-only rows and skips failures", async () => {
      payees.previewDeletePayee
        .mockResolvedValueOnce({ payeeId: "p1", name: "Keep" })
        .mockRejectedValueOnce(new NotFoundException('Payee "Gone" not found'));

      const result = await prep.prepareDeletePayees(USER, [
        { name: "Keep" },
        { name: "Gone" },
      ]);

      expect(result.okRows).toEqual([{ payeeId: "p1" }]);
      expect(result.skipped).toEqual([
        { index: 1, reason: 'Payee "Gone" not found' },
      ]);
      expect(result.previewRows[0]).toMatchObject({
        status: "ok",
        name: "Keep",
      });
    });
  });

  describe("error rows with a missing name fall back to null", () => {
    it("create/update/delete error rows null the name when none was given", async () => {
      payees.previewCreatePayee.mockRejectedValue(new Error("boom"));
      payees.previewUpdatePayee.mockRejectedValue(new Error("boom"));
      payees.previewDeletePayee.mockRejectedValue(new Error("boom"));

      const c = await prep.prepareCreatePayees(USER, [{} as never]);
      const u = await prep.prepareUpdatePayees(USER, [{} as never]);
      const d = await prep.prepareDeletePayees(USER, [{} as never]);

      expect(c.previewRows[0]).toMatchObject({ status: "error", name: null });
      expect(u.previewRows[0]).toMatchObject({ status: "error", name: null });
      expect(d.previewRows[0]).toMatchObject({ status: "error", name: null });
    });
  });
  describe("contact fields", () => {
    it("passes a create row's contact fields to the preview", async () => {
      payees.previewCreatePayee.mockResolvedValue({
        name: "Acme",
        defaultCategoryId: null,
        defaultCategoryName: null,
        address: "1 Main St",
        email: "hi@acme.com",
        phone: "555",
      });

      await prep.prepareCreatePayeeSingle(USER, {
        name: "Acme",
        address: "1 Main St",
        email: "hi@acme.com",
        phone: "555",
      });

      expect(payees.previewCreatePayee).toHaveBeenCalledWith(
        USER,
        expect.objectContaining({
          address: "1 Main St",
          email: "hi@acme.com",
          phone: "555",
        }),
        {},
      );
    });

    it("passes an update row's contact fields, including the empty string that clears one", async () => {
      payees.previewUpdatePayee.mockResolvedValue({
        payeeId: "p1",
        name: "Acme",
        defaultCategoryId: null,
        defaultCategoryName: null,
        address: null,
      });

      await prep.prepareUpdatePayeeSingle(USER, {
        name: "Acme",
        address: "",
        phone: "555",
      });

      expect(payees.previewUpdatePayee).toHaveBeenCalledWith(
        USER,
        expect.objectContaining({ address: "", phone: "555" }),
      );
    });

    it("carries the contact fields onto the signed batch rows", () => {
      // The batch row is what a confirmed action writes: a field resolved at
      // preview time but dropped here would be shown on the card and then not
      // saved.
      expect(
        PayeeToolPrepService.createToBatchRow({
          name: "Acme",
          defaultCategoryId: null,
          defaultCategoryName: null,
          address: "1 Main St",
          email: "hi@acme.com",
          phone: "555",
        }),
      ).toEqual(
        expect.objectContaining({
          address: "1 Main St",
          email: "hi@acme.com",
          phone: "555",
        }),
      );

      expect(
        PayeeToolPrepService.updateToBatchRow({
          payeeId: "p1",
          name: "Acme",
          defaultCategoryId: null,
          defaultCategoryName: null,
          address: null,
        }),
      ).toEqual(expect.objectContaining({ address: null }));
    });
  });

  describe("website", () => {
    it("passes a create row's website to the preview", async () => {
      payees.previewCreatePayee.mockResolvedValue({
        name: "Acme",
        defaultCategoryId: null,
        defaultCategoryName: null,
        website: "https://acme.com",
      });

      await prep.prepareCreatePayeeSingle(USER, {
        name: "Acme",
        website: "acme.com",
      });

      expect(payees.previewCreatePayee).toHaveBeenCalledWith(
        USER,
        { name: "Acme", categoryName: undefined, website: "acme.com" },
        {},
      );
    });

    it("passes an update row's website to the preview", async () => {
      payees.previewUpdatePayee.mockResolvedValue({
        payeeId: "p1",
        name: "Acme",
        defaultCategoryId: null,
        defaultCategoryName: null,
        website: "https://acme.com",
      });

      await prep.prepareUpdatePayeeSingle(USER, {
        name: "Acme",
        website: "acme.com",
      });

      expect(payees.previewUpdatePayee).toHaveBeenCalledWith(USER, {
        name: "Acme",
        newName: undefined,
        categoryName: undefined,
        website: "acme.com",
      });
    });

    it("carries the normalised website onto the signed batch rows", () => {
      // The row is what the confirmed action writes, so a website resolved at
      // preview time has to survive into it or approving the card would save
      // the payee without one.
      expect(
        PayeeToolPrepService.createToBatchRow({
          name: "Acme",
          defaultCategoryId: null,
          defaultCategoryName: null,
          website: "https://acme.com",
        }),
      ).toEqual({
        name: "Acme",
        defaultCategoryId: null,
        website: "https://acme.com",
      });

      expect(
        PayeeToolPrepService.updateToBatchRow({
          payeeId: "p1",
          name: "Acme",
          defaultCategoryId: null,
          defaultCategoryName: null,
          website: null,
        }),
      ).toEqual({
        payeeId: "p1",
        name: "Acme",
        defaultCategoryId: null,
        website: null,
      });
    });
  });
});
