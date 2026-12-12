import { Test, TestingModule } from "@nestjs/testing";
import { CategoryGroupsController } from "./category-groups.controller";
import { CategoryGroupsService } from "./category-groups.service";
import { JointCategoriesService } from "./joint-categories.service";
import {
  ALLOW_DELEGATE_KEY,
  DELEGATE_CAPABILITY_KEY,
} from "../delegation/decorators/delegate-access.decorator";

describe("CategoryGroupsController", () => {
  let controller: CategoryGroupsController;
  let groups: Partial<Record<keyof CategoryGroupsService, jest.Mock>>;
  let joint: Partial<Record<keyof JointCategoriesService, jest.Mock>>;
  const req = { user: { id: "user-1" } };

  beforeEach(async () => {
    groups = {
      findAll: jest.fn().mockResolvedValue("list"),
      findOne: jest.fn().mockResolvedValue("one"),
      create: jest.fn().mockResolvedValue("created"),
      update: jest.fn().mockResolvedValue("updated"),
      remove: jest.fn().mockResolvedValue({ categoriesCleared: 2 }),
    };
    joint = { createGroup: jest.fn().mockResolvedValue("joint-created") };
    const module: TestingModule = await Test.createTestingModule({
      controllers: [CategoryGroupsController],
      providers: [
        { provide: CategoryGroupsService, useValue: groups },
        { provide: JointCategoriesService, useValue: joint },
      ],
    }).compile();
    controller = module.get(CategoryGroupsController);
  });

  it("lists the caller's groups", async () => {
    await expect(controller.findAll(req)).resolves.toBe("list");
    expect(groups.findAll).toHaveBeenCalledWith("user-1");
  });

  it("reads one group by id", async () => {
    await expect(controller.findOne(req, "g-1")).resolves.toBe("one");
    expect(groups.findOne).toHaveBeenCalledWith("user-1", "g-1");
  });

  it("creates on the caller's ledger, the user id taken from the JWT", async () => {
    const dto = { name: "Kids" };
    await expect(controller.create(req, dto)).resolves.toBe("created");
    expect(groups.create).toHaveBeenCalledWith("user-1", dto);
  });

  it("updates a group", async () => {
    const dto = { name: "Children" };
    await expect(controller.update(req, "g-1", dto)).resolves.toBe("updated");
    expect(groups.update).toHaveBeenCalledWith("user-1", "g-1", dto);
  });

  it("answers a delete with how many categories lost the group", async () => {
    await expect(controller.remove(req, "g-1", {})).resolves.toEqual({
      categoriesCleared: 2,
    });
    expect(groups.remove).toHaveBeenCalledWith("user-1", "g-1", false);
  });

  it("passes clearReferences through only when it is true", async () => {
    await controller.remove(req, "g-1", { clearReferences: true });
    expect(groups.remove).toHaveBeenCalledWith("user-1", "g-1", true);
  });

  it("creates for a joint account as the REAL user, on the owner's ledger", async () => {
    const dto = { name: "Kids" };
    await expect(
      controller.createForJointAccount(
        { user: { id: "user-1", realUserId: "grantee-1" } },
        "acc-1",
        dto,
      ),
    ).resolves.toBe("joint-created");
    expect(joint.createGroup).toHaveBeenCalledWith("grantee-1", "acc-1", dto);
  });

  it("gates a delegate's writes on the categories capability, as categories are", () => {
    const capability = (handler: string) =>
      Reflect.getMetadata(
        DELEGATE_CAPABILITY_KEY,
        CategoryGroupsController.prototype[
          handler as keyof CategoryGroupsController
        ],
      );
    const allowsDelegate = (handler: string) =>
      Reflect.getMetadata(
        ALLOW_DELEGATE_KEY,
        CategoryGroupsController.prototype[
          handler as keyof CategoryGroupsController
        ],
      );

    expect(allowsDelegate("findAll")).toBe(true);
    expect(capability("findAll")).toBeUndefined();
    expect(capability("create")).toEqual({
      resource: "categories",
      operation: "create",
    });
    expect(capability("update")).toEqual({
      resource: "categories",
      operation: "edit",
    });
    expect(capability("remove")).toEqual({
      resource: "categories",
      operation: "delete",
    });
    // The joint route runs in the grantee's own context, as
    // POST /categories/joint/:accountId does.
    expect(allowsDelegate("createForJointAccount")).toBeUndefined();
  });
});
