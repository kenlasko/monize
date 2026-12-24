import {
  computeDeliveryState,
  countedStatuses,
  DELIVERY_STATUSES,
  type DeliveryStateEvent,
  type DeliveryStatus,
  FINISHED_STATUSES,
  furthestStatus,
  isDeliveryStatus,
  isFinishedStatus,
  statusRank,
} from "./delivery-status";

const at = (iso: string) => new Date(iso);

describe("status order", () => {
  it("ranks the statuses in the order a package moves", () => {
    expect(DELIVERY_STATUSES.map(statusRank)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it("ranks an order waiting at a counter above one delivered there", () => {
    expect(furthestStatus(["ready_for_pickup", "delivered"])).toBe(
      "ready_for_pickup",
    );
  });

  it("furthestStatus picks the most advanced, null for none", () => {
    expect(furthestStatus(["in_transit", "order_received", "picked_up"])).toBe(
      "in_transit",
    );
    expect(furthestStatus(["delivered", "in_transit"])).toBe("delivered");
    expect(furthestStatus([])).toBeNull();
  });
});

describe("isFinishedStatus", () => {
  it("is true at the door and in the person's hands, and nowhere else", () => {
    expect(DELIVERY_STATUSES.filter(isFinishedStatus)).toEqual([
      "delivered",
      "collected",
    ]);
    expect(FINISHED_STATUSES).toEqual(["delivered", "collected"]);
  });
});

describe("what an event counts as (docs/specs/pickup-orders.md section 3)", () => {
  /** One event a day from 2026-12-01, oldest first. */
  const dated = (statuses: readonly DeliveryStatus[]): DeliveryStateEvent[] =>
    statuses.map((status, day) => ({
      status,
      occurredAt: at(`2026-12-0${day + 1}T10:00:00Z`),
    }));

  const table: Array<{
    events: DeliveryStatus[];
    counted: DeliveryStatus[];
    status: DeliveryStatus;
    /** The event (by position, oldest first) that reached the status. */
    reachedBy: number;
  }> = [
    {
      events: ["order_received", "ready_for_pickup"],
      counted: ["order_received", "ready_for_pickup"],
      status: "ready_for_pickup",
      reachedBy: 1,
    },
    {
      events: ["order_received", "ready_for_pickup", "picked_up"],
      counted: ["order_received", "ready_for_pickup", "collected"],
      status: "collected",
      reachedBy: 2,
    },
    {
      events: ["in_transit", "ready_for_pickup", "delivered"],
      counted: ["in_transit", "ready_for_pickup", "collected"],
      status: "collected",
      reachedBy: 2,
    },
    {
      events: ["in_transit", "delivered", "ready_for_pickup"],
      counted: ["in_transit", "delivered", "ready_for_pickup"],
      status: "ready_for_pickup",
      reachedBy: 2,
    },
    {
      events: ["ready_for_pickup", "picked_up", "ready_for_pickup"],
      counted: ["ready_for_pickup", "collected", "ready_for_pickup"],
      status: "collected",
      reachedBy: 1,
    },
    {
      events: ["picked_up", "in_transit", "ready_for_pickup"],
      counted: ["picked_up", "in_transit", "ready_for_pickup"],
      status: "ready_for_pickup",
      reachedBy: 2,
    },
    {
      events: ["order_received", "picked_up"],
      counted: ["order_received", "picked_up"],
      status: "picked_up",
      reachedBy: 1,
    },
    {
      events: ["order_received", "collected"],
      counted: ["order_received", "collected"],
      status: "collected",
      reachedBy: 1,
    },
  ];

  describe.each(table)("$events", ({ events, counted, status, reachedBy }) => {
    const oldestFirst = dated(events);
    const expected = { status, statusAt: oldestFirst[reachedBy].occurredAt };

    it(`is ${status} read oldest first`, () => {
      expect(countedStatuses(oldestFirst)).toEqual(counted);
      expect(computeDeliveryState(oldestFirst)).toEqual(expected);
    });

    it(`is ${status} read newest first`, () => {
      const newestFirst = [...oldestFirst].reverse();
      expect(countedStatuses(newestFirst)).toEqual([...counted].reverse());
      expect(computeDeliveryState(newestFirst)).toEqual(expected);
    });
  });

  it("counts an event of the very instant the order was ready as the hand-over", () => {
    const [ready] = dated(["ready_for_pickup"]);
    const same = { status: "picked_up" as const, occurredAt: ready.occurredAt };
    expect(countedStatuses([same, ready])).toEqual([
      "collected",
      "ready_for_pickup",
    ]);
  });

  it.each([
    ["10:00:00", "delivered", "ready_for_pickup"],
    ["10:05:00", "delivered", "ready_for_pickup"],
    ["15:59:59", "delivered", "ready_for_pickup"],
    ["16:00:00", "collected", "collected"],
  ] as const)(
    "a delivered at %s, the order ready at 10:00, counts as %s: %s",
    (time, counted, status) => {
      const events = [
        ...dated(["ready_for_pickup"]),
        { status: "delivered" as const, occurredAt: at(`2026-12-01T${time}Z`) },
      ];
      expect(countedStatuses(events)).toEqual(["ready_for_pickup", counted]);
      expect(computeDeliveryState(events)?.status).toBe(status);
    },
  );

  it("dates the reading from the earliest time the order was ready", () => {
    const events = dated(["ready_for_pickup", "delivered", "ready_for_pickup"]);
    expect(countedStatuses([...events].reverse())).toEqual([
      "ready_for_pickup",
      "collected",
      "ready_for_pickup",
    ]);
  });

  it("removing the ready event gives the events after it their own status back", () => {
    const events = dated(["order_received", "ready_for_pickup", "picked_up"]);
    const left = events.filter((event) => event.status !== "ready_for_pickup");
    expect(computeDeliveryState(left)).toEqual({
      status: "picked_up",
      statusAt: at("2026-12-03T10:00:00Z"),
    });
  });

  it("leaves the events it reads as they were", () => {
    const events = dated(["ready_for_pickup", "picked_up"]);
    countedStatuses(events);
    expect(events.map((event) => event.status)).toEqual([
      "ready_for_pickup",
      "picked_up",
    ]);
  });

  it("answers nothing for no events", () => {
    expect(countedStatuses([])).toEqual([]);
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
  it("accepts the statuses of the list only", () => {
    expect(DELIVERY_STATUSES.every(isDeliveryStatus)).toBe(true);
    expect(isDeliveryStatus("lost")).toBe(false);
    expect(isDeliveryStatus(3)).toBe(false);
  });
});
