import { Test, TestingModule } from "@nestjs/testing";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { DeleteTaxFormQueryDto } from "./dto/tax-form-query.dto";
import { TaxFormsController } from "./tax-forms.controller";
import { TaxFormLinesController } from "./tax-form-lines.controller";
import { TaxFormsService } from "./tax-forms.service";
import { TaxFormLinesService } from "./tax-form-lines.service";
import { ALLOW_PAT_KEY } from "../auth/pat-access/pat-access.decorator";
import {
  ALLOW_DELEGATE_KEY,
  DELEGATE_CAPABILITY_KEY,
} from "../delegation/decorators/delegate-access.decorator";

const req = { user: { id: "user-1" } };
/** An acting delegate: authenticated as `delegate-1`, reading `user-1`'s data. */
const delegateReq = { user: { id: "user-1", realUserId: "delegate-1" } };

const line = {
  id: "l-1",
  taxFormId: "f-1",
  lineNumber: "20800",
  name: "RRSP",
  externalRef: null,
  createdAt: new Date("2026-01-01"),
  categoryCount: 1,
  retirementKindCount: 2,
};
const form = {
  id: "f-1",
  name: "T1",
  description: null,
  jurisdiction: "CA",
  externalRef: null,
  createdAt: new Date("2026-01-01"),
  categoryCount: 3,
  retirementKindCount: 2,
  lines: [line],
};

function capability(target: object, handler: string) {
  return Reflect.getMetadata(
    DELEGATE_CAPABILITY_KEY,
    (target as Record<string, object>)[handler],
  );
}
function allowsDelegate(target: object, handler: string) {
  return Reflect.getMetadata(
    ALLOW_DELEGATE_KEY,
    (target as Record<string, object>)[handler],
  );
}

describe("TaxFormsController", () => {
  let controller: TaxFormsController;
  let forms: Partial<Record<keyof TaxFormsService, jest.Mock>>;

  beforeEach(async () => {
    forms = {
      findAll: jest.fn().mockResolvedValue("list"),
      findOne: jest.fn().mockResolvedValue("one"),
      create: jest.fn().mockResolvedValue("created"),
      update: jest.fn().mockResolvedValue("updated"),
      remove: jest.fn().mockResolvedValue({ categoriesCleared: 2 }),
    };
    const module: TestingModule = await Test.createTestingModule({
      controllers: [TaxFormsController],
      providers: [{ provide: TaxFormsService, useValue: forms }],
    }).compile();
    controller = module.get(TaxFormsController);
  });

  it("lists with the search text, the user id taken from the JWT", async () => {
    await expect(controller.findAll(req, { search: "t1" })).resolves.toBe(
      "list",
    );
    expect(forms.findAll).toHaveBeenCalledWith("user-1", "t1");
  });

  it("reads, creates and updates on the caller's ledger", async () => {
    await controller.findOne(req, "f-1");
    expect(forms.findOne).toHaveBeenCalledWith("user-1", "f-1");
    await controller.create(req, { name: "T1" });
    expect(forms.create).toHaveBeenCalledWith("user-1", { name: "T1" });
    await controller.update(req, "f-1", { name: "T2" });
    expect(forms.update).toHaveBeenCalledWith("user-1", "f-1", {
      name: "T2",
    });
  });

  it("deletes without clearing references unless asked", async () => {
    await controller.remove(req, "f-1", {});
    expect(forms.remove).toHaveBeenLastCalledWith(
      "user-1",
      "f-1",
      false,
      { expectedCategories: undefined, expectedRetirementKinds: undefined },
      false,
    );
    await expect(
      controller.remove(req, "f-1", { clearReferences: true }),
    ).resolves.toEqual({ categoriesCleared: 2 });
    expect(forms.remove).toHaveBeenLastCalledWith(
      "user-1",
      "f-1",
      true,
      { expectedCategories: undefined, expectedRetirementKinds: undefined },
      false,
    );
  });

  it("passes the counts the confirmation showed down to the delete", async () => {
    await controller.remove(req, "f-1", {
      clearReferences: true,
      expectedCategories: 2,
      expectedRetirementKinds: 1,
    });
    expect(forms.remove).toHaveBeenLastCalledWith(
      "user-1",
      "f-1",
      true,
      { expectedCategories: 2, expectedRetirementKinds: 1 },
      false,
    );
  });

  it("gives the owner the retirement plan kind counts", async () => {
    forms.findAll!.mockResolvedValue([form]);
    const [owned] = (await controller.findAll(req, {})) as (typeof form)[];
    expect(owned.retirementKindCount).toBe(2);
    expect(owned.lines[0].retirementKindCount).toBe(2);
  });

  it("hides the retirement plan kind counts from an acting delegate", async () => {
    forms.findAll!.mockResolvedValue([form]);
    const [seen] = await controller.findAll(delegateReq, {});
    expect(seen).not.toHaveProperty("retirementKindCount");
    expect(seen.lines[0]).not.toHaveProperty("retirementKindCount");
    expect(seen).toMatchObject({ id: "f-1", categoryCount: 3 });
    expect(seen.lines[0]).toMatchObject({ id: "l-1", categoryCount: 1 });
    expect(forms.findAll).toHaveBeenCalledWith("user-1", undefined);
  });

  it("tells the delete an acting delegate asked for it", async () => {
    await controller.remove(delegateReq, "f-1", { clearReferences: true });
    expect(forms.remove).toHaveBeenLastCalledWith(
      "user-1",
      "f-1",
      true,
      { expectedCategories: undefined, expectedRetirementKinds: undefined },
      true,
    );
  });

  it("gates a delegate's writes on the categories capability, as categories are", () => {
    const proto = TaxFormsController.prototype as unknown as object;
    expect(allowsDelegate(proto, "findAll")).toBe(true);
    expect(capability(proto, "findAll")).toBeUndefined();
    expect(capability(proto, "create")).toEqual({
      resource: "categories",
      operation: "create",
    });
    expect(capability(proto, "update")).toEqual({
      resource: "categories",
      operation: "edit",
    });
    expect(capability(proto, "remove")).toEqual({
      resource: "categories",
      operation: "delete",
    });
  });

  it("is opened to personal access tokens, like /categories", () => {
    expect(Reflect.getMetadata(ALLOW_PAT_KEY, TaxFormsController)).toBe(true);
    expect(Reflect.getMetadata(ALLOW_PAT_KEY, TaxFormLinesController)).toBe(
      true,
    );
  });
});

describe("TaxFormLinesController", () => {
  let controller: TaxFormLinesController;
  let lines: Partial<Record<keyof TaxFormLinesService, jest.Mock>>;

  beforeEach(async () => {
    lines = {
      findAll: jest.fn().mockResolvedValue("list"),
      findOne: jest.fn().mockResolvedValue("one"),
      create: jest.fn().mockResolvedValue("created"),
      update: jest.fn().mockResolvedValue("updated"),
      remove: jest.fn().mockResolvedValue({ categoriesCleared: 0 }),
    };
    const module: TestingModule = await Test.createTestingModule({
      controllers: [TaxFormLinesController],
      providers: [{ provide: TaxFormLinesService, useValue: lines }],
    }).compile();
    controller = module.get(TaxFormLinesController);
  });

  it("passes the form and line ids with the caller's id", async () => {
    await controller.findAll(req, "f-1");
    expect(lines.findAll).toHaveBeenCalledWith("user-1", "f-1");
    await controller.findOne(req, "f-1", "l-1");
    expect(lines.findOne).toHaveBeenCalledWith("user-1", "f-1", "l-1");
    await controller.create(req, "f-1", { name: "Rent" });
    expect(lines.create).toHaveBeenCalledWith("user-1", "f-1", {
      name: "Rent",
    });
    await controller.update(req, "f-1", "l-1", { name: "Rent paid" });
    expect(lines.update).toHaveBeenCalledWith("user-1", "f-1", "l-1", {
      name: "Rent paid",
    });
  });

  it("deletes without clearing references unless asked", async () => {
    await controller.remove(req, "f-1", "l-1", {});
    expect(lines.remove).toHaveBeenLastCalledWith(
      "user-1",
      "f-1",
      "l-1",
      false,
      { expectedCategories: undefined, expectedRetirementKinds: undefined },
      false,
    );
    await controller.remove(req, "f-1", "l-1", {
      clearReferences: true,
      expectedCategories: 0,
      expectedRetirementKinds: 1,
    });
    expect(lines.remove).toHaveBeenLastCalledWith(
      "user-1",
      "f-1",
      "l-1",
      true,
      { expectedCategories: 0, expectedRetirementKinds: 1 },
      false,
    );
  });

  it("gives the owner each line's retirement plan kind count", async () => {
    lines.findAll!.mockResolvedValue([line]);
    const [owned] = (await controller.findAll(req, "f-1")) as (typeof line)[];
    expect(owned.retirementKindCount).toBe(2);
  });

  it("hides each line's retirement plan kind count from an acting delegate", async () => {
    lines.findAll!.mockResolvedValue([line]);
    const [seen] = await controller.findAll(delegateReq, "f-1");
    expect(seen).not.toHaveProperty("retirementKindCount");
    expect(seen).toMatchObject({ id: "l-1", categoryCount: 1 });
  });

  it("tells the line delete an acting delegate asked for it", async () => {
    await controller.remove(delegateReq, "f-1", "l-1", {});
    expect(lines.remove).toHaveBeenLastCalledWith(
      "user-1",
      "f-1",
      "l-1",
      false,
      { expectedCategories: undefined, expectedRetirementKinds: undefined },
      true,
    );
  });

  it("gates a delegate's writes on the categories capability", () => {
    const proto = TaxFormLinesController.prototype as unknown as object;
    expect(allowsDelegate(proto, "findAll")).toBe(true);
    expect(capability(proto, "create")).toEqual({
      resource: "categories",
      operation: "create",
    });
    expect(capability(proto, "update")).toEqual({
      resource: "categories",
      operation: "edit",
    });
    expect(capability(proto, "remove")).toEqual({
      resource: "categories",
      operation: "delete",
    });
  });
});

describe("DeleteTaxFormQueryDto", () => {
  const errors = (query: Record<string, unknown>) =>
    validateSync(plainToInstance(DeleteTaxFormQueryDto, query), {
      whitelist: true,
      forbidNonWhitelisted: true,
    });

  it("reads the expected counts a confirmation showed from the query string", () => {
    const dto = plainToInstance(DeleteTaxFormQueryDto, {
      clearReferences: "true",
      expectedCategories: "2",
      expectedRetirementKinds: "0",
    });
    expect(dto).toMatchObject({
      clearReferences: true,
      expectedCategories: 2,
      expectedRetirementKinds: 0,
    });
    expect(
      errors({ expectedCategories: "2", expectedRetirementKinds: "1" }),
    ).toHaveLength(0);
  });

  it("refuses a negative, fractional or non-numeric count, and a repeated key", () => {
    expect(errors({ expectedRetirementKinds: "-1" })).toHaveLength(1);
    expect(errors({ expectedRetirementKinds: "1.5" })).toHaveLength(1);
    expect(errors({ expectedCategories: "many" })).toHaveLength(1);
    expect(errors({ expectedCategories: ["1", "2"] })).toHaveLength(1);
  });
});
