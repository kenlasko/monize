import { Logger } from "@nestjs/common";
import { createScopedDbMocks } from "../../test-helpers/scoped-db-testing";
import type { DeliveryScanService } from "../../deliveries/delivery-scan.service";
import { EmailReceiptDeliveryRescanService } from "./email-receipt-delivery-rescan.service";

jest.mock("../../common/db/scoped-db", () =>
  jest
    .requireActual("../../test-helpers/scoped-db-testing")
    .scopedDbMockModule(),
);

const USER = "user-1";
const ID = "receipt-1";

function setup() {
  const { manager, dataSource } = createScopedDbMocks([]);
  const deliveryScan = {
    rescanEmail: jest.fn(async () => undefined),
  } as unknown as jest.Mocked<DeliveryScanService>;
  const service = new EmailReceiptDeliveryRescanService(
    dataSource as never,
    deliveryScan,
  );
  return { service, manager, deliveryScan };
}

let warn: jest.SpyInstance;
beforeEach(() => {
  warn = jest.spyOn(Logger.prototype, "warn").mockImplementation();
});
afterEach(() => jest.restoreAllMocks());

describe("EmailReceiptDeliveryRescanService.rescan", () => {
  it("rescans the email under its mailbox's AI mode with the caller's budget", async () => {
    const { service, manager, deliveryScan } = setup();
    manager.query.mockResolvedValueOnce([{ ai_mode: "automatic" }]);
    const budget = { remaining: 3 };
    await service.rescan(USER, ID, budget);

    const [sql, params] = manager.query.mock.calls[0];
    expect(sql).toContain("ON mb.id = r.mailbox_id AND mb.user_id = r.user_id");
    expect(params).toEqual([ID, USER]);
    expect(deliveryScan.rescanEmail).toHaveBeenCalledWith(USER, ID, {
      aiMode: "automatic",
      aiBudget: budget,
    });
  });

  it("does nothing for an email the user does not have", async () => {
    const { service, manager, deliveryScan } = setup();
    manager.query.mockResolvedValueOnce([]);
    await service.rescan(USER, ID, { remaining: 1 });
    expect(deliveryScan.rescanEmail).not.toHaveBeenCalled();
  });

  it("logs a failure and never throws it: the receipt half is already committed", async () => {
    const { service, manager, deliveryScan } = setup();
    manager.query.mockResolvedValueOnce([{ ai_mode: "off" }]);
    deliveryScan.rescanEmail.mockRejectedValue(new Error("boom"));
    await expect(
      service.rescan(USER, ID, { remaining: 1 }),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(`Delivery rescan of email ${ID} failed`),
    );
  });
});
