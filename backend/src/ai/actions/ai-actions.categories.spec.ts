import { ConflictException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { AiActionsService } from "./ai-actions.service";
import { AiActionSigningService } from "./ai-action-signing.service";
import { AiActionBuilderService } from "./ai-action-builder.service";
import { AiWriteLimiter } from "./ai-write-limiter";
import { AiActionDescriptor } from "./ai-action.types";
import { ConfirmAiActionDto } from "./dto/confirm-ai-action.dto";
import { createSingleUseTokenMock } from "../../test-helpers/single-use-token-testing";
import { createAuthAttemptCounterMock } from "../../test-helpers/auth-attempt-counter-testing";
import { AuthAttemptCounterService } from "../../auth/auth-attempt-counter.service";

const USER = "user-1";
const CAT = "c0000000-0000-4000-8000-000000000001";
const PARENT = "c0000000-0000-4000-8000-000000000002";
const GROUP = "c0000000-0000-4000-8000-000000000003";
const FORM = "c0000000-0000-4000-8000-000000000004";
const LINE = "c0000000-0000-4000-8000-000000000005";
const OTHER = "c0000000-0000-4000-8000-000000000006";

/**
 * The category cards `manage_categories` proposes: built by the real builder,
 * signed by the real signer and committed by the confirm endpoint's executors
 * through `CategoriesService`, with the REST DTOs' validation.
 */
describe("AiActionsService category actions", () => {
  let service: AiActionsService;
  let builder: AiActionBuilderService;
  let signing: AiActionSigningService;
  let categories: Record<string, jest.Mock>;

  beforeEach(() => {
    signing = new AiActionSigningService({
      get: jest
        .fn()
        .mockReturnValue("test-secret-key-at-least-32-chars-long!!"),
    } as unknown as ConfigService);
    builder = new AiActionBuilderService(signing);
    categories = {
      create: jest.fn().mockResolvedValue({ id: CAT }),
      update: jest.fn().mockResolvedValue({ id: CAT }),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    service = new AiActionsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      signing,
      new AiWriteLimiter(
        createAuthAttemptCounterMock() as unknown as AuthAttemptCounterService,
      ),
      {} as never,
      {} as never,
      createSingleUseTokenMock() as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      categories as never,
      {} as never,
    );
  });

  const confirm = (descriptor: AiActionDescriptor) =>
    service.confirm(USER, {
      actionId: descriptor.actionId,
      signature: signing.sign(descriptor),
      descriptor: descriptor as unknown as Record<string, unknown>,
    } as ConfirmAiActionDto);

  it("creates a subcategory with its group, mark, abbreviation and tax lines", async () => {
    const card = builder.buildCategoryAction(USER, {
      type: "create_category",
      name: "Internet",
      parentId: PARENT,
      parentName: "Bills",
      categoryType: "expense",
      description: null,
      color: "#112233",
      icon: null,
      autoSign: null,
      categoryGroupId: GROUP,
      groupName: "Essentials",
      budgetMark: "NEED",
      abbreviation: "NET",
      taxInclude: true,
      taxTreatment: "DEDUCTIBLE",
      taxPercentage: 50,
      taxLines: [
        {
          taxFormId: FORM,
          taxFormLineId: LINE,
          taxFormCopy: null,
          requiredTagIds: [],
          taxTreatment: null,
          taxPercentage: null,
          payeeMode: "any",
          payeeIds: [],
        },
      ],
      taxLineNames: [{ form: "T1", line: "33099 Medical", copy: null }],
    });
    expect(card.type).toBe("create_category");
    expect(card.preview).toEqual({
      name: "Internet",
      categoryParent: "Bills",
      categoryType: "expense",
      categoryColor: "#112233",
      categoryGroup: "Essentials",
      categoryBudgetMark: "NEED",
      categoryAbbreviation: "NET",
      categoryTaxInclude: true,
      categoryTaxTreatment: "DEDUCTIBLE",
      categoryTaxPercentage: 50,
      categoryTaxLines: [{ form: "T1", line: "33099 Medical", copy: null }],
    });
    expect(card.descriptor).toMatchObject({ markAs: "NEED" });
    const result = await confirm(card.descriptor);
    expect(categories.create).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({
        name: "Internet",
        type: "expense",
        parentId: PARENT,
        color: "#112233",
        categoryGroupId: GROUP,
        budgetMark: "NEED",
        abbreviation: "NET",
        taxInclude: true,
        taxTreatment: "DEDUCTIBLE",
        taxPercentage: 50,
        taxLines: [
          expect.objectContaining({ taxFormId: FORM, taxFormLineId: LINE }),
        ],
      }),
    );
    expect(result).toEqual({ type: "create_category", id: CAT });
  });

  it("writes only what an edit changes, and signs the tax lines it read", async () => {
    const card = builder.buildCategoryAction(USER, {
      type: "update_category",
      categoryId: CAT,
      currentName: "Bills: Phone",
      currentParentName: "Bills",
      currentParentId: PARENT,
      currentLeafName: "Phone",
      currentType: "expense",
      parentId: null,
      parentName: null,
      categoryGroupId: null,
      groupName: null,
      taxLines: [
        {
          taxFormId: FORM,
          taxFormLineId: null,
          taxFormCopy: null,
          requiredTagIds: [],
          taxTreatment: null,
          taxPercentage: null,
          payeeMode: "any",
          payeeIds: [],
        },
      ],
      expectedTaxLines: [],
      taxLineNames: [{ form: "T1", line: null, copy: null }],
      addedTaxLines: [{ form: "T1", line: null, copy: null }],
    });
    expect(card.descriptor).toEqual(
      expect.objectContaining({
        type: "update_category",
        categoryId: CAT,
        parentId: null,
        categoryGroupId: null,
        expectedTaxLines: [],
      }),
    );
    expect(card.descriptor).not.toHaveProperty("name");
    expect(card.descriptor).not.toHaveProperty("markAs");
    expect(card.preview).toMatchObject({
      name: "Bills: Phone",
      categoryParent: null,
      previousCategoryParent: "Bills",
      categoryGroup: null,
      addedCategoryTaxLines: [{ form: "T1", line: null, copy: null }],
    });
    await confirm(card.descriptor);
    const [, id, dto, options] = categories.update.mock.calls[0];
    expect(id).toBe(CAT);
    expect(dto).toMatchObject({
      parentId: null,
      categoryGroupId: null,
      taxLines: [expect.objectContaining({ taxFormId: FORM })],
    });
    expect(dto).not.toHaveProperty("name");
    expect(dto).not.toHaveProperty("expectedTaxLines");
    expect(options).toEqual({ expectedTaxLines: [] });
  });

  it("passes a top-level type change as the DTO's type", async () => {
    const card = builder.buildCategoryAction(USER, {
      type: "update_category",
      categoryId: CAT,
      currentName: "Gifts",
      currentParentName: null,
      currentParentId: null,
      currentLeafName: "Gifts",
      currentType: "expense",
      categoryType: "income",
      budgetMark: null,
    });
    await confirm(card.descriptor);
    expect(categories.update).toHaveBeenCalledWith(
      USER,
      CAT,
      expect.objectContaining({ type: "income", budgetMark: null }),
      {},
    );
  });

  it("reports a stale tax line edit refused at confirm, nothing else written", async () => {
    categories.update.mockRejectedValue(new ConflictException("changed"));
    const card = builder.buildCategoryAction(USER, {
      type: "update_category",
      categoryId: CAT,
      currentName: "Medical",
      currentParentName: null,
      currentParentId: null,
      currentLeafName: "Gifts",
      currentType: "expense",
      taxLines: [],
      expectedTaxLines: [
        {
          taxFormId: FORM,
          taxFormLineId: LINE,
          taxFormCopy: null,
          requiredTagIds: [],
          taxTreatment: null,
          taxPercentage: null,
          payeeMode: "any",
          payeeIds: [],
        },
      ],
      taxLineNames: [],
    });
    await expect(confirm(card.descriptor)).rejects.toThrow(ConflictException);
    expect(categories.create).not.toHaveBeenCalled();
  });

  it("deletes a category, moving its records to the signed target", async () => {
    const card = builder.buildCategoryAction(USER, {
      type: "delete_category",
      categoryId: CAT,
      name: "Medical",
      usageCount: 3,
      reassignTo: OTHER,
      reassignToName: "Health",
    });
    expect(card.preview).toEqual({
      name: "Medical",
      categoryUsageCount: 3,
      categoryReassignTo: "Health",
    });
    await confirm(card.descriptor);
    expect(categories.remove).toHaveBeenCalledWith(USER, CAT, OTHER, {
      refuseInvestmentHolders: false,
    });
  });

  it("deletes an unused category with no reassign", async () => {
    const card = builder.buildCategoryAction(USER, {
      type: "delete_category",
      categoryId: CAT,
      name: "Old",
      usageCount: 0,
    });
    expect(card.descriptor).not.toHaveProperty("reassignTo");
    await confirm(card.descriptor);
    // The card showed it unused: an investment charge that holds it by now
    // refuses the delete rather than being cleared unseen.
    expect(categories.remove).toHaveBeenCalledWith(USER, CAT, undefined, {
      refuseInvestmentHolders: true,
    });
  });

  it("commits a batch row by row, skipping one the service refuses", async () => {
    categories.remove
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new ConflictException("in use"));
    const card = builder.buildBatchActions(
      USER,
      "delete_category",
      [{ categoryId: CAT }, { categoryId: OTHER, reassignTo: "uncategorized" }],
      [],
    );
    const result = await confirm(card.descriptor);
    expect(result.ids).toEqual([CAT]);
    expect(result.skipped).toEqual([expect.objectContaining({ index: 1 })]);
    expect(categories.remove).toHaveBeenLastCalledWith(
      USER,
      OTHER,
      "uncategorized",
      { refuseInvestmentHolders: false },
    );
  });
});
