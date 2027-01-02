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
const CATEGORY = "c0000000-0000-4000-8000-000000000001";
const FORM = "f0000000-0000-4000-8000-000000000001";
const LINE = "a0000000-0000-4000-8000-000000000001";
const TAG = "d0000000-0000-4000-8000-000000000001";

/**
 * The card `manage_category_tax_lines` proposes (issue #3021): built by the
 * real builder, signed by the real signer and committed by the confirm
 * endpoint through `CategoriesService.update` with the REST DTO's
 * validation and the list the card read.
 */
describe("AiActionsService category tax line actions", () => {
  let service: AiActionsService;
  let builder: AiActionBuilderService;
  let signing: AiActionSigningService;
  let categories: { update: jest.Mock };

  beforeEach(() => {
    signing = new AiActionSigningService({
      get: jest
        .fn()
        .mockReturnValue("test-secret-key-at-least-32-chars-long!!"),
    } as unknown as ConfigService);
    builder = new AiActionBuilderService(signing);
    categories = { update: jest.fn().mockResolvedValue({ id: CATEGORY }) };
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

  const link = (requiredTagIds: string[]) => ({
    taxFormId: FORM,
    taxFormLineId: LINE,
    taxFormCopy: null,
    requiredTagIds,
    taxTreatment: null,
    taxPercentage: null,
    payeeMode: "any" as const,
    payeeIds: [],
  });

  const card = () =>
    builder.buildCategoryTaxLinesAction(USER, {
      categoryId: CATEGORY,
      categoryName: "Health: Dental",
      op: "update",
      expectedTaxLines: [link([])],
      taxLines: [link([TAG])],
      display: {
        taxFormName: "T1 General",
        taxLineLabel: "33099 Medical expenses",
        taxFormCopy: null,
        requiredTagNames: ["Family"],
        lineTaxTreatment: null,
        lineTaxPercentage: null,
        previousRequiredTagNames: [],
        payeeMode: "any",
        payeeNames: [],
      },
    });

  it("shows the category and the link it changes", () => {
    const action = card();
    expect(action.type).toBe("update_category_tax_lines");
    expect(action.preview).toEqual({
      name: "Health: Dental",
      categoryTaxLineOp: "update",
      taxFormName: "T1 General",
      taxLineLabel: "33099 Medical expenses",
      taxFormCopy: null,
      requiredTagNames: ["Family"],
      lineTaxTreatment: null,
      lineTaxPercentage: null,
      previousRequiredTagNames: [],
      payeeMode: "any",
      payeeNames: [],
    });
  });

  it("writes the list the card leaves, refusing unless the stored list is the one it read", async () => {
    const action = card();
    const result = await confirm(action.descriptor);
    expect(categories.update).toHaveBeenCalledWith(
      USER,
      CATEGORY,
      expect.objectContaining({
        taxLines: [expect.objectContaining({ ...link([TAG]) })],
      }),
      { expectedTaxLines: [link([])] },
    );
    expect(result).toEqual({ type: "update_category_tax_lines", id: CATEGORY });
  });

  it("refuses a signed list carrying a tag id that is not a UUID", async () => {
    const action = builder.buildCategoryTaxLinesAction(USER, {
      categoryId: CATEGORY,
      categoryName: "Health: Dental",
      op: "add",
      expectedTaxLines: [],
      taxLines: [link(["not-a-uuid"])],
      display: {
        taxFormName: "T1 General",
        taxLineLabel: null,
        taxFormCopy: null,
        requiredTagNames: [],
        lineTaxTreatment: null,
        lineTaxPercentage: null,
        payeeMode: "any",
        payeeNames: [],
      },
    });
    await expect(confirm(action.descriptor)).rejects.toThrow();
    expect(categories.update).not.toHaveBeenCalled();
  });
});
