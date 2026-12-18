import { HttpStatus } from "@nestjs/common";
import { Test, TestingModule } from "@nestjs/testing";
import { ALLOW_PAT_KEY } from "../auth/pat-access/pat-access.decorator";
import { ALLOW_DELEGATE_KEY } from "../delegation/decorators/delegate-access.decorator";
import { AccountStatementsController } from "./account-statements.controller";
import { AccountStatementsService } from "./account-statements.service";

describe("AccountStatementsController", () => {
  let controller: AccountStatementsController;
  let service: Record<
    keyof Pick<
      AccountStatementsService,
      "list" | "ensure" | "update" | "remove"
    >,
    jest.Mock
  >;
  const req = { user: { id: "user-1" } };
  const statement = { id: "st-1", accountId: "acc-1" };

  beforeEach(async () => {
    service = {
      list: jest.fn().mockResolvedValue([statement]),
      ensure: jest.fn(),
      update: jest.fn().mockResolvedValue(statement),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AccountStatementsController],
      providers: [{ provide: AccountStatementsService, useValue: service }],
    }).compile();
    controller = module.get(AccountStatementsController);
  });

  it("is open to a personal access token and offers no delegate access", () => {
    expect(
      Reflect.getMetadata(ALLOW_PAT_KEY, AccountStatementsController),
    ).toBe(true);
    expect(
      Reflect.getMetadata(ALLOW_DELEGATE_KEY, AccountStatementsController),
    ).toBeUndefined();
    for (const handler of ["list", "ensure", "update", "remove"] as const) {
      expect(
        Reflect.getMetadata(
          ALLOW_DELEGATE_KEY,
          AccountStatementsController.prototype[handler],
        ),
      ).toBeUndefined();
    }
  });

  it("lists with the caller's id and the optional date", async () => {
    await expect(controller.list(req, "acc-1", "2026-11-30")).resolves.toEqual([
      statement,
    ]);
    expect(service.list).toHaveBeenCalledWith("user-1", "acc-1", "2026-11-30");
  });

  it("answers 201 for a created statement, leaving the default status", async () => {
    service.ensure.mockResolvedValue({ statement, created: true });
    const res = { status: jest.fn() };
    const dto = { statementDate: "2026-11-30", statementBalance: 5 };

    await expect(
      controller.ensure(req, "acc-1", dto, res as never),
    ).resolves.toBe(statement);
    expect(service.ensure).toHaveBeenCalledWith("user-1", "acc-1", dto);
    expect(res.status).not.toHaveBeenCalled();
  });

  it("answers 200 for an existing statement", async () => {
    service.ensure.mockResolvedValue({ statement, created: false });
    const res = { status: jest.fn() };

    await controller.ensure(
      req,
      "acc-1",
      { statementDate: "2026-11-30" },
      res as never,
    );
    expect(res.status).toHaveBeenCalledWith(HttpStatus.OK);
  });

  it("updates and removes with the caller's id", async () => {
    await controller.update(req, "st-1", { statementBalance: null });
    expect(service.update).toHaveBeenCalledWith("user-1", "st-1", {
      statementBalance: null,
    });
    await controller.remove(req, "st-1");
    expect(service.remove).toHaveBeenCalledWith("user-1", "st-1");
  });
});
