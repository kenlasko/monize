import { SuperannuationController } from "./superannuation.controller";
import { SuperannuationService } from "./superannuation.service";

describe("SuperannuationController", () => {
  const service = {
    getSettings: jest.fn().mockResolvedValue({}),
    updateSettings: jest.fn().mockResolvedValue({}),
    listFunds: jest.fn().mockResolvedValue([]),
    upsertFund: jest.fn().mockResolvedValue({}),
    removeFund: jest.fn().mockResolvedValue(undefined),
    summary: jest.fn().mockResolvedValue({}),
  };
  const controller = new SuperannuationController(
    service as unknown as SuperannuationService,
  );
  const req = { user: { id: "user-1" } };

  it("passes the JWT's user to every route", async () => {
    const dto = {
      concessionalCap: 32500,
      nonConcessionalCap: 130000,
      currencyCode: "AUD",
    } as never;
    await controller.getSettings(req);
    await controller.updateSettings(req, dto);
    await controller.listFunds(req);
    await controller.upsertFund(req, "acc-1", { preservationDate: null });
    await controller.removeFund(req, "acc-1");
    await controller.summary(req, { financialYear: 2027 });
    expect(service.getSettings).toHaveBeenCalledWith("user-1");
    expect(service.updateSettings).toHaveBeenCalledWith("user-1", dto);
    expect(service.listFunds).toHaveBeenCalledWith("user-1");
    expect(service.upsertFund).toHaveBeenCalledWith("user-1", "acc-1", {
      preservationDate: null,
    });
    expect(service.removeFund).toHaveBeenCalledWith("user-1", "acc-1");
    expect(service.summary).toHaveBeenCalledWith("user-1", 2027);
  });
});
