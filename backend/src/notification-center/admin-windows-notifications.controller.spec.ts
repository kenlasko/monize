import { Reflector } from "@nestjs/core";

import { AdminWindowsNotificationsController } from "./admin-windows-notifications.controller";

describe("AdminWindowsNotificationsController", () => {
  const config = {
    getWindowsChannel: jest.fn(),
    setWindowsEnabled: jest.fn(),
  };
  const controller = new AdminWindowsNotificationsController(config as never);

  afterEach(() => jest.clearAllMocks());

  it("is administrator-only", () => {
    const roles = new Reflector().get<string[]>(
      "roles",
      AdminWindowsNotificationsController,
    );
    expect(roles).toEqual(["admin"]);
  });

  it("reads the deployment switch", async () => {
    config.getWindowsChannel.mockResolvedValue({ enabled: true });
    await expect(controller.get()).resolves.toEqual({ enabled: true });
  });

  it("passes the switch through to the service", async () => {
    config.setWindowsEnabled.mockResolvedValue({ enabled: false });
    await expect(controller.update({ enabled: false })).resolves.toEqual({
      enabled: false,
    });
    expect(config.setWindowsEnabled).toHaveBeenCalledWith(false);
  });
});
