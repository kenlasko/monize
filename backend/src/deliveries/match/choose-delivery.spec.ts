import {
  chooseDelivery,
  type DeliveryChoiceEvent,
  type DeliveryChoiceRow,
} from "./choose-delivery";

const event = (
  trackingNumber: string | null,
  overrides: Partial<DeliveryChoiceEvent> = {},
): DeliveryChoiceEvent => ({
  trackingNumber,
  status: "in_transit",
  occurredAt: new Date("2026-12-10T00:00:00Z"),
  ...overrides,
});

const row = (
  id: string,
  overrides: Partial<DeliveryChoiceRow> = {},
): DeliveryChoiceRow => ({
  id,
  trackingNumber: null,
  status: "in_transit",
  atCounterSince: null,
  collectedSince: null,
  createdAt: new Date("2026-12-01T00:00:00Z"),
  ...overrides,
});

describe("chooseDelivery: the 'which delivery' table", () => {
  describe("an event with no tracking number", () => {
    it("no deliveries: a new one with no tracking number", () => {
      expect(chooseDelivery(event(null), [])).toEqual({
        kind: "create",
        trackingNumber: null,
      });
    });

    it("exactly one: it, whatever its status", () => {
      expect(
        chooseDelivery(event(null), [
          row("d1", { status: "delivered", trackingNumber: "T1" }),
        ]),
      ).toEqual({
        kind: "existing",
        deliveryId: "d1",
        adoptsTrackingNumber: false,
      });
    });

    it("several: the one not yet finished with the earliest created_at", () => {
      const deliveries = [
        row("d3", { createdAt: new Date("2026-12-03T00:00:00Z") }),
        row("d1", {
          status: "delivered",
          createdAt: new Date("2026-12-01T00:00:00Z"),
        }),
        row("d2", {
          status: "picked_up",
          trackingNumber: "T2",
          createdAt: new Date("2026-12-02T00:00:00Z"),
        }),
      ];
      expect(chooseDelivery(event(null), deliveries)).toEqual({
        kind: "existing",
        deliveryId: "d2",
        adoptsTrackingNumber: false,
      });
    });

    it("several created together: the id breaks the tie", () => {
      expect(chooseDelivery(event(null), [row("b"), row("a")])).toMatchObject({
        deliveryId: "a",
      });
    });

    it("several: an order waiting at the counter is open, one collected is not", () => {
      const deliveries = [
        row("d1", { status: "collected", trackingNumber: "T1" }),
        row("d2", {
          status: "ready_for_pickup",
          createdAt: new Date("2026-12-02T00:00:00Z"),
        }),
      ];
      expect(
        chooseDelivery(event(null, { status: "picked_up" }), deliveries),
      ).toEqual({
        kind: "existing",
        deliveryId: "d2",
        adoptsTrackingNumber: false,
      });
    });

    const splitOrder = [
      row("counter", { status: "ready_for_pickup" }),
      row("parcel", {
        trackingNumber: "T1",
        createdAt: new Date("2026-12-02T00:00:00Z"),
      }),
    ];

    it.each([
      ["delivered", "parcel"],
      ["out_for_delivery", "parcel"],
      ["in_transit", "parcel"],
      ["picked_up", "counter"],
      ["ready_for_pickup", "counter"],
      ["collected", "counter"],
    ] as const)(
      "several: %s goes to the %s, whichever is older",
      (status, deliveryId) => {
        const [counter, parcel] = splitOrder;
        const older = { createdAt: new Date("2026-11-30T00:00:00Z") };
        for (const deliveries of [
          splitOrder,
          [counter, { ...parcel, ...older }],
        ]) {
          expect(
            chooseDelivery(event(null, { status }), deliveries),
          ).toMatchObject({ kind: "existing", deliveryId });
        }
      },
    );

    it.each([
      ["collected", "collected", "in_transit"],
      ["picked_up", "collected", "in_transit"],
      ["delivered", "delivered", "ready_for_pickup"],
    ] as const)(
      "several: a repeated %s goes to the one already %s, not to one still %s",
      (status, ended, open) => {
        expect(
          chooseDelivery(event(null, { status }), [
            row("open", { status: open }),
            row("ended", { status: ended, trackingNumber: "T1" }),
          ]),
        ).toMatchObject({ kind: "existing", deliveryId: "ended" });
      },
    );

    it("several: with none alike, the oldest one open", () => {
      const onTheWay = [row("d1"), row("d2", { trackingNumber: "T2" })];
      expect(
        chooseDelivery(event(null, { status: "ready_for_pickup" }), onTheWay),
      ).toMatchObject({ deliveryId: "d1" });
    });

    it("several, all finished: the newest", () => {
      const deliveries = [
        row("d1", {
          status: "delivered",
          createdAt: new Date("2026-12-01T00:00:00Z"),
        }),
        row("d2", {
          status: "delivered",
          createdAt: new Date("2026-12-05T00:00:00Z"),
        }),
        row("d3", {
          status: "collected",
          createdAt: new Date("2026-12-03T00:00:00Z"),
        }),
      ];
      expect(chooseDelivery(event(null), deliveries)).toMatchObject({
        kind: "existing",
        deliveryId: "d2",
      });
    });
  });

  describe("an event tracked as T", () => {
    it("one already tracked as T: it", () => {
      expect(
        chooseDelivery(event("T1"), [
          row("d0"),
          row("d1", { trackingNumber: "T1" }),
        ]),
      ).toEqual({
        kind: "existing",
        deliveryId: "d1",
        adoptsTrackingNumber: false,
      });
    });

    it("one with no tracking number: it, and it adopts T", () => {
      expect(
        chooseDelivery(event("T2"), [
          row("d1", { trackingNumber: "T1" }),
          row("d0"),
        ]),
      ).toEqual({
        kind: "existing",
        deliveryId: "d0",
        adoptsTrackingNumber: true,
      });
    });

    it("only others: a new one tracked as T", () => {
      expect(
        chooseDelivery(event("T2"), [row("d1", { trackingNumber: "T1" })]),
      ).toEqual({ kind: "create", trackingNumber: "T2" });
    });

    it("no deliveries: a new one tracked as T", () => {
      expect(chooseDelivery(event("T1"), [])).toEqual({
        kind: "create",
        trackingNumber: "T1",
      });
    });
  });

  describe("an event tracked as T, and an order picked up at a counter", () => {
    const before = new Date("2026-12-09T00:00:00Z");
    const joinsAndAdopts = {
      kind: "existing",
      deliveryId: "d1",
      adoptsTrackingNumber: true,
    };

    it.each(["ready_for_pickup", "collected"] as const)(
      "%s since before the event: a new one tracked as T",
      (status) => {
        expect(
          chooseDelivery(event("T1"), [
            row("d1", { status, atCounterSince: before }),
          ]),
        ).toEqual({ kind: "create", trackingNumber: "T1" });
      },
    );

    it.each(["ready_for_pickup", "collected"] as const)(
      "%s, and the event is older: the same parcel's earlier step",
      (status) => {
        expect(
          chooseDelivery(event("T1", { occurredAt: before }), [
            row("d1", {
              status,
              atCounterSince: new Date("2026-12-10T00:00:00Z"),
            }),
          ]),
        ).toEqual(joinsAndAdopts);
      },
    );

    it("an event of the same instant joins it", () => {
      expect(
        chooseDelivery(event("T1", { occurredAt: before }), [
          row("d1", { status: "ready_for_pickup", atCounterSince: before }),
        ]),
      ).toEqual(joinsAndAdopts);
    });

    it.each(["delivered", "ready_for_pickup", "collected"] as const)(
      "an event that reads %s joins it",
      (status) => {
        expect(
          chooseDelivery(event("T1", { status }), [
            row("d1", { status: "ready_for_pickup", atCounterSince: before }),
          ]),
        ).toEqual(joinsAndAdopts);
      },
    );

    it("a parcel ready after the first part was collected is one of its own", () => {
      const ready = event("T1", { status: "ready_for_pickup" });
      const collected = row("d1", {
        status: "collected",
        atCounterSince: new Date("2026-12-05T00:00:00Z"),
        collectedSince: before,
      });
      expect(chooseDelivery(ready, [collected])).toEqual({
        kind: "create",
        trackingNumber: "T1",
      });
      // Ready before it was collected: the same parcel.
      expect(
        chooseDelivery({ ...ready, occurredAt: before }, [collected]),
      ).toEqual(joinsAndAdopts);
    });

    it("an order delivered to the door still adopts a later T", () => {
      expect(
        chooseDelivery(event("T1"), [row("d1", { status: "delivered" })]),
      ).toEqual(joinsAndAdopts);
    });

    it("one already tracked as T receives it, whatever its status", () => {
      expect(
        chooseDelivery(event("T1"), [
          row("d1", { status: "ready_for_pickup", atCounterSince: before }),
          row("d2", {
            trackingNumber: "T1",
            status: "collected",
            atCounterSince: before,
          }),
        ]),
      ).toEqual({
        kind: "existing",
        deliveryId: "d2",
        adoptsTrackingNumber: false,
      });
    });
  });

  it("two packages: T1 then T2 make two deliveries, and an untracked event stays on the first", () => {
    const first = row("d1", {
      trackingNumber: "T1",
      createdAt: new Date("2026-12-01T00:00:00Z"),
    });
    expect(chooseDelivery(event("T2"), [first])).toEqual({
      kind: "create",
      trackingNumber: "T2",
    });
    const second = row("d2", {
      trackingNumber: "T2",
      createdAt: new Date("2026-12-02T00:00:00Z"),
    });
    expect(chooseDelivery(event(null), [second, first])).toMatchObject({
      deliveryId: "d1",
    });
  });
});
