import { ConfigService } from "@nestjs/config";
import { AuthAttemptCounterService } from "../../auth/auth-attempt-counter.service";
import { createAuthAttemptCounterMock } from "../../test-helpers/auth-attempt-counter-testing";
import { createSingleUseTokenMock } from "../../test-helpers/single-use-token-testing";
import { AiActionBuilderService } from "./ai-action-builder.service";
import { AiActionSigningService } from "./ai-action-signing.service";
import { AiActionsService } from "./ai-actions.service";
import { AiWriteLimiter } from "./ai-write-limiter";
import { ConfirmAiActionDto } from "./dto/confirm-ai-action.dto";

const USER = "user-1";
const TX = "c0000000-0000-4000-8000-000000000001";

/** An approved proposal about a bank row commits through `BankRowDecisionsService` (issue #3486). */
describe("AiActionsService bank row decisions", () => {
  const signing = new AiActionSigningService({
    get: () => "test-secret-key-at-least-32-chars-long!!",
  } as unknown as ConfigService);
  const builder = new AiActionBuilderService(signing);
  const decisions = { apply: jest.fn().mockResolvedValue(TX) };
  const limiter = new AiWriteLimiter(
    createAuthAttemptCounterMock() as unknown as AuthAttemptCounterService,
  );
  const service = new AiActionsService(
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
    {} as never,
    {} as never,
    {} as never,
    decisions as never,
  );
  const action = () =>
    builder.buildDecideBankRow(USER, {
      aiReviewRequestId: "request-1",
      waitingRowId: "row-1",
      transactionId: TX,
      decision: "merge",
      expected: {} as never,
      accountName: "Checking",
      card: {} as never,
    });
  const confirm = (
    card: ReturnType<typeof action>,
    descriptor: object = card.descriptor,
  ) =>
    service.confirm(USER, {
      actionId: card.actionId,
      signature: card.signature,
      descriptor: descriptor as Record<string, unknown>,
    } as ConfirmAiActionDto);

  beforeEach(() => decisions.apply.mockClear());

  it("writes the signed decision and counts as one write", async () => {
    const card = action();
    const before = (await limiter.checkLimit(USER)).currentCount;
    await expect(confirm(card)).resolves.toEqual({
      type: "decide_bank_row",
      id: TX,
    });
    expect(decisions.apply).toHaveBeenCalledWith(USER, card.descriptor);
    expect((await limiter.checkLimit(USER)).currentCount).toBe(before + 1);
  });

  it("refuses a decision changed after it was signed", async () => {
    const card = action();
    await expect(
      confirm(card, { ...card.descriptor, decision: "except" }),
    ).rejects.toMatchObject({ status: 400 });
    expect(decisions.apply).not.toHaveBeenCalled();
  });
});
