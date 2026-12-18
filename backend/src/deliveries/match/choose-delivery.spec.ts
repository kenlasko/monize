import { chooseDelivery, type DeliveryChoiceRow } from "./choose-delivery";

const row = (
  id: string,
  overrides: Partial<DeliveryChoiceRow> = {},
): DeliveryChoiceRow => ({
  id,
  trackingNumber: null,
  status: "in_transit",
  createdAt: new Date("2026-12-01T00:00:00Z"),
  ...overrides,
});

describe("chooseDelivery: the 'which delivery' table", () => {
  describe("an event with no tracking number", () => {
    it("no deliveries: a new one with no tracking number", () => {
      expect(chooseDelivery(null, [])).toEqual({
        kind: "create",
        trackingNumber: null,
      });
    });

    it("exactly one: it, whatever its status", () => {
      expect(
        chooseDelivery(null, [
          row("d1", { status: "delivered", trackingNumber: "T1" }),
        ]),
      ).toEqual({
        kind: "existing",
        deliveryId: "d1",
        adoptsTrackingNumber: false,
      });
    });

    it("several: the one not yet delivered with the earliest created_at", () => {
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
      expect(chooseDelivery(null, deliveries)).toEqual({
        kind: "existing",
        deliveryId: "d2",
        adoptsTrackingNumber: false,
      });
    });

    it("several created together: the id breaks the tie", () => {
      expect(chooseDelivery(null, [row("b"), row("a")])).toMatchObject({
        deliveryId: "a",
      });
    });

    it("several, all delivered: the newest", () => {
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
          status: "delivered",
          createdAt: new Date("2026-12-03T00:00:00Z"),
        }),
      ];
      expect(chooseDelivery(null, deliveries)).toMatchObject({
        kind: "existing",
        deliveryId: "d2",
      });
    });
  });

  describe("an event tracked as T", () => {
    it("one already tracked as T: it", () => {
      expect(
        chooseDelivery("T1", [row("d0"), row("d1", { trackingNumber: "T1" })]),
      ).toEqual({
        kind: "existing",
        deliveryId: "d1",
        adoptsTrackingNumber: false,
      });
    });

    it("one with no tracking number: it, and it adopts T", () => {
      expect(
        chooseDelivery("T2", [row("d1", { trackingNumber: "T1" }), row("d0")]),
      ).toEqual({
        kind: "existing",
        deliveryId: "d0",
        adoptsTrackingNumber: true,
      });
    });

    it("only others: a new one tracked as T", () => {
      expect(
        chooseDelivery("T2", [row("d1", { trackingNumber: "T1" })]),
      ).toEqual({ kind: "create", trackingNumber: "T2" });
    });

    it("no deliveries: a new one tracked as T", () => {
      expect(chooseDelivery("T1", [])).toEqual({
        kind: "create",
        trackingNumber: "T1",
      });
    });
  });

  it("two packages: T1 then T2 make two deliveries, and an untracked event stays on the first", () => {
    const first = row("d1", {
      trackingNumber: "T1",
      createdAt: new Date("2026-12-01T00:00:00Z"),
    });
    expect(chooseDelivery("T2", [first])).toEqual({
      kind: "create",
      trackingNumber: "T2",
    });
    const second = row("d2", {
      trackingNumber: "T2",
      createdAt: new Date("2026-12-02T00:00:00Z"),
    });
    expect(chooseDelivery(null, [second, first])).toMatchObject({
      deliveryId: "d1",
    });
  });
});
