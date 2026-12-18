import { ParseUUIDPipe } from "@nestjs/common";
import { GUARDS_METADATA, ROUTE_ARGS_METADATA } from "@nestjs/common/constants";
import { ALLOW_DELEGATE_KEY } from "../delegation/decorators/delegate-access.decorator";
import { DeliveriesController } from "./deliveries.controller";
import { DeliveriesService } from "./deliveries.service";
import type { DeliveryView } from "./dto/delivery-response";

const USER = "11111111-1111-4111-8111-111111111111";
const TX = "22222222-2222-4222-8222-222222222222";
const ID = "33333333-3333-4333-8333-333333333333";
const req = { user: { id: USER } };

const view = { id: ID } as DeliveryView;

function setup() {
  const service = {
    list: jest.fn().mockResolvedValue([view]),
    forTransaction: jest.fn().mockResolvedValue([view]),
    unmatched: jest.fn().mockResolvedValue([]),
    start: jest.fn().mockResolvedValue(view),
    update: jest.fn().mockResolvedValue(view),
    addEvent: jest.fn().mockResolvedValue(view),
    stop: jest.fn().mockResolvedValue(undefined),
    linkEvent: jest.fn().mockResolvedValue(view),
    dismissEvent: jest.fn().mockResolvedValue(undefined),
    removeEvent: jest.fn().mockResolvedValue(undefined),
  } as unknown as jest.Mocked<DeliveriesService>;
  return { service, controller: new DeliveriesController(service) };
}

const proto = DeliveriesController.prototype as unknown as Record<
  string,
  object
>;

describe("DeliveriesController", () => {
  it("passes the JWT's user id to every service call", async () => {
    const { service, controller } = setup();

    await controller.list(req, {});
    expect(service.list).toHaveBeenCalledWith(USER, "active");
    await controller.list(req, { state: "past" });
    expect(service.list).toHaveBeenLastCalledWith(USER, "past");
    await controller.unmatched(req);
    expect(service.unmatched).toHaveBeenCalledWith(USER);
    await controller.forTransaction(req, TX);
    expect(service.forTransaction).toHaveBeenCalledWith(USER, TX);

    const start = { transactionId: TX, status: "in_transit" as const };
    await expect(controller.start(req, start)).resolves.toBe(view);
    expect(service.start).toHaveBeenCalledWith(USER, start);
    await controller.update(req, ID, { carrier: "UPS" });
    expect(service.update).toHaveBeenCalledWith(USER, ID, { carrier: "UPS" });
    await controller.addEvent(req, ID, { status: "delivered" });
    expect(service.addEvent).toHaveBeenCalledWith(USER, ID, {
      status: "delivered",
    });
    await controller.stop(req, ID);
    expect(service.stop).toHaveBeenCalledWith(USER, ID);
    await controller.linkEvent(req, ID, { transactionId: TX });
    expect(service.linkEvent).toHaveBeenCalledWith(USER, ID, TX);
    await controller.dismissEvent(req, ID);
    expect(service.dismissEvent).toHaveBeenCalledWith(USER, ID);
    await controller.removeEvent(req, ID);
    expect(service.removeEvent).toHaveBeenCalledWith(USER, ID);
  });

  it("is under the JWT guard and refuses a delegate session on every route", () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, DeliveriesController),
    ).toHaveLength(1);
    expect(Reflect.getMetadata(ALLOW_DELEGATE_KEY, DeliveriesController)).toBe(
      false,
    );
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === "constructor") continue;
      expect(Reflect.getMetadata(ALLOW_DELEGATE_KEY, proto[name])).not.toBe(
        true,
      );
    }
  });

  it("parses every :id with ParseUUIDPipe", () => {
    const routes = Object.getOwnPropertyNames(proto).filter(
      (name) => !["constructor", "list", "unmatched", "start"].includes(name),
    );
    expect(routes).toHaveLength(7);
    for (const name of routes) {
      const args = Reflect.getMetadata(
        ROUTE_ARGS_METADATA,
        DeliveriesController,
        name,
      ) as Record<string, { data?: string; pipes: unknown[] }>;
      const idArg = Object.values(args).find((a) => a.data === "id");
      expect(idArg?.pipes).toContain(ParseUUIDPipe);
    }
  });

  it("serves the routes of the spec", () => {
    const route = (name: string) => [
      Reflect.getMetadata("method", proto[name]),
      Reflect.getMetadata("path", proto[name]),
    ];
    // RequestMethod: GET 0, POST 1, DELETE 3, PATCH 4.
    expect(Reflect.getMetadata("path", DeliveriesController)).toBe(
      "deliveries",
    );
    expect(route("list")).toEqual([0, "/"]);
    expect(route("unmatched")).toEqual([0, "unmatched"]);
    expect(route("forTransaction")).toEqual([0, "transaction/:id"]);
    expect(route("start")).toEqual([1, "/"]);
    expect(route("update")).toEqual([4, ":id"]);
    expect(route("addEvent")).toEqual([1, ":id/events"]);
    expect(route("stop")).toEqual([3, ":id"]);
    expect(route("linkEvent")).toEqual([1, "events/:id/link"]);
    expect(route("dismissEvent")).toEqual([1, "events/:id/dismiss"]);
    expect(route("removeEvent")).toEqual([3, "events/:id"]);
  });
});
