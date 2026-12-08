import { DesktopNotificationConfigService } from "./desktop-notification-config.service";
import * as scopedDb from "../common/db/scoped-db";

jest.mock("../common/db/scoped-db");

describe("DesktopNotificationConfigService", () => {
  let service: DesktopNotificationConfigService;
  let findOne: jest.Mock;
  let query: jest.Mock;

  beforeEach(() => {
    findOne = jest.fn().mockResolvedValue(null);
    query = jest.fn().mockResolvedValue([]);
    const manager = { query, getRepository: () => ({ findOne }) };
    (scopedDb.withScopedDb as jest.Mock).mockImplementation(
      (_ds: unknown, fn: (m: unknown) => unknown) => fn(manager),
    );
    service = new DesktopNotificationConfigService(
      {} as ConstructorParameters<typeof DesktopNotificationConfigService>[0],
    );
  });

  it("is on when no administrator has stored a choice", async () => {
    await expect(service.getWindowsChannel()).resolves.toEqual({
      enabled: true,
    });
    expect(findOne).toHaveBeenCalledWith({ where: { id: true } });
  });

  it("reads a stored off", async () => {
    findOne.mockResolvedValue({ id: true, windowsEnabled: false });
    await expect(service.getWindowsChannel()).resolves.toEqual({
      enabled: false,
    });
  });

  it("writes the switch with one upsert on the singleton key", async () => {
    await expect(service.setWindowsEnabled(false)).resolves.toEqual({
      enabled: false,
    });
    const [sql, params] = query.mock.calls[0];
    expect(String(sql)).toContain("ON CONFLICT (id) DO UPDATE");
    expect(String(sql)).toContain("windows_enabled = $1");
    expect(params).toEqual([false]);
  });
});
