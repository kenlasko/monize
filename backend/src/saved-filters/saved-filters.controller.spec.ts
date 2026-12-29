import { ExecutionContext, ForbiddenException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { ALLOW_PAT_KEY } from "../auth/pat-access/pat-access.decorator";
import { AccountDelegateGuard } from "../delegation/guards/account-delegate.guard";
import { SavedFiltersController } from "./saved-filters.controller";
import { SavedFiltersService } from "./saved-filters.service";

const HANDLERS = ["list", "create", "update", "remove"] as const;

describe("SavedFiltersController", () => {
  const req = { user: { id: "user-1" } };
  const row = { id: "f-1", surface: "bills", name: "Rent" };
  const service = {
    list: jest.fn().mockResolvedValue([row]),
    create: jest.fn().mockResolvedValue(row),
    update: jest.fn().mockResolvedValue(row),
    remove: jest.fn().mockResolvedValue(undefined),
  };
  const controller = new SavedFiltersController(
    service as unknown as SavedFiltersService,
  );

  it("takes the owner from the JWT on every route", async () => {
    const dto = {
      surface: "bills" as const,
      name: "Rent",
      filters: { search: "rent" },
    };

    await expect(controller.list(req, { surface: "bills" })).resolves.toEqual([
      row,
    ]);
    await expect(controller.create(req, dto)).resolves.toBe(row);
    await expect(controller.update(req, "f-1", { name: "Home" })).resolves.toBe(
      row,
    );
    await expect(controller.remove(req, "f-1")).resolves.toBeUndefined();

    expect(service.list).toHaveBeenCalledWith("user-1", "bills");
    expect(service.create).toHaveBeenCalledWith("user-1", dto);
    expect(service.update).toHaveBeenCalledWith("user-1", "f-1", {
      name: "Home",
    });
    expect(service.remove).toHaveBeenCalledWith("user-1", "f-1");
  });

  /**
   * A saved filter names accounts a delegate may not see. The guard is the real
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
      getHandler: () => SavedFiltersController.prototype[name],
      getClass: () => SavedFiltersController,
    } as unknown as ExecutionContext;

    return expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it("is not open to a personal access token", () => {
    expect(
      Reflect.getMetadata(ALLOW_PAT_KEY, SavedFiltersController),
    ).toBeUndefined();
  });
});
