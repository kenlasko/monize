import {
  computeDeliveryState,
  DELIVERY_STATUSES,
  type DeliveryStateEvent,
  furthestStatus,
  isDeliveryStatus,
  leastAdvancedStatus,
  statusRank,
} from "./delivery-status";

const at = (iso: string) => new Date(iso);

describe("status order", () => {
  it("ranks the statuses in the order a package moves", () => {
    expect(DELIVERY_STATUSES.map(statusRank)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("furthestStatus picks the most advanced, null for none", () => {
    expect(furthestStatus(["in_transit", "order_received", "picked_up"])).toBe(
      "in_transit",
    );
    expect(furthestStatus(["delivered", "in_transit"])).toBe("delivered");
    expect(furthestStatus([])).toBeNull();
  });

  it("leastAdvancedStatus picks the least advanced, null for none", () => {
    expect(leastAdvancedStatus(["delivered", "in_transit", "delivered"])).toBe(
      "in_transit",
    );
    expect(leastAdvancedStatus(["out_for_delivery"])).toBe("out_for_delivery");
    expect(leastAdvancedStatus([])).toBeNull();
  });
});

describe("computeDeliveryState (INV-DELIVERY-001, pure half of recomputeDelivery)", () => {
  const events: DeliveryStateEvent[] = [
    { status: "order_received", occurredAt: at("2026-12-01T10:00:00Z") },
    { status: "in_transit", occurredAt: at("2026-12-03T09:00:00Z") },
    { status: "in_transit", occurredAt: at("2026-12-02T15:00:00Z") },
    { status: "ready_to_ship", occurredAt: at("2026-12-04T08:00:00Z") },
  ];

  it("the furthest status wins, whatever the order of the events", () => {
    expect(computeDeliveryState(events)?.status).toBe("in_transit");
    expect(computeDeliveryState([...events].reverse())?.status).toBe(
      "in_transit",
    );
  });

  it("statusAt is the earliest time of an event with that status", () => {
    expect(computeDeliveryState(events)?.statusAt).toEqual(
      at("2026-12-02T15:00:00Z"),
    );
  });

  it("a late, less advanced event does not move the status back", () => {
    const late = [
      ...events,
      { status: "delivered" as const, occurredAt: at("2026-12-05T12:00:00Z") },
      { status: "in_transit" as const, occurredAt: at("2026-12-06T12:00:00Z") },
    ];
    expect(computeDeliveryState(late)).toEqual({
      status: "delivered",
      statusAt: at("2026-12-05T12:00:00Z"),
    });
  });

  it("removing the furthest event moves the status back", () => {
    const withoutTransit = events.filter((e) => e.status !== "in_transit");
    expect(computeDeliveryState(withoutTransit)).toEqual({
      status: "ready_to_ship",
      statusAt: at("2026-12-04T08:00:00Z"),
    });
  });

  it("no events left means the delivery is deleted (null)", () => {
    expect(computeDeliveryState([])).toBeNull();
  });
});

describe("isDeliveryStatus", () => {
  it("accepts the six statuses only", () => {
    expect(DELIVERY_STATUSES.every(isDeliveryStatus)).toBe(true);
    expect(isDeliveryStatus("lost")).toBe(false);
    expect(isDeliveryStatus(3)).toBe(false);
  });
});
