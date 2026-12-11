import { Test, TestingModule } from "@nestjs/testing";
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
    expect(forms.remove).toHaveBeenLastCalledWith("user-1", "f-1", false);
    await expect(
      controller.remove(req, "f-1", { clearReferences: true }),
    ).resolves.toEqual({ categoriesCleared: 2 });
    expect(forms.remove).toHaveBeenLastCalledWith("user-1", "f-1", true);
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

  it("is not opened to personal access tokens", () => {
    expect(
      Reflect.getMetadata(ALLOW_PAT_KEY, TaxFormsController),
    ).toBeUndefined();
    expect(
      Reflect.getMetadata(ALLOW_PAT_KEY, TaxFormLinesController),
    ).toBeUndefined();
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
    );
    await controller.remove(req, "f-1", "l-1", { clearReferences: true });
    expect(lines.remove).toHaveBeenLastCalledWith("user-1", "f-1", "l-1", true);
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
