import { ConfigService } from "@nestjs/config";
import { AiActionsService } from "./ai-actions.service";
import { AiActionSigningService } from "./ai-action-signing.service";
import { AiActionBuilderService } from "./ai-action-builder.service";
import { AiWriteLimiter } from "./ai-write-limiter";
import { AiActionDescriptor, DeleteTaxFormDescriptor } from "./ai-action.types";
import { ConfirmAiActionDto } from "./dto/confirm-ai-action.dto";
import { createSingleUseTokenMock } from "../../test-helpers/single-use-token-testing";
import { createAuthAttemptCounterMock } from "../../test-helpers/auth-attempt-counter-testing";
import { AuthAttemptCounterService } from "../../auth/auth-attempt-counter.service";

const USER = "user-1";
const FORM = "f0000000-0000-4000-8000-000000000001";
const LINE = "f0000000-0000-4000-8000-000000000002";

/**
 * The tax form cards `manage_tax_forms` proposes: built by the real builder,
 * signed by the real signer and committed by the confirm endpoint's executors
 * through `TaxFormsService` / `TaxFormLinesService`, with the REST DTOs'
 * validation.
 */
describe("AiActionsService tax form actions", () => {
  let service: AiActionsService;
  let builder: AiActionBuilderService;
  let signing: AiActionSigningService;
  let forms: Record<string, jest.Mock>;
  let lines: Record<string, jest.Mock>;
  let limiter: AiWriteLimiter;

  beforeEach(() => {
    signing = new AiActionSigningService({
      get: jest
        .fn()
        .mockReturnValue("test-secret-key-at-least-32-chars-long!!"),
    } as unknown as ConfigService);
    builder = new AiActionBuilderService(signing);
    forms = {
      create: jest.fn().mockResolvedValue({ id: FORM }),
      update: jest.fn().mockResolvedValue({ id: FORM }),
      remove: jest.fn().mockResolvedValue({ categoriesCleared: 0 }),
    };
    lines = {
      create: jest.fn().mockResolvedValue({ id: LINE }),
      update: jest.fn().mockResolvedValue({ id: LINE }),
      remove: jest.fn().mockResolvedValue({ categoriesCleared: 0 }),
    };
    limiter = new AiWriteLimiter(
      createAuthAttemptCounterMock() as unknown as AuthAttemptCounterService,
    );
    service = new AiActionsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      signing,
      limiter,
      {} as never,
      {} as never,
      createSingleUseTokenMock() as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      forms as never,
      lines as never,
      {} as never,
      {} as never,
    );
  });

  const confirm = (descriptor: AiActionDescriptor) =>
    service.confirm(USER, {
      actionId: descriptor.actionId,
      signature: signing.sign(descriptor),
      descriptor: descriptor as unknown as Record<string, unknown>,
    } as ConfirmAiActionDto);

  it("creates a form with its lines from one card", async () => {
    const card = builder.buildTaxFormAction(USER, {
      type: "create_tax_form",
      name: "Schedule A",
      description: null,
      jurisdiction: "US",
      lines: [
        { name: "Medical", lineNumber: "1" },
        { name: "Gifts", lineNumber: null },
      ],
    });
    expect(card.type).toBe("create_tax_form");
    expect(card.preview).toEqual({
      name: "Schedule A",
      taxFormDescription: null,
      taxFormJurisdiction: "US",
      taxFormLines: ["1 Medical", "Gifts"],
    });
    const result = await confirm(card.descriptor);
    expect(forms.create).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({
        name: "Schedule A",
        description: null,
        jurisdiction: "US",
      }),
      [
        expect.objectContaining({ name: "Medical", lineNumber: "1" }),
        expect.objectContaining({ name: "Gifts", lineNumber: null }),
      ],
    );
    expect(result).toEqual({ type: "create_tax_form", id: FORM });
  });

  it("counts a form created with its lines as one write per row", async () => {
    const record = jest.spyOn(limiter, "record");
    const card = builder.buildTaxFormAction(USER, {
      type: "create_tax_form",
      name: "Schedule A",
      description: null,
      jurisdiction: null,
      lines: [
        { name: "Medical", lineNumber: "1" },
        { name: "Gifts", lineNumber: null },
      ],
    });
    await confirm(card.descriptor);
    expect(record).toHaveBeenCalledWith(USER, "create_tax_form", 3);
  });

  it("refuses a form with its lines that would pass the daily cap, writing nothing", async () => {
    jest
      .spyOn(limiter, "checkLimit")
      .mockResolvedValue({ allowed: true, currentCount: 48, limit: 50 });
    const card = builder.buildTaxFormAction(USER, {
      type: "create_tax_form",
      name: "Schedule A",
      description: null,
      jurisdiction: null,
      lines: [
        { name: "Medical", lineNumber: "1" },
        { name: "Gifts", lineNumber: null },
      ],
    });
    await expect(confirm(card.descriptor)).rejects.toThrow();
    expect(forms.create).not.toHaveBeenCalled();
  });

  it("counts a batch of forms by the rows each committed one wrote", async () => {
    const record = jest.spyOn(limiter, "record");
    forms.create
      .mockResolvedValueOnce({ id: "f1" })
      .mockRejectedValueOnce(new Error("taken"))
      .mockResolvedValueOnce({ id: "f3" });
    const card = builder.buildBatchActions(
      USER,
      "create_tax_form",
      [
        {
          name: "A",
          description: null,
          jurisdiction: null,
          lines: [{ name: "X", lineNumber: null }],
        },
        {
          name: "B",
          description: null,
          jurisdiction: null,
          lines: [
            { name: "Y", lineNumber: null },
            { name: "Z", lineNumber: null },
          ],
        },
        { name: "C", description: null, jurisdiction: null, lines: [] },
      ],
      [],
    );
    const result = await confirm(card.descriptor);
    expect(result.ids).toEqual(["f1", "f3"]);
    // A (1 + 1 line) and C (1): B was skipped.
    expect(record).toHaveBeenCalledWith(USER, "batch_actions", 3);
  });

  it("writes only what a form edit changes, clearing a description with null", async () => {
    const card = builder.buildTaxFormAction(USER, {
      type: "update_tax_form",
      taxFormId: FORM,
      currentName: "T1",
      name: "T1 General",
      description: null,
    });
    expect(card.descriptor).toEqual(
      expect.objectContaining({
        type: "update_tax_form",
        taxFormId: FORM,
        name: "T1 General",
        description: null,
      }),
    );
    expect(card.descriptor).not.toHaveProperty("jurisdiction");
    expect(card.preview).toEqual({
      name: "T1 General",
      previousName: "T1",
      taxFormDescription: null,
    });
    await confirm(card.descriptor);
    expect(forms.update).toHaveBeenCalledWith(USER, FORM, {
      name: "T1 General",
      description: null,
    });
  });

  it("deletes an unused form without clearing references, so a category that names it by confirm refuses it", async () => {
    const card = builder.buildTaxFormAction(USER, {
      type: "delete_tax_form",
      taxFormId: FORM,
      name: "T1",
      lineCount: 3,
      categoryCount: 0,
      retirementKindCount: 0,
    });
    expect(card.preview).toEqual({
      name: "T1",
      taxFormLineCount: 3,
      taxFormCategoryCount: 0,
      taxFormRetirementKindCount: 0,
    });
    await confirm(card.descriptor);
    expect(forms.remove).toHaveBeenCalledWith(USER, FORM, false, {
      expectedCategories: 0,
      expectedRetirementKinds: 0,
    });
  });

  it("clears at most the references the card showed on a form in use", async () => {
    const card = builder.buildTaxFormAction(USER, {
      type: "delete_tax_form",
      taxFormId: FORM,
      name: "T1",
      lineCount: 0,
      categoryCount: 2,
      retirementKindCount: 0,
    });
    await confirm(card.descriptor);
    expect(forms.remove).toHaveBeenCalledWith(USER, FORM, true, {
      expectedCategories: 2,
      expectedRetirementKinds: 0,
    });
  });

  it("clears a form only retirement plan kinds use, signing the kinds the card showed", async () => {
    const card = builder.buildTaxFormAction(USER, {
      type: "delete_tax_form",
      taxFormId: FORM,
      name: "T1",
      lineCount: 1,
      categoryCount: 0,
      retirementKindCount: 2,
    });
    expect(card.preview).toEqual(
      expect.objectContaining({
        taxFormCategoryCount: 0,
        taxFormRetirementKindCount: 2,
      }),
    );
    expect(card.descriptor).toEqual(
      expect.objectContaining({
        expectedCategoryCount: 0,
        expectedRetirementKindCount: 2,
      }),
    );
    await confirm(card.descriptor);
    expect(forms.remove).toHaveBeenCalledWith(USER, FORM, true, {
      expectedCategories: 0,
      expectedRetirementKinds: 2,
    });
  });

  it("expects no retirement plan kinds from a card signed before they were counted", async () => {
    const card = builder.buildTaxFormAction(USER, {
      type: "delete_tax_form",
      taxFormId: FORM,
      name: "T1",
      lineCount: 0,
      categoryCount: 1,
      retirementKindCount: 0,
    });
    const { expectedRetirementKindCount: _absent, ...legacy } =
      card.descriptor as DeleteTaxFormDescriptor;
    await confirm(legacy as AiActionDescriptor);
    expect(forms.remove).toHaveBeenCalledWith(USER, FORM, true, {
      expectedCategories: 1,
      expectedRetirementKinds: 0,
    });
  });

  it("adds, edits and deletes a line of the form the card names", async () => {
    const create = builder.buildTaxFormAction(USER, {
      type: "create_tax_form_line",
      taxFormId: FORM,
      formName: "T1",
      name: "Medical",
      lineNumber: "33099",
    });
    expect(create.preview).toEqual({
      name: "Medical",
      taxFormName: "T1",
      taxLineNumber: "33099",
    });
    await confirm(create.descriptor);
    expect(lines.create).toHaveBeenCalledWith(USER, FORM, {
      name: "Medical",
      lineNumber: "33099",
    });

    const update = builder.buildTaxFormAction(USER, {
      type: "update_tax_form_line",
      taxFormId: FORM,
      formName: "T1",
      lineId: LINE,
      currentName: "Medical",
      currentLineNumber: "33099",
      lineNumber: null,
    });
    expect(update.preview).toEqual({
      name: "Medical",
      taxFormName: "T1",
      taxLineNumber: null,
      previousTaxLineNumber: "33099",
    });
    await confirm(update.descriptor);
    expect(lines.update).toHaveBeenCalledWith(USER, FORM, LINE, {
      lineNumber: null,
    });

    const remove = builder.buildTaxFormAction(USER, {
      type: "delete_tax_form_line",
      taxFormId: FORM,
      formName: "T1",
      lineId: LINE,
      name: "Medical",
      lineNumber: null,
      categoryCount: 1,
      retirementKindCount: 1,
    });
    const result = await confirm(remove.descriptor);
    expect(lines.remove).toHaveBeenCalledWith(USER, FORM, LINE, true, {
      expectedCategories: 1,
      expectedRetirementKinds: 1,
    });
    expect(result).toEqual({ type: "delete_tax_form_line", id: LINE });
  });

  it("refuses a name the REST DTO refuses, writing nothing", async () => {
    const card = builder.buildTaxFormAction(USER, {
      type: "create_tax_form",
      name: "x".repeat(256),
      description: null,
      jurisdiction: null,
      lines: [],
    });
    await expect(confirm(card.descriptor)).rejects.toThrow();
    expect(forms.create).not.toHaveBeenCalled();
  });

  it("refuses a form create whose line the REST DTO refuses, writing nothing", async () => {
    const card = builder.buildTaxFormAction(USER, {
      type: "create_tax_form",
      name: "T1",
      description: null,
      jurisdiction: null,
      lines: [{ name: "Medical", lineNumber: "1".repeat(51) }],
    });
    await expect(confirm(card.descriptor)).rejects.toThrow();
    expect(forms.create).not.toHaveBeenCalled();
  });

  it("commits a batch of lines row by row, skipping the one that fails", async () => {
    lines.create
      .mockResolvedValueOnce({ id: "l1" })
      .mockRejectedValueOnce(new Error("taken"))
      .mockResolvedValueOnce({ id: "l3" });
    const card = builder.buildBatchActions(
      USER,
      "create_tax_form_line",
      [
        { taxFormId: FORM, name: "A", lineNumber: "1" },
        { taxFormId: FORM, name: "B", lineNumber: "2" },
        { taxFormId: FORM, name: "C", lineNumber: null },
      ],
      [],
    );
    const result = await confirm(card.descriptor);
    expect(lines.create).toHaveBeenCalledTimes(3);
    expect(lines.create).toHaveBeenLastCalledWith(USER, FORM, {
      name: "C",
      lineNumber: null,
    });
    expect(result.ids).toEqual(["l1", "l3"]);
    expect(result.skipped).toHaveLength(1);
  });

  it("commits an approved MCP card through the same executor", async () => {
    const card = builder.buildTaxFormAction(USER, {
      type: "delete_tax_form_line",
      taxFormId: FORM,
      formName: "T1",
      lineId: LINE,
      name: "Medical",
      lineNumber: "1",
      categoryCount: 0,
      retirementKindCount: 0,
    });
    await service.commitApproved(USER, card.descriptor);
    expect(lines.remove).toHaveBeenCalledWith(USER, FORM, LINE, false, {
      expectedCategories: 0,
      expectedRetirementKinds: 0,
    });
  });
});
