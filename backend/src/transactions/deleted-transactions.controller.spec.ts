import { PAGINATION_MAX_LIMIT } from "../common/dto/pagination-query.dto";
import "reflect-metadata";
import { PATH_METADATA, GUARDS_METADATA } from "@nestjs/common/constants";
import { validate } from "class-validator";
import { plainToInstance } from "class-transformer";
import { AuthGuard } from "@nestjs/passport";
import { ALLOW_PAT_KEY } from "../auth/pat-access/pat-access.decorator";
import { DeletedTransactionsController } from "./deleted-transactions.controller";
import { DeletedTransactionsService } from "./deleted-transactions.service";
import { DeletedTransactionsQueryDto } from "./dto/deleted-transactions-query.dto";
import { TransactionsModule } from "./transactions.module";

describe("DeletedTransactionsController", () => {
  it("lists with the JWT's user id, never a request value", () => {
    const service = { list: jest.fn().mockReturnValue("page") };
    const controller = new DeletedTransactionsController(
      service as unknown as DeletedTransactionsService,
    );
    const query = new DeletedTransactionsQueryDto();

    expect(controller.list({ user: { id: "jwt-user" } }, query)).toBe("page");

    expect(service.list).toHaveBeenCalledWith("jwt-user", query);
  });

  it("is a JWT-only route with no personal access token access", () => {
    expect(
      Reflect.getMetadata(PATH_METADATA, DeletedTransactionsController),
    ).toBe("transactions/deleted");
    expect(
      Reflect.getMetadata(GUARDS_METADATA, DeletedTransactionsController),
    ).toEqual([AuthGuard("jwt")]);
    expect(
      Reflect.getMetadata(ALLOW_PAT_KEY, DeletedTransactionsController),
    ).toBeUndefined();
  });

  it("is registered before TransactionsController, so `deleted` is never read as an :id", () => {
    const controllers: unknown[] = Reflect.getMetadata(
      "controllers",
      TransactionsModule,
    );
    const names = controllers.map((c) => (c as { name: string }).name);
    expect(
      names.indexOf("DeletedTransactionsController"),
    ).toBeGreaterThanOrEqual(0);
    expect(names.indexOf("DeletedTransactionsController")).toBeLessThan(
      names.indexOf("TransactionsController"),
    );
  });
});

describe("DeletedTransactionsQueryDto", () => {
  const check = (raw: Record<string, unknown>) =>
    validate(plainToInstance(DeletedTransactionsQueryDto, raw));

  it("accepts every filter", async () => {
    expect(
      await check({
        page: "2",
        limit: "20",
        accountId: "33333333-3333-4333-8333-333333333333",
        from: "2026-03-01",
        to: "2026-03-31",
        search: "milk",
      }),
    ).toEqual([]);
  });

  it("accepts an empty bound or an empty account as no filter", async () => {
    expect(await check({ from: "", to: "", accountId: "" })).toEqual([]);
    const dto = plainToInstance(DeletedTransactionsQueryDto, { accountId: "" });
    expect(dto.accountId).toBeUndefined();
  });

  it("reads includeSuperseded as a boolean flag", async () => {
    const read = (value: string) =>
      plainToInstance(DeletedTransactionsQueryDto, {
        includeSuperseded: value,
      }).includeSuperseded;
    expect(read("true")).toBe(true);
    expect(read("false")).toBe(false);
    expect(await check({ includeSuperseded: "true" })).toEqual([]);
    expect(
      (await check({ includeSuperseded: "maybe" })).length,
    ).toBeGreaterThan(0);
  });

  it("accepts a page size of the caller's choosing past the old 200 cap (#2993)", async () => {
    expect(await check({ limit: "5000" })).toEqual([]);
    expect(await check({ limit: String(PAGINATION_MAX_LIMIT) })).toEqual([]);
    expect(
      plainToInstance(DeletedTransactionsQueryDto, { limit: "5000" }).limit,
    ).toBe(5000);
  });

  it.each([
    ["a calendar date that does not exist", { from: "2026-02-30" }],
    ["a malformed date", { to: "yesterday" }],
    ["a non-UUID account", { accountId: "abc" }],
    ["a page size over the cap", { limit: String(PAGINATION_MAX_LIMIT + 1) }],
    ["a page size below one", { limit: "0" }],
    ["a fractional page size", { limit: "2.5" }],
    ["a page below one", { page: "0" }],
    ["an oversized search", { search: "x".repeat(101) }],
  ])("refuses %s", async (_name, raw) => {
    expect((await check(raw)).length).toBeGreaterThan(0);
  });
});
