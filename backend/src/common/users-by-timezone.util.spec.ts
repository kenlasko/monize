import { requestContextStorage } from "./request-context";
import { Logger } from "@nestjs/common";
import { DataSource } from "typeorm";
import {
  earliestOwnerDay,
  getAdministratorTimezone,
  getUsersByEffectiveTimezone,
  resolveStoredTimezone,
  userDayTimezone,
  userTodayYMD,
} from "./users-by-timezone.util";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";

jest.mock("./db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

function makeDataSource(
  rows: Array<{
    user_id: string;
    timezone: string | null;
    last_client_timezone: string | null;
  }>,
): DataSource {
  const { manager, dataSource } = createScopedDbMocks([]);
  manager.query.mockResolvedValue(rows);
  return dataSource as unknown as DataSource;
}

describe("getAdministratorTimezone", () => {
  function managerAnswering(
    rows: Array<{
      timezone: string | null;
      last_client_timezone: string | null;
    }>,
  ) {
    const { manager } = createScopedDbMocks([]);
    manager.query.mockResolvedValue(rows);
    return manager;
  }

  it("prefers the zone the administrator picked over the one last seen", async () => {
    const manager = managerAnswering([
      { timezone: "Pacific/Auckland", last_client_timezone: "Europe/London" },
    ]);

    await expect(getAdministratorTimezone(manager as never)).resolves.toBe(
      "Pacific/Auckland",
    );
  });

  it("passes over an administrator whose zone is unknown", async () => {
    const manager = managerAnswering([
      { timezone: "browser", last_client_timezone: null },
      { timezone: "browser", last_client_timezone: "Pacific/Auckland" },
      { timezone: "Europe/London", last_client_timezone: null },
    ]);

    await expect(getAdministratorTimezone(manager as never)).resolves.toBe(
      "Pacific/Auckland",
    );
  });

  it("answers undefined, not UTC, when no zone is known", async () => {
    await expect(
      getAdministratorTimezone(managerAnswering([]) as never),
    ).resolves.toBeUndefined();
  });

  it("reads active administrators only, earliest first", async () => {
    const manager = managerAnswering([]);

    await getAdministratorTimezone(manager as never);

    const sql = manager.query.mock.calls[0][0] as string;
    expect(sql).toContain("u.role = 'admin'");
    expect(sql).toContain("u.is_active");
    expect(sql).toContain("ORDER BY u.created_at ASC, u.id ASC");
  });
});

describe("getUsersByEffectiveTimezone", () => {
  it("returns an empty map when no users exist", async () => {
    const ds = makeDataSource([]);
    const result = await getUsersByEffectiveTimezone(ds);
    expect(result.size).toBe(0);
  });

  it("uses explicit timezone when set to a real IANA name", async () => {
    const ds = makeDataSource([
      {
        user_id: "u1",
        timezone: "America/New_York",
        last_client_timezone: "Europe/London",
      },
    ]);
    const result = await getUsersByEffectiveTimezone(ds);
    expect(result.get("America/New_York")).toEqual(["u1"]);
  });

  it("falls back to last_client_timezone when explicit is browser", async () => {
    const ds = makeDataSource([
      {
        user_id: "u1",
        timezone: "browser",
        last_client_timezone: "Europe/London",
      },
    ]);
    const result = await getUsersByEffectiveTimezone(ds);
    expect(result.get("Europe/London")).toEqual(["u1"]);
  });

  it("falls back to UTC when both are missing or browser", async () => {
    const ds = makeDataSource([
      { user_id: "u1", timezone: null, last_client_timezone: null },
      { user_id: "u2", timezone: "browser", last_client_timezone: "browser" },
      { user_id: "u3", timezone: "  ", last_client_timezone: "" },
    ]);
    const result = await getUsersByEffectiveTimezone(ds);
    expect(result.get("UTC")?.sort()).toEqual(["u1", "u2", "u3"]);
  });

  it("buckets multiple users sharing a timezone", async () => {
    const ds = makeDataSource([
      {
        user_id: "u1",
        timezone: "America/New_York",
        last_client_timezone: null,
      },
      {
        user_id: "u2",
        timezone: "America/New_York",
        last_client_timezone: null,
      },
      {
        user_id: "u3",
        timezone: "Europe/London",
        last_client_timezone: null,
      },
    ]);
    const result = await getUsersByEffectiveTimezone(ds);
    expect(result.get("America/New_York")?.sort()).toEqual(["u1", "u2"]);
    expect(result.get("Europe/London")).toEqual(["u3"]);
  });

  it("trims whitespace from timezone strings", async () => {
    const ds = makeDataSource([
      {
        user_id: "u1",
        timezone: "  America/New_York  ",
        last_client_timezone: null,
      },
    ]);
    const result = await getUsersByEffectiveTimezone(ds);
    expect(result.get("America/New_York")).toEqual(["u1"]);
  });
});

describe("resolveStoredTimezone", () => {
  it("skips an invalid stored zone and uses a valid cached one", () => {
    expect(resolveStoredTimezone("Not/AZone", "Asia/Tokyo")).toBe("Asia/Tokyo");
  });

  it("is undefined when neither value is a real zone", () => {
    expect(resolveStoredTimezone("Not/AZone", "browser")).toBeUndefined();
    expect(resolveStoredTimezone(null, " ")).toBeUndefined();
  });

  it("buckets a user with only invalid zones under UTC", async () => {
    const ds = makeDataSource([
      { user_id: "u1", timezone: "Not/AZone", last_client_timezone: null },
    ]);
    expect((await getUsersByEffectiveTimezone(ds)).get("UTC")).toEqual(["u1"]);
  });
});

describe("userTodayYMD", () => {
  // 12:00 UTC on 2026-11-27 is already 02:00 on 2026-11-28 in Kiritimati.
  const now = new Date("2026-11-27T12:00:00Z");
  const managerAnswering = (rows: unknown[]) =>
    ({ query: jest.fn().mockResolvedValue(rows) }) as never;

  it("is the user's day in their own timezone, not the server's", async () => {
    const m = managerAnswering([
      { timezone: "Pacific/Kiritimati", last_client_timezone: null },
    ]);
    expect(await userTodayYMD(m, "u1", now)).toBe("2026-11-28");
  });

  it("falls back to the last client timezone, then to UTC", async () => {
    expect(
      await userTodayYMD(
        managerAnswering([
          { timezone: "browser", last_client_timezone: "Pacific/Kiritimati" },
        ]),
        "u1",
        now,
      ),
    ).toBe("2026-11-28");
    expect(await userTodayYMD(managerAnswering([]), "u1", now)).toBe(
      "2026-11-27",
    );
  });

  it("notes, naming only the user id, when no preference row is visible", async () => {
    const debug = jest
      .spyOn(Logger.prototype, "debug")
      .mockImplementation(() => undefined);
    try {
      await userTodayYMD(managerAnswering([]), "u-hidden", now);
      expect(debug).toHaveBeenCalledWith(expect.stringContaining("u-hidden"));
    } finally {
      debug.mockRestore();
    }
  });

  describe("inside a request that seeded a timezone", () => {
    const stored = [{ timezone: "UTC", last_client_timezone: null }];

    beforeEach(() => {
      jest.useFakeTimers({ now });
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it("is the request's day for the ambient user, as todayYMD() reads it", async () => {
      const day = await requestContextStorage.run(
        { userId: "u1", timezone: "Pacific/Kiritimati" },
        () => userTodayYMD(managerAnswering(stored), "u1"),
      );
      expect(day).toBe("2026-11-28");
    });

    it("keeps the stored resolution for a delegate's request, whose timezone is the delegate's", async () => {
      // Acting as owner u1: the context's userId is the owner, realUserId the
      // delegate, and the request timezone is the delegate's header.
      const day = await requestContextStorage.run(
        {
          userId: "u1",
          realUserId: "delegate",
          timezone: "Pacific/Kiritimati",
        },
        () => userTodayYMD(managerAnswering(stored), "u1"),
      );
      expect(day).toBe("2026-11-27");
    });

    it("falls through to the stored resolution when the request timezone is invalid", async () => {
      const day = await requestContextStorage.run(
        { userId: "u1", timezone: "Not/AZone" },
        () =>
          userTodayYMD(
            managerAnswering([
              { timezone: "Pacific/Kiritimati", last_client_timezone: null },
            ]),
            "u1",
          ),
      );
      expect(day).toBe("2026-11-28");
    });

    it("honours the `now` it is given", async () => {
      const day = await requestContextStorage.run(
        { userId: "u1", timezone: "Pacific/Kiritimati" },
        () =>
          userTodayYMD(
            managerAnswering(stored),
            "u1",
            new Date("2030-01-01T12:00:00Z"),
          ),
      );
      expect(day).toBe("2030-01-02");
    });

    it("keeps the stored resolution for any other user", async () => {
      const day = await requestContextStorage.run(
        { userId: "u1", timezone: "Pacific/Kiritimati" },
        () => userTodayYMD(managerAnswering(stored), "u2"),
      );
      expect(day).toBe("2026-11-27");
    });
  });
});

describe("userDayTimezone", () => {
  const managerAnswering = (rows: unknown[]) =>
    ({ query: jest.fn().mockResolvedValue(rows) }) as never;
  const stored = [
    { timezone: "America/Los_Angeles", last_client_timezone: null },
  ];

  it("is the stored zone outside a request, UTC when there is none", async () => {
    expect(await userDayTimezone(managerAnswering(stored), "u1")).toBe(
      "America/Los_Angeles",
    );
    expect(await userDayTimezone(managerAnswering([]), "u1")).toBe("UTC");
  });

  it("is the request's zone for the ambient user, without reading the row", async () => {
    const m = managerAnswering(stored) as unknown as { query: jest.Mock };
    const zone = await requestContextStorage.run(
      { userId: "u1", timezone: "Pacific/Kiritimati" },
      () => userDayTimezone(m as never, "u1"),
    );
    expect(zone).toBe("Pacific/Kiritimati");
    expect(m.query).not.toHaveBeenCalled();
  });

  it("keeps the stored zone for a delegate's request and for an invalid zone", async () => {
    expect(
      await requestContextStorage.run(
        { userId: "u1", realUserId: "d", timezone: "Pacific/Kiritimati" },
        () => userDayTimezone(managerAnswering(stored), "u1"),
      ),
    ).toBe("America/Los_Angeles");
    expect(
      await requestContextStorage.run(
        { userId: "u1", timezone: "Not/AZone" },
        () => userDayTimezone(managerAnswering(stored), "u1"),
      ),
    ).toBe("America/Los_Angeles");
  });
});

describe("earliestOwnerDay", () => {
  const managerAnswering = (rows: unknown[]) =>
    ({ query: jest.fn().mockResolvedValue(rows) }) as unknown as {
      query: jest.Mock;
    };
  const la = [{ timezone: "America/Los_Angeles", last_client_timezone: null }];

  it("dates a row with no use on the user's day of its creation, not the UTC date (#2649)", async () => {
    // 19:00 on 2026-11-30 in Los Angeles is 03:00 UTC on 2026-12-01.
    const day = await earliestOwnerDay(managerAnswering(la) as never, "u1", [
      { first_d: null, created_at: "2026-12-01T03:00:00.000Z" },
      { first_d: "2026-12-01", created_at: "2026-01-01T00:00:00.000Z" },
    ]);
    expect(day).toBe("2026-11-30");
  });

  it("takes a dated use over the creation instant, without reading the zone", async () => {
    const m = managerAnswering(la);
    const day = await earliestOwnerDay(m as never, "u1", [
      { first_d: "2026-12-05", created_at: "2026-01-01T00:00:00.000Z" },
    ]);
    expect(day).toBe("2026-12-05");
    expect(m.query).not.toHaveBeenCalled();
  });

  it("is null when no row has a use or a creation instant", async () => {
    expect(
      await earliestOwnerDay(managerAnswering(la) as never, "u1", []),
    ).toBeNull();
    expect(
      await earliestOwnerDay(managerAnswering(la) as never, "u1", [
        { first_d: null, created_at: null },
      ]),
    ).toBeNull();
  });
});
