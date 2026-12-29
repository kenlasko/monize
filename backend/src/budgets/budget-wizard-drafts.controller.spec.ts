import { ExecutionContext, ForbiddenException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { ALLOW_PAT_KEY } from "../auth/pat-access/pat-access.decorator";
import { AccountDelegateGuard } from "../delegation/guards/account-delegate.guard";
import { BudgetWizardDraftsController } from "./budget-wizard-drafts.controller";
import { BudgetWizardDraftsService } from "./budget-wizard-drafts.service";
import { BudgetsModule } from "./budgets.module";

const HANDLERS = ["find", "save", "remove"] as const;

describe("BudgetWizardDraftsController", () => {
  const req = { user: { id: "user-1" } };
  const saved = { id: "d-1", revision: 2, updatedAt: new Date() };
  const service = {
    find: jest.fn().mockResolvedValue(null),
    save: jest.fn().mockResolvedValue(saved),
    remove: jest.fn().mockResolvedValue(undefined),
  };
  const controller = new BudgetWizardDraftsController(
    service as unknown as BudgetWizardDraftsService,
  );

  it("takes the owner from the JWT on every route", async () => {
    const dto = {
      sessionId: "s-1",
      baseRevision: 1,
      revision: 2,
      formatVersion: 1,
      payload: {},
    };
    // An empty body would reach the client as "", so no draft is said outright.
    await expect(controller.find(req)).resolves.toEqual({ draft: null });
    await expect(controller.save(req, "d-1", dto)).resolves.toBe(saved);
    await expect(controller.remove(req, "d-1", 2)).resolves.toBeUndefined();

    expect(service.find).toHaveBeenCalledWith("user-1");
    expect(service.save).toHaveBeenCalledWith("user-1", "d-1", dto);
    expect(service.remove).toHaveBeenCalledWith("user-1", "d-1", 2);
  });

  it("is registered before the controller whose :id would match its path", () => {
    const controllers = Reflect.getMetadata("controllers", BudgetsModule);
    expect(controllers[0]).toBe(BudgetWizardDraftsController);
  });

  /**
   * A delegate reads budgets and never makes one. The guard is the real
   * one, reading the real route metadata: it fails if any route is ever opened.
   */
  it.each(HANDLERS)("refuses a delegate acting for the owner on %s", (name) => {
    const guard = new AccountDelegateGuard(
      new Reflector(),
      {
        verify: () => ({
          sub: "11111111-1111-4111-8111-111111111111",
          actingAsUserId: "22222222-2222-4222-8222-222222222222",
          delegationId: "33333333-3333-4333-8333-333333333333",
        }),
      } as never,
      {} as never,
      {} as never,
    );
    const context = {
      getType: () => "http",
      switchToHttp: () => ({
        getRequest: () => ({ headers: { authorization: "Bearer t" } }),
      }),
      getHandler: () => BudgetWizardDraftsController.prototype[name],
      getClass: () => BudgetWizardDraftsController,
    } as unknown as ExecutionContext;

    return expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it("is not open to a personal access token", () => {
    expect(
      Reflect.getMetadata(ALLOW_PAT_KEY, BudgetWizardDraftsController),
    ).toBeUndefined();
  });
});
